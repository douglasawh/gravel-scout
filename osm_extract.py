"""Build a local road layer from a trusted regional OSM PBF or .osm file."""
import argparse
import json
import math
from pathlib import Path
import sys

GRAVEL = {"fine_gravel", "gravel", "compacted", "pebblestone"}
KEEP = {"highway", "surface", "name", "bicycle", "oneway", "oneway:bicycle", "motorroad",
        "vehicle", "access", "junction", "service", "area", "ford", "tracktype", "smoothness"}
MAX_BYTES = 25_000_000


def bounds(lat, lon, km):
    if not (-80 <= lat <= 80 and -180 <= lon <= 180 and 0 < km <= 300):
        raise ValueError("Check center and half-width (0–300 km).")
    dy = km / 111.195
    dx = dy / math.cos(math.radians(lat))
    if abs(lon) + dx > 180:
        raise ValueError("Select an area on one side of the antimeridian.")
    return lat-dy, lon-dx, lat+dy, lon+dx


def intersects(a, b, box):
    # Slab test for line intersection, so a long edge crossing the box is retained.
    low, high = 0., 1.
    for axis in (0, 1):
        delta = b[axis]-a[axis]
        if delta == 0:
            if not box[axis] <= a[axis] <= box[axis+2]:
                return False
            continue
        start = (box[axis]-a[axis])/delta
        end = (box[axis+2]-a[axis])/delta
        low = max(low, min(start,end))
        high = min(high, max(start,end))
        if low > high:
            return False
    return True


def elements(source, box, gravel_only):
    import osmium
    processor = osmium.FileProcessor(str(source)).with_locations()
    for way in processor:
        if way.is_node():
            if gravel_only or not way.location.valid():
                continue
            lat, lon = way.location.lat, way.location.lon
            if not (box[0] <= lat <= box[2] and box[1] <= lon <= box[3]):
                continue
            tags = way.tags
            if (tags.get("highway") in ("traffic_signals", "stop")
                    or tags.get("railway") in ("crossing", "level_crossing")
                    or tags.get("crossing") == "traffic_signals"):
                yield dict(type="node", id=way.id, lat=lat, lon=lon,
                           tags={t.k: t.v for t in tags if t.k in ("highway", "railway", "crossing")})
            continue
        if not way.is_way() or "highway" not in way.tags:
            continue
        if gravel_only and way.tags.get("surface") not in GRAVEL:
            continue
        points = []
        ids = []
        inside = False
        for node in way.nodes:
            if not node.location.valid():
                points.clear()
                break
            point = (node.location.lat, node.location.lon)
            if not inside and points:
                inside = intersects(points[-1], point, box)
            points.append(point)
            ids.append(node.ref)
        if not inside or len(points) < 2:
            continue
        tags = {t.k:t.v for t in way.tags if t.k in KEEP or "conditional" in t.k or t.k.startswith("bicycle:")}
        yield dict(type="way", id=way.id, tags=tags, nodes=ids,
                   geometry=[dict(lat=lat,lon=lon) for lat,lon in points])


def build(source, box, gravel_only):
    rows = []
    size = 512
    has_roads = False
    for element in elements(source, box, gravel_only):
        has_roads |= element["type"] == "way"
        row = json.dumps(element, separators=(",", ":"))
        size += len(row)+1
        if size > MAX_BYTES:
            raise ValueError("Layer exceeds 25 MB. Reduce --km or use --gravel-only for scouting.")
        rows.append(row)
    if not has_roads:
        raise ValueError("No matching roads. Check extract coverage, tags and coordinates.")
    meta = dict(gravelOnly=gravel_only, controls=not gravel_only, bounds=box,
                attribution="© OpenStreetMap contributors, ODbL https://www.openstreetmap.org/copyright")
    return '{"scout":'+json.dumps(meta)+',"elements":['+",".join(rows)+"]}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source",type=Path)
    parser.add_argument("--lat",type=float,default=44.986)
    parser.add_argument("--lon",type=float,default=-93.276)
    parser.add_argument("--km",type=float,default=5,help="half-width in kilometers")
    parser.add_argument("--gravel-only",action="store_true",help="discovery only, no surface matching or routing")
    args=parser.parse_args()
    try:
        print(build(args.source,bounds(args.lat,args.lon,args.km),args.gravel_only))
    except ImportError:
        sys.exit("Install osmium in your Python virtual environment.")
    except (ValueError,OSError,RuntimeError) as exc:
        sys.exit(f"Cannot build layer: {exc}")


if __name__=="__main__":
    main()
