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


def summarize(source, since=None, until=None, coverage=False):
    best = {}
    seen = used = errors = 0
    days = set()
    for raw in inputs(source):
        seen += 1
        try:
            samples = decode(raw, since, until)
            effort = peaks(samples)
            if coverage and effort:
                days.update(stamp // 86400 for stamp, watts in samples
                            if watts is not None and 0 <= watts <= 3500)
        except ImportError:
            raise
        except Exception as exc:
            errors += 1
            print(f"Skipped input #{seen} ({type(exc).__name__})", file=sys.stderr)
            continue
        if effort:
            used += 1
        for seconds, watts in effort.items():
            best[seconds] = max(watts, best.get(seconds, 0))
    print(f"{used} of {seen} FIT files contributed power. {errors} decode errors.", file=sys.stderr)
    if days:
        dates = [datetime.fromtimestamp(day * 86400, timezone.utc).date() for day in sorted(days)]
        months = sorted({d.isoformat()[:7] for d in dates})
        print(f"Power samples on {len(days)} UTC days from {dates[0]} to {dates[-1]}.",
              file=sys.stderr)
        print("Months with samples: " + ", ".join(months), file=sys.stderr)
    return best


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
        best = summarize(args.source, midnight(args.since) if args.since else None,
                         midnight(args.through)+86400 if args.through else None, coverage=args.coverage)
    except ImportError:
        sys.exit("Install fitdecode in your virtual environment first.")
    except (OSError, ValueError, zipfile.BadZipFile, RuntimeError) as exc:
        sys.exit(f"Cannot read export: {exc}")
    if not best:
        sys.exit("No cycling power samples found. Check the input and date range.")
    print(json.dumps({"wattsBySecond": best}, indent=2))


if __name__ == "__main__":
    main()
