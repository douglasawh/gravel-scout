"""Export one Strava Explore response as unverified Gravel Scout candidates."""
import argparse
import json
import math
import os
import sys
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def candidates(payload):
    for row in payload["segments"]:
        lat, lon = row["start_latlng"]
        item = dict(id=str(row["id"]), name=row["name"], lat=lat, lon=lon,
                   km=round(row["distance"] / 1000, 5), grade=row["avg_grade"],
                   surface="Unknown", kom=None)
        if row.get("points"):
            item["points"] = row["points"]
        yield item


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lat", type=float, default=44.986)
    parser.add_argument("--lon", type=float, default=-93.276)
    parser.add_argument("--km", type=float, default=40, help="half-width of search box")
    args = parser.parse_args()
    if not (-85 <= args.lat <= 85 and -180 <= args.lon <= 180 and 0 < args.km <= 200):
        parser.error("Check center coordinates and half-width (0–200 km).")
    token = os.getenv("STRAVA_ACCESS_TOKEN")
    if not token:
        parser.error("Set STRAVA_ACCESS_TOKEN in the environment.")
    dy = args.km / 111.2
    dx = dy / math.cos(math.radians(args.lat))
    bounds = [args.lat-dy, args.lon-dx, args.lat+dy, args.lon+dx]
    if abs(args.lon)+dx > 180:
        parser.error("Select a box that stays on one side of the antimeridian.")
    query = urlencode(dict(bounds=",".join(map(str, bounds)), activity_type="riding"))
    request = Request("https://www.strava.com/api/v3/segments/explore?" + query,
                      headers={"Authorization": "Bearer " + token})
    try:
        with urlopen(request, timeout=20) as response:
            rows = list(candidates(json.load(response)))
    except HTTPError as exc:
        sys.exit(f"Strava returned HTTP {exc.code}. Check token, API access and limits.")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        sys.exit(f"Cannot load Strava segments: {exc}")
    if not rows:
        sys.exit("No segments returned for this area.")
    print(json.dumps(rows, indent=2))


if __name__ == "__main__":
    main()
