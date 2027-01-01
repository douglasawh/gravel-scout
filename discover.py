"""Fetch public cycling candidates in one read-only Strava API request."""
import argparse
import json
import math
import os
import re
import sys
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request

from strava_auth import authorize, fetch_json

DEFAULT_API_BASE = "https://www.strava.com/api/v3"
NEXT_API_BASE = "https://v3.api.strava.com"
API_BASE = os.getenv("STRAVA_API_BASE", DEFAULT_API_BASE).rstrip("/")
ROOT = API_BASE + "/segments"


def segments_root(base=None):
    resolved = (base if base is not None else os.getenv("STRAVA_API_BASE", DEFAULT_API_BASE)).rstrip("/")
    return resolved + "/segments"


def record_seconds(row, category):
    """Read the selected record only. Strava may omit xoms entirely."""
    xoms = row.get("xoms")
    value = xoms.get(category) if isinstance(xoms, dict) else None
    if isinstance(value, str):
        value = value.strip()
        if re.fullmatch(r"[0-9]{1,5}s?", value):
            value = int(value.rstrip("s"))
        elif re.fullmatch(r"(?:[0-9]{1,2}:[0-5][0-9]|[0-9]{1,4}):[0-5][0-9]", value):
            seconds = 0
            for part in value.split(":"):
                seconds = seconds * 60 + int(part)
            value = seconds
    return value if type(value) is int and 2 <= value <= 86400 else None


def candidates(payload):
    rows = payload if isinstance(payload, list) else payload.get("segments", [payload])
    for row in rows:
        if row.get("private") or row.get("hazardous") or row.get("activity_type", "Ride") != "Ride":
            continue
        lat, lon = row["start_latlng"]
        grade = row["avg_grade"] if "avg_grade" in row else row["average_grade"]
        seg_id = str(row.get("id_str") if row.get("id_str") is not None else row["id"])
        item = dict(id=seg_id, name=row["name"], lat=lat, lon=lon,
                    km=round(row["distance"] / 1000, 5), grade=grade,
                    surface="Unknown")
        for category in ("kom", "qom"):
            item[category] = record_seconds(row, category)
            if item[category] is not None:
                item[category + "Source"] = "strava"
        polyline = row.get("points") or (row.get("map") or {}).get("polyline")
        if polyline:
            item["points"] = polyline
        if row.get("total_elevation_gain") is not None:
            item["gain"] = row["total_elevation_gain"]
        stats = row.get("athlete_segment_stats") or {}
        if stats.get("pr_elapsed_time"):
            item["pr"] = stats["pr_elapsed_time"]
        if row.get("athlete_count"):
            item["athletes"] = row["athlete_count"]
        yield item


def endpoint(args):
    if args.segment:
        match = re.fullmatch(r"(?:https://(?:www\.)?strava\.com/segments/)?([1-9][0-9]{0,19})/?", args.segment)
        if not match:
            raise ValueError("Supply a numeric ID or a Strava segment URL.")
        return ROOT + "/" + match[1]
    if args.starred:
        if args.page < 1:
            raise ValueError("Page numbers start at 1.")
        return ROOT + "/starred?" + urlencode({"page": args.page, "per_page": 100})
    if not (-85 <= args.lat <= 85 and -180 <= args.lon <= 180 and 0 < args.km <= 200):
        raise ValueError("Check center coordinates and half-width (0–200 km).")
    dy = args.km / 111.2
    dx = dy / math.cos(math.radians(args.lat))
    bounds = [args.lat-dy, args.lon-dx, args.lat+dy, args.lon+dx]
    if abs(args.lon)+dx > 180:
        raise ValueError("Select a box that stays on one side of the antimeridian.")
    return ROOT + "/explore?" + urlencode(dict(bounds=",".join(map(str, bounds)), activity_type="riding"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lat", type=float, default=44.986)
    parser.add_argument("--lon", type=float, default=-93.276)
    parser.add_argument("--km", type=float, default=40, help="half-width of search box in km (requires Strava Extended Access since Sept 1, 2026)")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--segment", help="numeric ID or URL for one segment")
    group.add_argument("--starred", action="store_true", help="one page of starred segments")
    parser.add_argument("--page", type=int, default=1, help="page for --starred")
    parser.add_argument("--authorize", action="store_true", help="use one-shot local browser authorization")
    args = parser.parse_args()
    token = os.getenv("STRAVA_ACCESS_TOKEN")
    if not token and not args.authorize:
        parser.error("Set STRAVA_ACCESS_TOKEN or use --authorize.")
    try:
        url = endpoint(args)
        if args.authorize:
            token = authorize()
        request = Request(url, headers={"Authorization": "Bearer " + token})
        rows = list(candidates(fetch_json(request)))
    except HTTPError as exc:
        sys.exit(f"Strava returned HTTP {exc.code}. Check token, API access and limits.")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        sys.exit(f"Cannot load Strava segments: {exc}")
    if not rows:
        sys.exit("No eligible cycling segments returned.")
    if args.segment:
        for category in ("kom", "qom"):
            seconds = rows[0][category]
            label = category.upper()
            print(f"Strava {label}: {seconds} s" if seconds else
                  f"No usable Strava {label}. Check the segment manually.", file=sys.stderr)
    print(json.dumps(rows, indent=2))


if __name__ == "__main__":
    main()
