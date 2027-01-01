"""Compute peak mean power from cycling FIT files or ZIP archives sampled at 1 Hz."""
import argparse
import gzip
import json
import io
import zipfile
from datetime import date, datetime, timezone
from pathlib import Path
import sys

DURATIONS = (1, 5, 15, 30, 60, 120, 180, 300, 600, 1200, 3600, 5400, 7200, 10800, 14400, 18000, 21600, 28800)


def dedupe_samples(samples):
    """Sort by timestamp and keep the latest valid power sample per second."""
    by_stamp = {}
    for stamp, watts in samples:
        valid = watts is not None and 0 <= watts <= 3500
        if stamp not in by_stamp:
            by_stamp[stamp] = watts
        else:
            prev_valid = by_stamp[stamp] is not None and 0 <= by_stamp[stamp] <= 3500
            if valid or not prev_valid:
                by_stamp[stamp] = watts
    return sorted(by_stamp.items())


def peaks(samples):
    # Only continuous windows. Do not join intervals across pauses or files.
    result = {}
    previous = None
    sums = [0]
    for stamp, watts in dedupe_samples(samples):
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


def elapsed_peaks(samples, durations=DURATIONS):
    """Elapsed-time mean power over [t, t+d) treating pauses/gaps as 0 W."""
    clean = [(stamp, watts) for stamp, watts in dedupe_samples(samples)
             if watts is not None and 0 <= watts <= 3500]
    if not clean:
        return {}
    span = clean[-1][0] - clean[0][0] + 1
    result = {}
    n = len(clean)
    for seconds in durations:
        if seconds > span:
            break
        left = 0
        window_sum = 0.0
        best_sum = 0.0
        for right in range(n):
            rt, rw = clean[right]
            window_sum += rw
            while clean[left][0] <= rt - seconds:
                window_sum -= clean[left][1]
                left += 1
            if window_sum > best_sum:
                best_sum = window_sum
        if best_sum > 0:
            result[seconds] = round(best_sum / seconds)
    return result


def peaks_with_flags(samples, durations=DURATIONS):
    """Prefer strictly continuous peaks; fill gap-broken durations as interrupted elapsed-time."""
    deduped = dedupe_samples(samples)
    continuous = peaks(deduped)
    elapsed = elapsed_peaks(deduped, durations)
    out = {}
    for seconds in durations:
        if seconds in continuous:
            out[seconds] = {"watts": continuous[seconds], "interrupted": False}
        elif seconds in elapsed:
            out[seconds] = {"watts": elapsed[seconds], "interrupted": True}
    return out


MAX_FILE = 64 * 1024 * 1024
MAX_TOTAL = 4 * 1024 * 1024 * 1024


def read_fit(source, name):
    """Limit expansion of compressed input and never extract archive paths."""
    if name.lower().endswith(".gz"):
        source = gzip.GzipFile(fileobj=source, mode="rb")
    content = source.read(MAX_FILE + 1)
    if len(content) > MAX_FILE:
        raise ValueError("FIT file exceeds 64 MiB")
    return content


def inputs(path):
    if path.is_file() and path.suffix.lower() == ".zip":
        total = 0
        with zipfile.ZipFile(path) as archive:
            for info in archive.infolist():
                if info.is_dir() or not info.filename.lower().endswith((".fit", ".fit.gz")):
                    continue
                if info.file_size > MAX_FILE:
                    raise ValueError("ZIP member exceeds 64 MiB")
                with archive.open(info) as source:
                    raw = read_fit(source, info.filename)
                total += len(raw)
                if total > MAX_TOTAL:
                    raise ValueError("Select a smaller export (4 GiB expanded FIT limit)")
                yield raw
    else:
        for file in (path.rglob("*") if path.is_dir() else [path]):
            if file.is_file() and file.name.lower().endswith((".fit", ".fit.gz")):
                with file.open("rb") as source:
                    yield read_fit(source, file.name)


