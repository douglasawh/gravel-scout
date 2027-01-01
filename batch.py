"""Fetch cycling segment details in resumable batches with one authorization."""
import argparse
import json
import os
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.request import Request

from discover import ROOT, candidates
from strava_auth import authorize, fetch_json


def segment_ids(text):
    """Accept the planner's ID list, exported segments or one ID/link per line."""
    if text.lstrip().startswith("["):
        entries = json.loads(text)
    else:
        entries = [line.strip() for line in text.splitlines() if line.strip()]
    ids = {}
    for entry in entries:
        if isinstance(entry, dict):
            entry = entry.get("id_str") if entry.get("id_str") is not None else entry.get("id")
            if entry is None:
                continue
        match = re.fullmatch(
            r"(?:https://(?:www\.)?strava\.com/segments/)?([1-9][0-9]{0,19})/?(?:[?#].*)?",
            str(entry))
        if not match:
            raise ValueError("Expected segment IDs or Strava segment links.")
        ids[match[1]] = None
    if not ids:
        raise ValueError("No segment IDs found.")
    return list(ids)


def write_json(path, data):
    # Replace only after the entire file is written, including on interruption.
    with NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8") as out:
        temp = Path(out.name)
        try:
            json.dump(data, out, indent=2)
            out.write("\n")
        except BaseException:
            out.close()
            temp.unlink()
            raise
    temp.replace(path)


def lookup(segment, token):
    request = Request(ROOT + "/" + segment, headers={"Authorization": "Bearer " + token})
    try:
        detail = fetch_json(request)
    except HTTPError as exc:
        if exc.code != 404:
            raise
        return None
    if not isinstance(detail, dict) or str(detail.get("id")) != segment:
        raise ValueError("Unexpected Strava response. Check the segment ID.")
    return next(candidates(detail), None)


def run(ids, folder, limit, get_token):
    checkpoint = folder / "progress.json"
    output = folder / "segments.json"
    if checkpoint.exists():
        state = json.loads(checkpoint.read_text(encoding="utf-8"))
        if (not isinstance(state, dict) or state.get("format") != "scout-batch-1"
                or state.get("ids") != ids or not isinstance(state.get("results"), list)):
            raise ValueError("Different input or invalid checkpoint. Choose a new --out directory.")
        results = state["results"]
        if len(results) > len(ids) or any(
                row is not None and (not isinstance(row, dict) or row.get("id") != ids[i])
                for i, row in enumerate(results)):
            raise ValueError("Invalid checkpoint results.")
    else:
        if folder.exists() and any(folder.iterdir()):
            raise ValueError("Choose an empty --out directory for a new batch.")
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        results = []
        state = {"format": "scout-batch-1", "ids": ids, "results": results}
        write_json(checkpoint, state)

    pending = ids[len(results):len(results)+limit]
    try:
        if pending:
            token = get_token()
            for segment in pending:
                item = lookup(segment, token)
                results.append(item)
                write_json(checkpoint, state)
                status = "unavailable or ineligible" if item is None else " / ".join(
                    f"{key.upper()} {item[key]} s" if item[key] else f"{key.upper()} unknown"
                    for key in ("kom", "qom"))
                print(f"{len(results)}/{len(ids)} · {segment} · {status}", file=sys.stderr)
    finally:
        rows = [row for row in results if row is not None]
        if rows:
            write_json(output, rows)
            print(f"Import {output} ({len(rows)} cycling segments).", file=sys.stderr)
    remaining = len(ids) - len(results)
    if remaining:
        print(f"{remaining} remaining. Repeat the command to continue.", file=sys.stderr)
    elif not rows:
        raise ValueError("No eligible cycling segments found.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="ID list, JSON segment export or text links")
    parser.add_argument("--out", type=Path, default=Path("private/batch"),
                        help="directory for this batch, reused to resume")
    parser.add_argument("--limit", type=int, default=25, help="maximum detail requests per invocation")
    parser.add_argument("--authorize", action="store_true", help="use local browser authorization")
    parser.add_argument("--dry-run", action="store_true", help="count IDs without contacting Strava")
    args = parser.parse_args()
    if not 1 <= args.limit <= 100:
        parser.error("Choose a request limit between 1 and 100.")

    def get_token():
        if args.authorize:
            return authorize()
        token = os.getenv("STRAVA_ACCESS_TOKEN")
        if not token:
            raise ValueError("Set STRAVA_ACCESS_TOKEN or use --authorize.")
        return token

    try:
        ids = segment_ids(args.input.read_text(encoding="utf-8-sig"))
        if args.dry_run:
            print(f"{len(ids)} unique IDs. Up to {min(args.limit, len(ids))} requests per run.")
            return
        run(ids, args.out, args.limit, get_token)
    except HTTPError as exc:
        hint = "Wait for the rate limit to reset." if exc.code == 429 else "Check access and authorization."
        sys.exit(f"Strava HTTP {exc.code}. {hint} Repeat the command to resume.")
    except KeyboardInterrupt:
        sys.exit("Interrupted. Repeat the command to resume.")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        sys.exit(f"Cannot finish batch: {exc}")


if __name__ == "__main__":
    main()
