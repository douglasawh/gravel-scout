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


def window_peaks(samples, durations=DURATIONS, max_missing=0, *, elapsed_only=False):
    """Score complete elapsed windows. Missing readings contribute zero work.

    Prefer windows inside the total gap budget, then total work and coverage.
    The budget never exceeds 1% of a duration. Fall back to interrupted windows
    only where no qualifying positive effort exists.
    """
    if not isinstance(max_missing, int) or not 0 <= max_missing <= 30:
        raise ValueError("Missing seconds must be between 0 and 30")
    clean = [(t, w) for t, w in dedupe_samples(samples)
             if w is not None and 0 <= w <= 3500]
    result = {}
    if not clean:
        return result
    for seconds in durations:
        if clean[-1][0] - clean[0][0] + 1 < seconds:
            continue
        budget = seconds if elapsed_only else min(max_missing, seconds // 100)
        left = total = 0
        eligible = fallback = (0, 0)
        for right, (stamp, watts) in enumerate(clean):
            total += watts
            while clean[left][0] <= stamp - seconds:
                total -= clean[left][1]
                left += 1
            # With nonnegative power, an optimum can end at a sample. The
            # earliest complete window dominates any shorter starting prefix.
            missing = seconds - (right - left + 1)
            if missing <= budget:
                if total > eligible[0] or (total == eligible[0] and missing < eligible[1]):
                    eligible = total, missing
            elif total > fallback[0] or (total == fallback[0] and missing < fallback[1]):
                fallback = total, missing
        total, missing = eligible if eligible[0] else fallback
        if total:
            result[seconds] = {"watts": round(total / seconds), "missing": missing}
    return result


def elapsed_peaks(samples, durations=DURATIONS):
    # Unlimited elapsed comparison, including gaps of any length.
    return {t: item["watts"] for t, item in
            window_peaks(samples, durations, elapsed_only=True).items()}


def peaks_with_flags(samples, durations=DURATIONS):
    return {t: {"watts": item["watts"], "interrupted": bool(item["missing"])}
            for t, item in window_peaks(samples, durations).items()}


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


def curve_export(source, since=None, until=None, coverage=False, max_missing=0):
    best = {}
    gaps = {}
    seen = used = errors = 0
    days = set()
    for raw in inputs(source):
        seen += 1
        try:
            samples = decode(raw, since, until)
            flagged = window_peaks(samples, max_missing=max_missing)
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
            budget = min(max_missing, seconds // 100)
            w, missing = info["watts"], info["missing"]
            score = (missing <= budget, w, -missing)
            if seconds not in best or score > (gaps[seconds] <= budget, best[seconds], -gaps[seconds]):
                best[seconds] = w
                gaps[seconds] = missing
    print(f"{used} of {seen} FIT files contributed power. {errors} decode errors.", file=sys.stderr)
    if days:
        dates = [datetime.fromtimestamp(day * 86400, timezone.utc).date() for day in sorted(days)]
        months = sorted({d.isoformat()[:7] for d in dates})
        print(f"Power samples on {len(days)} UTC days from {dates[0]} to {dates[-1]}.",
              file=sys.stderr)
        print("Months with samples: " + ", ".join(months), file=sys.stderr)
    return {"wattsBySecond": best,
            "interruptedSeconds": sorted(t for t in best if gaps[t]),
            "missingBySecond": {t: gaps[t] for t in best if gaps[t]}}


def summarize(source, since=None, until=None, coverage=False):
    return curve_export(source, since, until, coverage)["wattsBySecond"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="directory, workout ZIP, FIT or FIT.GZ")
    parser.add_argument("--since", type=date.fromisoformat, help="first UTC date (YYYY-MM-DD)")
    parser.add_argument("--through", type=date.fromisoformat, help="last UTC date (YYYY-MM-DD)")
    parser.add_argument("--inventory", action="store_true", help="only count file types in a ZIP")
    parser.add_argument("--coverage", action="store_true", help="report dates with cycling power to stderr")
    parser.add_argument("--max-missing", type=int, default=0, metavar="SECONDS",
                        help="Allow up to 30 missing seconds per effort, capped at 1%% of duration")
    args = parser.parse_args()
    if not 0 <= args.max_missing <= 30:
        parser.error("--max-missing must be between 0 and 30.")
    if args.since and args.through and args.since > args.through:
        parser.error("Start date must be on or before end date.")
    try:
        if args.inventory:
            print(json.dumps(inventory(args.source), indent=2))
            return
        curve = curve_export(args.source, midnight(args.since) if args.since else None,
                         midnight(args.through)+86400 if args.through else None, coverage=args.coverage,
                         max_missing=args.max_missing)
    except ImportError:
        sys.exit("Install fitdecode in your virtual environment first.")
    except (OSError, ValueError, zipfile.BadZipFile, RuntimeError) as exc:
        sys.exit(f"Cannot read export: {exc}")
    if not curve["wattsBySecond"]:
        sys.exit("No cycling power samples found. Check the input and date range.")
    print(json.dumps(curve, indent=2))


if __name__ == "__main__":
    main()