def decode(raw, since=None, until=None):
    import fitdecode
    samples, sports = [], set()
    with fitdecode.FitReader(io.BytesIO(raw)) as reader:
        for frame in reader:
            if not isinstance(frame, fitdecode.FitDataMessage):
                continue
            if frame.name in ("session", "sport"):
                sport = frame.get_value("sport", fallback=None)
                if sport is not None:
                    sports.add(sport)
            if frame.name == "record":
                stamp = frame.get_value("timestamp", fallback=None)
                if stamp is not None:
                    ts = int(stamp.timestamp())
                    if since is not None and ts < since:
                        continue
                    if until is not None and ts >= until:
                        continue
                    samples.append((ts, frame.get_value("power", fallback=None)))
    # Mixed sports are excluded. Missing sport is allowed for cycling-only exports.
    if sports and not sports.issubset({"cycling", 2}):
        return []
    return samples


def records(path):
    with path.open("rb") as source:
        return decode(read_fit(source, path.name))


def midnight(day):
    return int(datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp())


def inventory(path):
    """Read ZIP metadata only. Do not expose activity names or extract files."""
    counts = {}
    with zipfile.ZipFile(path) as archive:
        for info in archive.infolist():
            if info.is_dir():
                continue
            name = info.filename.lower()
            kind = next((ext for ext in ("fit.gz", "fit", "tcx.gz", "tcx", "gpx.gz",
                                         "gpx", "csv", "zip") if name.endswith("." + ext)), "other")
            counts[kind] = counts.get(kind, 0) + 1
    return counts


def curve_export(source, since=None, until=None, coverage=False):
    best = {}
    interrupted = {}
    seen = used = errors = 0
    days = set()
    for raw in inputs(source):
        seen += 1
        try:
            samples = decode(raw, since, until)
            flagged = peaks_with_flags(samples)
            if coverage and flagged:
                days.update(stamp // 86400 for stamp, watts in dedupe_samples(samples)
                            if watts is not None and 0 <= watts <= 3500)
        except ImportError:
            raise
        except Exception as exc:
            errors += 1
            print(f"Skipped input #{seen} ({type(exc).__name__})", file=sys.stderr)
            continue
        if flagged:
            used += 1
        for seconds, info in flagged.items():
            w, is_int = info["watts"], info["interrupted"]
            # Prefer continuous efforts across files, just as within one file.
            if seconds not in best or (not is_int, w) > (not interrupted[seconds], best[seconds]):
                best[seconds] = w
                interrupted[seconds] = is_int
    print(f"{used} of {seen} FIT files contributed power. {errors} decode errors.", file=sys.stderr)
    if days:
        dates = [datetime.fromtimestamp(day * 86400, timezone.utc).date() for day in sorted(days)]
        months = sorted({d.isoformat()[:7] for d in dates})
        print(f"Power samples on {len(days)} UTC days from {dates[0]} to {dates[-1]}.",
              file=sys.stderr)
        print("Months with samples: " + ", ".join(months), file=sys.stderr)
    return {"wattsBySecond": best,
            "interruptedSeconds": sorted(t for t in best if interrupted[t])}


def summarize(source, since=None, until=None, coverage=False):
    return curve_export(source, since, until, coverage)["wattsBySecond"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="directory, workout ZIP, FIT or FIT.GZ")
    parser.add_argument("--since", type=date.fromisoformat, help="first UTC date (YYYY-MM-DD)")
    parser.add_argument("--through", type=date.fromisoformat, help="last UTC date (YYYY-MM-DD)")
    parser.add_argument("--inventory", action="store_true", help="only count file types in a ZIP")
    parser.add_argument("--coverage", action="store_true", help="report dates with cycling power to stderr")
    args = parser.parse_args()
    if args.since and args.through and args.since > args.through:
        parser.error("Start date must be on or before end date.")
    try:
        if args.inventory:
            print(json.dumps(inventory(args.source), indent=2))
            return
        curve = curve_export(args.source, midnight(args.since) if args.since else None,
                         midnight(args.through)+86400 if args.through else None, coverage=args.coverage)
    except ImportError:
        sys.exit("Install fitdecode in your virtual environment first.")
    except (OSError, ValueError, zipfile.BadZipFile, RuntimeError) as exc:
        sys.exit(f"Cannot read export: {exc}")
    if not curve["wattsBySecond"]:
        sys.exit("No cycling power samples found. Check the input and date range.")
    print(json.dumps(curve, indent=2))


if __name__ == "__main__":
    main()
