"""Match exported candidate traces to private cycling FIT files, entirely offline."""
import argparse
from bisect import bisect_left
from collections import defaultdict
import io
import json
from math import cos, hypot, radians
from pathlib import Path
import sys
from power import inputs


def distance(a, b):
    return 111195 * hypot(a[0]-b[0], (a[1]-b[1])*cos(radians((a[0]+b[0])/2)))


def positions(raw):
    import fitdecode
    sport_names = set()
    samples = []
    with fitdecode.FitReader(io.BytesIO(raw)) as reader:
        for frame in reader:
            if not isinstance(frame, fitdecode.FitDataMessage):
                continue
            if frame.name in ("sport", "session"):
                sport = frame.get_value("sport", fallback=None)
                if sport is not None:
                    sport_names.add(sport)
            if frame.name != "record":
                continue
            lat = frame.get_value("position_lat", fallback=None)
            lon = frame.get_value("position_long", fallback=None)
            timestamp = frame.get_value("timestamp", fallback=None)
            if lat is None or lon is None or timestamp is None:
                continue
            point = (lat*180/2**31, lon*180/2**31)
            if abs(point[0]) > 90 or abs(point[1]) > 180:
                continue
            samples.append((int(timestamp.timestamp()), point, frame.get_value("power", fallback=None)))
    return samples if sport_names.issubset({"cycling", 2}) else []


def chunks(samples):
    section = []
    for sample in samples:
        if section:
            dt = sample[0]-section[-1][0]
            if not 0 < dt <= 10 or distance(sample[1], section[-1][1]) > 35*dt:
                yield section
                section = []
        section.append(sample)
    if section:
        yield section


def lengths(points):
    result = [0.]
    for a, b in zip(points, points[1:]):
        result.append(result[-1]+distance(a, b))
    return result


def interpolate(points, cumulative, d):
    i = bisect_left(cumulative, d)
    if i == 0:
        return points[0]
    if i >= len(points):
        return points[-1]
    f = (d-cumulative[i-1])/(cumulative[i]-cumulative[i-1])
    return tuple(a+(b-a)*f for a, b in zip(points[i-1], points[i]))


def local_minima(points, target):
    # Keep one nearest sample per pass through a 20 m endpoint disk.
    chosen = None
    best = 20
    for i, point in enumerate(points):
        if abs(point[0]-target[0]) > .0002:
            d = 21
        else:
            d = distance(point, target)
        if d <= best:
            chosen, best = i, d
        if d > 20 and chosen is not None:
            yield chosen
            chosen, best = None, 20
    if chosen is not None:
        yield chosen


def match(section, path):
    if len(section) < 3 or len(path) < 2:
        return
    trace = lengths(path)
    length = trace[-1]
    if length < 100:
        return
    points = [r[1] for r in section]
    starts = list(local_minima(points, path[0]))
    if not starts:
        return
    finishes = list(local_minima(points, path[-1]))
    cumulative = lengths(points)
    checks = max(8, min(4000, int(length/35)))
    for a in starts:
        for b in finishes:
            if b <= a+1:
                continue
            traveled = cumulative[b]-cumulative[a]
            if abs(traveled-length) > max(25, length*.07):
                continue
            # Compare both paths in the same direction at equal fractions of arc length.
            close = 0
            for i in range(1, checks):
                expected = interpolate(path, trace, length*i/checks)
                actual = interpolate(points, cumulative, cumulative[a]+traveled*i/checks)
                delta = distance(expected, actual)
                if delta > 75:
                    break
                if delta <= 30:
                    close += 1
            else:
                if close < .9*(checks-1):
                    continue
                seconds = section[b][0]-section[a][0]
                if seconds < 5:
                    continue
                effort = {"seconds": seconds}
                values = [r[2] for r in section[a:b]]
                if len(values) == seconds and all(w is not None and 0 <= w <= 3500 for w in values):
                    effort["watts"] = round(sum(values)/seconds)
                yield effort
                break


def history(segments, rides):
    found = defaultdict(list)
    eligible = [(i, s["path"]) for i, s in enumerate(segments) if s.get("path")]
    for ride in rides:
        for section in chunks(ride):
            for i, path in eligible:
                found[i].extend(match(section, path))
    matches = []
    for i, efforts in found.items():
        if efforts:
            s = segments[i]
            key = {name:s.get(name) for name in ("id","name","lat","lon","km")}
            matches.append(dict(segment=key, count=len(efforts),
                                **min(efforts,key=lambda effort:effort["seconds"])))
    return {"localEfforts": matches}


def load_rides(source):
    for i, raw in enumerate(inputs(source),1):
        try:
            yield positions(raw)
        except ImportError:
            sys.exit("Install fitdecode in your virtual environment.")
        except Exception as exc:
            print(f"Skipped workout #{i} ({type(exc).__name__})",file=sys.stderr)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("segments",type=Path,help="JSON from Export segments")
    p.add_argument("workouts",type=Path,help="cycling FIT directory, file or ZIP")
    args = p.parse_args()
    segments = json.loads(args.segments.read_text(encoding="utf-8"))
    if not isinstance(segments,list) or not any(s.get("path") for s in segments):
        p.error("Export at least one personal segment with a trace first.")
    result = history(segments,load_rides(args.workouts))
    print(json.dumps(result,indent=2))


if __name__ == "__main__":
    main()
