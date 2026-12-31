"""Compute peak mean power from unzipped cycling FIT files sampled at 1 Hz."""
import argparse
import gzip
import json
from pathlib import Path
import sys

DURATIONS = (1, 5, 15, 30, 60, 180, 300, 600, 1200, 3600, 7200, 14400, 21600)


def peaks(samples):
    # Only continuous windows. Do not join intervals across pauses or files.
    result = {}
    previous = None
    sums = [0]
    for stamp, watts in samples:
        if previous is None or stamp != previous + 1:
            sums = [0]
        previous = stamp
        if watts is None or not 0 <= watts <= 3500:
            sums = [0]
            continue
        sums.append(sums[-1] + watts)
        for seconds in DURATIONS:
            if seconds >= len(sums):
                break
            total = sums[-1] - sums[-1-seconds]
            if total > result.get(seconds, 0):
                result[seconds] = total
    return {t: round(total/t) for t, total in result.items()}


def records(path):
    import fitdecode
    opener = gzip.open if path.name.lower().endswith(".gz") else open
    with opener(path, "rb") as source, fitdecode.FitReader(source) as reader:
        for frame in reader:
            if isinstance(frame, fitdecode.FitDataMessage) and frame.name == "record":
                timestamp = frame.get_value("timestamp", fallback=None)
                if timestamp is not None:
                    yield int(timestamp.timestamp()), frame.get_value("power", fallback=None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    best = {}
    for path in args.directory.rglob("*"):
        if path.name.lower().endswith((".fit", ".fit.gz")):
            try:
                effort = peaks(records(path))
            except ImportError:
                sys.exit("Install fitdecode in your virtual environment first.")
            except Exception as exc:
                print(f"Skipped {path.name}: {exc}", file=sys.stderr)
                continue
            for t, w in effort.items():
                best[t] = max(w, best.get(t, 0))
    if not best:
        sys.exit("No power samples found. Check your input directory.")
    print(json.dumps({"wattsBySecond": best}, indent=2))


if __name__ == "__main__":
    main()
