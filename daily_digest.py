"""Deterministic morning digest & optional Strava segment auto-starring.

Strictly stdlib + local repo helpers. Zero LLM calls, zero Strava API data sent
to any model.

Note: Strava's Routes API is read-only and does not support starring or
unstarring routes programmatically. Only cycling segments can be auto-starred
via ``PUT /api/v3/segments/{id}/starred`` (requires ``profile:write`` scope).
"""
from __future__ import annotations

import argparse
import csv
from datetime import date, datetime, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
import html
import json
import math
import os
from pathlib import Path
import re
import smtplib
import ssl
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from strava_auth import fetch_json

DEFAULT_API_BASE = "https://www.strava.com/api/v3"
DEFAULT_STATE_FILE = ".scout_starred_state.json"
DEFAULT_LAT = 44.9778
DEFAULT_LON = -93.2650
OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"

RWGPS_URL_RE = re.compile(r"https?://(?:www\.)?ridewithgps\.com/routes/(\d+)", re.IGNORECASE)
SEG_ID_RE = re.compile(r"^[1-9][0-9]{0,19}$")


def redact_secret(text: str, *secrets_to_hide: str | None) -> str:
    """Replace any provided secret values in text with '[REDACTED]'."""
    cleaned = str(text)
    for secret in secrets_to_hide:
        if secret:
            cleaned = cleaned.replace(secret, "[REDACTED]")
    cleaned = re.sub(r"(Bearer\s+)[^\s\"']+", r"\1[REDACTED]", cleaned, flags=re.IGNORECASE)
    return cleaned


def decode_polyline(encoded: str) -> list[tuple[float, float]]:
    """Decode a Google-encoded polyline string into (lat, lon) pairs."""
    coords: list[tuple[float, float]] = []
    index = 0
    lat = 0
    lon = 0
    length = len(encoded)
    while index < length:
        for is_lon in (False, True):
            result = 0
            shift = 0
            while True:
                if index >= length:
                    return coords
                byte = ord(encoded[index]) - 63
                index += 1
                result |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
            delta = ~(result >> 1) if (result & 1) else (result >> 1)
            if is_lon:
                lon += delta
            else:
                lat += delta
        coords.append((lat / 1e5, lon / 1e5))
    return coords


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Initial compass bearing in degrees [0, 360) from point 1 to point 2."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dlon = math.radians(lon2 - lon1)
    y = math.sin(dlon) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlon)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def compass_label(degrees: float) -> str:
    """Convert bearing degrees to 8-point compass label."""
    dirs = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")
    idx = int(((degrees % 360.0) + 22.5) // 45.0) % 8
    return dirs[idx]


def _float_or_none(value) -> float | None:
    if value is None or value == "":
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def normalize_segment(raw: dict) -> dict | None:
    """Normalize a gravel-scout segment dict from JSON or CSV."""
    if not isinstance(raw, dict) or raw.get("private") is True or raw.get("hazardous") is True:
        return None
    raw_id = raw.get("id_str") if raw.get("id_str") is not None else raw.get("id")
    seg_id = str(raw_id).strip() if raw_id is not None else ""
    if not SEG_ID_RE.match(seg_id):
        return None
    name = str(raw.get("name") or f"Segment {seg_id}").strip()
    km = _float_or_none(raw.get("km"))
    if km is None and raw.get("distance") is not None:
        dist_m = _float_or_none(raw.get("distance"))
        km = round(dist_m / 1000.0, 5) if dist_m is not None else None
    grade = _float_or_none(raw.get("grade"))
    if grade is None:
        grade = _float_or_none(raw.get("avg_grade"))
    if grade is None:
        grade = _float_or_none(raw.get("average_grade"))
    lat = _float_or_none(raw.get("lat"))
    lon = _float_or_none(raw.get("lon"))
    if (lat is None or lon is None) and isinstance(raw.get("start_latlng"), (list, tuple)):
        if len(raw["start_latlng"]) >= 2:
            lat = _float_or_none(raw["start_latlng"][0])
            lon = _float_or_none(raw["start_latlng"][1])
    bearing = _float_or_none(raw.get("bearing"))
    if bearing is None:
        bearing = _float_or_none(raw.get("heading"))
    points = raw.get("points")
    if bearing is None and isinstance(points, str) and len(points) >= 4:
        pts = decode_polyline(points)
        if len(pts) >= 2 and pts[0] != pts[-1]:
            bearing = bearing_deg(pts[0][0], pts[0][1], pts[-1][0], pts[-1][1])
    surface = str(raw.get("surface") or "Unknown").strip()
    return {
        "id": seg_id,
        "name": name,
        "lat": lat,
        "lon": lon,
        "km": km,
        "grade": grade,
        "bearing": bearing % 360.0 if bearing is not None else None,
        "surface": surface,
        "url": f"https://www.strava.com/segments/{seg_id}",
    }


def load_segments(path: str | Path) -> list[dict]:
    """Load saved local segments from a JSON or CSV file."""
    file_path = Path(path)
    text = file_path.read_text(encoding="utf-8-sig").strip()
    if not text:
        return []
    raw_rows: list[dict]
    if file_path.suffix.lower() == ".csv":
        reader = csv.DictReader(text.splitlines())
        raw_rows = list(reader)
    else:
        parsed = json.loads(text)
        if isinstance(parsed, list):
            raw_rows = parsed
        elif isinstance(parsed, dict) and isinstance(parsed.get("segments"), list):
            raw_rows = parsed["segments"]
        else:
            raise ValueError("Expected JSON list or object with a 'segments' array.")

    seen: set[str] = set()
    segments: list[dict] = []
    for row in raw_rows:
        seg = normalize_segment(row)
        if seg and seg["id"] not in seen:
            seen.add(seg["id"])
            segments.append(seg)
    return segments


def _unfold_ics_lines(text: str) -> str:
    raw = text.lstrip("\ufeff")
    return re.sub(r"\r?\n[ \t]|\r[ \t]", "", raw)


def _unescape_ics_value(value: str) -> str:
    return (
        value.replace("\\n", "\n")
        .replace("\\N", "\n")
        .replace("\\,", ",")
        .replace("\\;", ";")
        .replace("\\\\", "\\")
    )


def _extract_rwgps_urls(*texts: str) -> list[str]:
    seen: set[str] = set()
    urls: list[str] = []
    for text in texts:
        if not text:
            continue
        for match in RWGPS_URL_RE.finditer(str(text)):
            canonical = f"https://ridewithgps.com/routes/{match.group(1)}"
            if canonical not in seen:
                seen.add(canonical)
                urls.append(canonical)
    return urls


def _ics_date_to_iso(raw_value: str) -> str:
    match = re.match(r"^(\d{4})(\d{2})(\d{2})", raw_value.strip())
    return f"{match.group(1)}-{match.group(2)}-{match.group(3)}" if match else ""


def load_events(path: str | Path) -> list[dict]:
    """Load TrainingPeaks events from tp-events.json or an .ics export."""
    file_path = Path(path)
    text = file_path.read_text(encoding="utf-8-sig").strip()
    if not text:
        return []

    events: list[dict] = []
    lower = file_path.name.lower()
    if lower.endswith(".json") or text.startswith(("{", "[")):
        data = json.loads(text)
        rows = data.get("events") if isinstance(data, dict) else data
        if not isinstance(rows, list):
            raise ValueError("Expected tp-events.json array or object with 'events'.")
        for raw in rows:
            if not isinstance(raw, dict) or str(raw.get("status")).upper() == "CANCELLED":
                continue
            ev_date = str(raw.get("date") or "").strip()[:10]
            if not re.match(r"^\d{4}-\d{2}-\d{2}$", ev_date):
                continue
            title = str(raw.get("title") or "Untitled Event").strip() or "Untitled Event"
            location = str(raw.get("location") or "").strip()
            description = str(raw.get("description") or "").strip()
            supplied = raw.get("rwgps_urls") or raw.get("rwgpsUrls") or []
            if not isinstance(supplied, list):
                supplied = []
            rwgps_urls = _extract_rwgps_urls(*[str(u) for u in supplied], description, location)
            events.append(
                {
                    "title": title,
                    "date": ev_date,
                    "all_day": bool(raw.get("all_day", raw.get("allDay", False))),
                    "location": location,
                    "description": description,
                    "rwgps_urls": rwgps_urls,
                }
            )
    elif lower.endswith(".ics") or "BEGIN:VCALENDAR" in text.upper():
        cur: dict | None = None
        for line in _unfold_ics_lines(text).splitlines():
            upper = line.upper()
            if upper == "BEGIN:VEVENT":
                cur = {}
                continue
            if upper == "END:VEVENT":
                if cur and cur.get("date") and cur.get("status") != "CANCELLED":
                    title = (cur.get("summary") or "Untitled Event").strip()
                    location = (cur.get("location") or "").strip()
                    description = (cur.get("description") or "").strip()
                    rwgps_urls = _extract_rwgps_urls(description, cur.get("url", ""), location)
                    events.append(
                        {
                            "title": title,
                            "date": cur["date"],
                            "all_day": bool(cur.get("all_day")),
                            "location": location,
                            "description": description,
                            "rwgps_urls": rwgps_urls,
                        }
                    )
                cur = None
                continue
            if cur is None or ":" not in line:
                continue
            key_part, val_raw = line.split(":", 1)
            parts = key_part.split(";")
            name = parts[0].upper()
            is_date_only = any(p.strip().upper() == "VALUE=DATE" for p in parts[1:])
            if name == "SUMMARY":
                cur["summary"] = _unescape_ics_value(val_raw)
            elif name == "LOCATION":
                cur["location"] = _unescape_ics_value(val_raw)
            elif name == "DESCRIPTION":
                cur["description"] = _unescape_ics_value(val_raw)
            elif name == "URL":
                cur["url"] = _unescape_ics_value(val_raw)
            elif name == "STATUS":
                cur["status"] = val_raw.strip().upper()
            elif name == "DTSTART":
                cur["date"] = _ics_date_to_iso(val_raw)
                cur["all_day"] = is_date_only or bool(re.match(r"^\d{8}$", val_raw.strip()))
    else:
        raise ValueError("Unsupported event file. Use tp-events.json or .ics.")

    events.sort(key=lambda e: (e["date"], e["title"]))
    return events


def select_event_highlights(
    events: list[dict], today: date, window_days: int = 14
) -> tuple[list[dict], list[dict]]:
    """Return (today_events, upcoming_events) within window_days."""
    today_iso = today.isoformat()
    today_events: list[dict] = []
    upcoming_events: list[dict] = []
    for ev in events:
        try:
            ev_date = date.fromisoformat(ev["date"])
        except ValueError:
            continue
        delta = (ev_date - today).days
        if ev["date"] == today_iso:
            today_events.append(ev)
        elif 0 < delta <= window_days:
            upcoming_events.append({**ev, "days_away": delta})
    return today_events, upcoming_events


def fetch_open_meteo_weather(
    lat: float, lon: float, timeout: int = 10, opener=urlopen
) -> dict | None:
    """Fetch current wind & temperature from Open-Meteo (no API key required).

    Returns None gracefully if offline or the response cannot be parsed.
    """
    params = urlencode(
        {
            "latitude": f"{lat:.4f}",
            "longitude": f"{lon:.4f}",
            "current": "temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
            "wind_speed_unit": "kmh",
            "timezone": "auto",
        }
    )
    url = f"{OPEN_METEO_URL}?{params}"
    try:
        with opener(Request(url, headers={"User-Agent": "gravel-scout-daily-digest/1.0"}), timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        cur = payload.get("current") or {}
        wind_kmh = _float_or_none(cur.get("wind_speed_10m"))
        wind_from = _float_or_none(cur.get("wind_direction_10m"))
        if wind_kmh is None or wind_from is None:
            return None
        return {
            "source": "open-meteo",
            "temp_c": _float_or_none(cur.get("temperature_2m")),
            "wind_kmh": wind_kmh,
            "wind_from_deg": wind_from % 360.0,
            "wind_gust_kmh": _float_or_none(cur.get("wind_gusts_10m")),
            "time": cur.get("time"),
        }
    except (OSError, URLError, HTTPError, ValueError, TypeError, KeyError):
        return None


def score_segment(
    segment: dict,
    weather: dict | None = None,
    route_segment_ids: set[str] | None = None,
) -> dict:
    """Deterministically score a segment and build a human-readable reason."""
    score = 0.0
    reasons: list[str] = []

    grade = segment.get("grade")
    if grade is not None:
        abs_grade = abs(grade)
        if abs_grade <= 1.0:
            score += 30.0
            reasons.append(f"flat-friendly ({grade:+.1f}% grade)")
        elif abs_grade <= 2.5:
            score += 18.0
            reasons.append(f"gentle grade ({grade:+.1f}%)")
        elif abs_grade <= 4.5:
            score += 6.0
            reasons.append(f"rolling ({grade:+.1f}% grade)")
        else:
            score -= min(20.0, (abs_grade - 4.5) * 4.0)
            reasons.append(f"steep ({grade:+.1f}% grade)")

    km = segment.get("km")
    if km is not None:
        if 0.8 <= km <= 8.0:
            score += 15.0
            reasons.append(f"{km:.1f} km")
        elif 0.3 <= km <= 15.0:
            score += 8.0
            reasons.append(f"{km:.1f} km")
        else:
            score += 2.0
            reasons.append(f"{km:.1f} km")

    if weather and segment.get("bearing") is not None:
        wind_kmh = weather["wind_kmh"]
        wind_from = weather["wind_from_deg"]
        wind_toward = (wind_from + 180.0) % 360.0
        angle_diff = math.radians(segment["bearing"] - wind_toward)
        alignment = math.cos(angle_diff)  # +1 tailwind, -1 headwind
        speed_factor = min(wind_kmh, 35.0) / 10.0  # smooth cap at 35 km/h
        wind_pts = alignment * speed_factor * 12.0
        score += wind_pts
        dir_label = compass_label(wind_from)
        if alignment >= 0.5:
            reasons.append(f"tailwind ({wind_kmh:.0f} km/h from {dir_label})")
        elif alignment <= -0.5:
            reasons.append(f"headwind ({wind_kmh:.0f} km/h from {dir_label})")
        else:
            reasons.append(f"crosswind ({wind_kmh:.0f} km/h from {dir_label})")
    elif weather:
        reasons.append(f"wind {weather['wind_kmh']:.0f} km/h from {compass_label(weather['wind_from_deg'])} (bearing unknown)")

    if route_segment_ids and segment["id"] in route_segment_ids:
        score += 10.0
        reasons.append("matches event route")

    return {
        **segment,
        "url": segment.get("url") or f"https://www.strava.com/segments/{segment['id']}",
        "score": round(score, 2),
        "reason": ", ".join(reasons) if reasons else "saved candidate segment",
    }


def pick_top_segments(
    segments: list[dict],
    weather: dict | None = None,
    top: int = 3,
    route_segment_ids: set[str] | None = None,
) -> list[dict]:
    """Deterministically rank segments and return the top N picks."""
    if top < 1:
        raise ValueError("--top must be at least 1.")
    scored = [score_segment(seg, weather=weather, route_segment_ids=route_segment_ids) for seg in segments]
    scored.sort(key=lambda s: (-s["score"], s["id"]))
    return scored[:top]


def load_starred_state(state_path: str | Path) -> set[str]:
    """Load segment IDs previously starred by this script ONLY."""
    path = Path(state_path)
    if not path.exists():
        return set()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set()
    ids = data.get("starred_by_script", []) if isinstance(data, dict) else []
    return {str(i).strip() for i in ids if SEG_ID_RE.match(str(i).strip())}


def save_starred_state(state_path: str | Path, starred_ids: set[str]) -> None:
    """Persist ONLY the segment IDs starred by this script."""
    path = Path(state_path)
    payload = {
        "starred_by_script": sorted(starred_ids),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def set_segment_starred(
    segment_id: str,
    starred: bool,
    token: str,
    api_base: str = DEFAULT_API_BASE,
    fetcher=fetch_json,
) -> dict:
    """Call Strava PUT /segments/{id}/starred (requires profile:write scope)."""
    if not SEG_ID_RE.match(str(segment_id)):
        raise ValueError(f"Invalid segment ID: {segment_id!r}")
    if not token:
        raise ValueError("STRAVA_ACCESS_TOKEN is required to star/unstar segments.")
    url = f"{api_base.rstrip('/')}/segments/{segment_id}/starred"
    body = urlencode({"starred": "true" if starred else "false"}).encode("utf-8")
    request = Request(
        url,
        data=body,
        method="PUT",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    try:
        response = fetcher(request)
        if not isinstance(response, dict) or response.get("starred") is not starred:
            raise ValueError("Star update was not confirmed.")
        return response
    except HTTPError as exc:
        raise RuntimeError(
            redact_secret(f"Strava returned HTTP {exc.code} for segment {segment_id}.", token)
        ) from None
    except Exception as exc:
        raise RuntimeError(
            redact_secret(f"Strava request failed for segment {segment_id}: {exc}", token)
        ) from None


def sync_starred_segments(
    picks: list[dict],
    state_path: str | Path = DEFAULT_STATE_FILE,
    star: bool = False,
    unstar_previous: bool = False,
    token: str | None = None,
    api_base: str = DEFAULT_API_BASE,
    fetcher=fetch_json,
) -> dict:
    """Sync segment stars safely, never unstarring manually starred segments.

    Dry-run by default (star=False, unstar_previous=False). Only unstars IDs
    recorded in state_path as starred by this script.
    """
    desired_ids = [p["id"] for p in picks]
    previously_starred = load_starred_state(state_path)
    to_unstar = sorted(previously_starred - set(desired_ids)) if unstar_previous else []
    to_star = [sid for sid in desired_ids if sid not in previously_starred] if star else []
    already_starred = [sid for sid in desired_ids if sid in previously_starred]

    report = {
        "mode": "live" if (star or unstar_previous) else "dry-run",
        "starred": [],
        "unstarred": [],
        "already_starred": already_starred,
        "skipped_dry_run": desired_ids if not star else [],
        "errors": [],
    }

    if not star and not unstar_previous:
        return report

    if not token:
        raise ValueError("Set STRAVA_ACCESS_TOKEN (profile:write scope) to use --star or --unstar-previous.")

    updated_state = set(previously_starred)

    if to_unstar and not picks:
        raise ValueError("Refusing to remove stars with no eligible picks.")

    for sid in to_unstar:
        try:
            set_segment_starred(sid, False, token=token, api_base=api_base, fetcher=fetcher)
            updated_state.discard(sid)
            report["unstarred"].append(sid)
        except Exception as exc:
            report["errors"].append(redact_secret(str(exc), token))

    for sid in to_star:
        try:
            # A PUT on an existing manual star would falsely claim ownership.
            if not SEG_ID_RE.fullmatch(sid):
                raise ValueError("Invalid segment ID.")
            request = Request(f"{api_base.rstrip('/')}/segments/{sid}",
                              headers={"Authorization": f"Bearer {token}"})
            status = fetcher(request).get("starred")
            if status is True:
                report.setdefault("manual", []).append(sid)
                continue
            if status is not False:
                raise ValueError("Cannot confirm current star status. Skipped.")
            set_segment_starred(sid, True, token=token, api_base=api_base, fetcher=fetcher)
            updated_state.add(sid)
            report["starred"].append(sid)
        except Exception as exc:
            report["errors"].append(redact_secret(str(exc), token))

    save_starred_state(state_path, updated_state)
    return report


def format_weather_summary(weather: dict | None) -> str:
    if not weather:
        return "Weather/wind unavailable (offline or skipped)."
    parts = [f"Wind {weather['wind_kmh']:.0f} km/h from {compass_label(weather['wind_from_deg'])} ({weather['wind_from_deg']:.0f}°)"]
    if weather.get("wind_gust_kmh") is not None:
        parts.append(f"gusts {weather['wind_gust_kmh']:.0f} km/h")
    if weather.get("temp_c") is not None:
        parts.append(f"{weather['temp_c']:.1f} °C")
    return ", ".join(parts)


def render_digest_text(
    today: date,
    picks: list[dict],
    weather: dict | None,
    today_events: list[dict],
    upcoming_events: list[dict],
    star_report: dict,
) -> str:
    lines = [
        f"Gravel Scout Daily Digest — {today.isoformat()}",
        "",
        f"Conditions: {format_weather_summary(weather)}",
        "",
    ]
    if today_events:
        lines.append("Today's Events:")
        for ev in today_events:
            lines.append(f"- {ev['title']} ({ev['date']})")
            for rurl in ev.get("rwgps_urls", []):
                lines.append(f"  Route: {rurl}")
        lines.append("")
    elif upcoming_events:
        lines.append("Upcoming Events:")
        for ev in upcoming_events[:3]:
            days = ev.get("days_away")
            suffix = f" (in {days}d)" if days is not None else ""
            lines.append(f"- {ev['title']} — {ev['date']}{suffix}")
            for rurl in ev.get("rwgps_urls", []):
                lines.append(f"  Route: {rurl}")
        lines.append("")

    lines.append("Segments of the Day:")
    if not picks:
        lines.append("- No eligible segments found.")
    for idx, seg in enumerate(picks, 1):
        lines.append(f"{idx}. {seg['name']} (score {seg['score']:.1f})")
        lines.append(f"   Why: {seg['reason']}")
        lines.append(f"   Link: {seg['url']}")
    lines.append("")

    lines.append(f"Auto-star status ({star_report['mode']}):")
    if star_report["mode"] == "dry-run":
        lines.append("- Dry run only. Pass --star with STRAVA_ACCESS_TOKEN (profile:write) to star picks.")
    else:
        lines.append(f"- Starred: {', '.join(star_report['starred']) or 'none'}")
        lines.append(f"- Unstarred (script-managed only): {', '.join(star_report['unstarred']) or 'none'}")
        if star_report.get("manual"):
            lines.append(f"- Preserved manual stars: {len(star_report['manual'])}")
        if star_report["already_starred"]:
            lines.append(f"- Already starred by script: {', '.join(star_report['already_starred'])}")
        for err in star_report["errors"]:
            lines.append(f"- Error: {err}")
    lines.append("- Note: Strava's Routes API is read-only and cannot auto-star routes.")
    return "\n".join(lines) + "\n"


def render_digest_html(
    today: date,
    picks: list[dict],
    weather: dict | None,
    today_events: list[dict],
    upcoming_events: list[dict],
    star_report: dict,
) -> str:
    esc = html.escape
    parts = [
        "<!doctype html>",
        '<html lang="en"><head><meta charset="utf-8"><title>Gravel Scout Daily Digest</title></head>',
        '<body style="font-family:system-ui,-apple-system,sans-serif;max-width:640px;margin:0 auto;padding:16px;color:#1f2937;">',
        f'<h2 style="margin:0 0 8px;">Gravel Scout Daily Digest — {esc(today.isoformat())}</h2>',
        f'<p style="margin:0 0 16px;color:#4b5563;"><strong>Conditions:</strong> {esc(format_weather_summary(weather))}</p>',
    ]

    if today_events:
        parts.append('<h3 style="margin:16px 0 6px;">Today\'s Events</h3><ul>')
        for ev in today_events:
            links = "".join(
                f' &mdash; <a href="{esc(rurl)}">RideWithGPS route</a>' for rurl in ev.get("rwgps_urls", [])
            )
            parts.append(f"<li><strong>{esc(ev['title'])}</strong> ({esc(ev['date'])}){links}</li>")
        parts.append("</ul>")
    elif upcoming_events:
        parts.append('<h3 style="margin:16px 0 6px;">Upcoming Events</h3><ul>')
        for ev in upcoming_events[:3]:
            days = ev.get("days_away")
            suffix = f" (in {days}d)" if days is not None else ""
            links = "".join(
                f' &mdash; <a href="{esc(rurl)}">RideWithGPS route</a>' for rurl in ev.get("rwgps_urls", [])
            )
            parts.append(f"<li><strong>{esc(ev['title'])}</strong> &mdash; {esc(ev['date'])}{esc(suffix)}{links}</li>")
        parts.append("</ul>")

    parts.append('<h3 style="margin:16px 0 6px;">Segments of the Day</h3>')
    if not picks:
        parts.append("<p>No eligible segments found.</p>")
    else:
        parts.append("<ol>")
        for seg in picks:
            parts.append(
                f'<li style="margin-bottom:10px;">'
                f'<a href="{esc(seg["url"])}"><strong>{esc(seg["name"])}</strong></a> '
                f'<span style="color:#6b7280;">(score {seg["score"]:.1f})</span><br>'
                f'<span style="font-size:0.92em;color:#374151;">{esc(seg["reason"])}</span>'
                f"</li>"
            )
        parts.append("</ol>")

    parts.append(f'<h3 style="margin:16px 0 6px;">Auto-star Status ({esc(star_report["mode"])})</h3><ul>')
    if star_report["mode"] == "dry-run":
        parts.append("<li>Dry run only. Pass <code>--star</code> with <code>STRAVA_ACCESS_TOKEN</code> (<code>profile:write</code>) to star picks.</li>")
    else:
        parts.append(f"<li>Starred: {esc(', '.join(star_report['starred']) or 'none')}</li>")
        parts.append(f"<li>Unstarred (script-managed only): {esc(', '.join(star_report['unstarred']) or 'none')}</li>")
        if star_report["already_starred"]:
            parts.append(f"<li>Already starred by script: {esc(', '.join(star_report['already_starred']))}</li>")
        if star_report.get("manual"):
            parts.append(f"<li>Preserved manual stars: {len(star_report['manual'])}</li>")
        for err in star_report["errors"]:
            parts.append(f'<li style="color:#b91c1c;">Error: {esc(err)}</li>')
    parts.append("<li>Strava's Routes API is read-only and cannot auto-star routes.</li></ul>")
    parts.append("</body></html>\n")
    return "\n".join(parts)


def build_mime_message(
    subject: str,
    sender: str,
    recipient: str,
    text_body: str,
    html_body: str,
) -> MIMEMultipart:
    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = sender
    msg["To"] = recipient
    msg.attach(MIMEText(text_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))
    return msg


def send_email_smtp(msg: MIMEMultipart, smtp_factory=None) -> None:
    """Send MIME email via SMTP configured exclusively through env vars."""
    host = os.getenv("SCOUT_SMTP_HOST", "").strip()
    port_raw = os.getenv("SCOUT_SMTP_PORT", "587").strip()
    user = os.getenv("SCOUT_SMTP_USER", "")
    password = os.getenv("SCOUT_SMTP_PASS", "")
    sender = os.getenv("SCOUT_EMAIL_FROM", "").strip()
    recipient = os.getenv("SCOUT_EMAIL_TO", "").strip()

    if not host or not sender or not recipient:
        raise ValueError("Set SCOUT_SMTP_HOST, SCOUT_EMAIL_FROM, and SCOUT_EMAIL_TO to send email.")
    try:
        port = int(port_raw)
    except ValueError:
        raise ValueError(f"Invalid SCOUT_SMTP_PORT: {port_raw!r}") from None

    msg.replace_header("From", sender) if "From" in msg else msg.__setitem__("From", sender)
    msg.replace_header("To", recipient) if "To" in msg else msg.__setitem__("To", recipient)

    try:
        if port == 465:
            cls = smtp_factory or smtplib.SMTP_SSL
            with cls(host, port, context=ssl.create_default_context(), timeout=20) as server:
                if user and password:
                    server.login(user, password)
                server.send_message(msg)
        else:
            cls = smtp_factory or smtplib.SMTP
            with cls(host, port, timeout=20) as server:
                server.ehlo()
                try:
                    server.starttls(context=ssl.create_default_context())
                    server.ehlo()
                except smtplib.SMTPNotSupportedError:
                    pass
                if user and password:
                    server.login(user, password)
                server.send_message(msg)
    except Exception as exc:
        raise RuntimeError(redact_secret(f"SMTP send failed: {exc}", password)) from None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--segments", required=True, help="Path to local segments JSON or CSV file")
    parser.add_argument("--events", help="Optional path to tp-events.json or TrainingPeaks .ics file")
    parser.add_argument("--event-window-days", type=int, default=14, help="Upcoming event lookahead window")
    parser.add_argument("--top", type=int, default=3, help="Number of segments of the day to pick")
    parser.add_argument("--lat", type=float, default=DEFAULT_LAT, help="Latitude for Open-Meteo wind lookup")
    parser.add_argument("--lon", type=float, default=DEFAULT_LON, help="Longitude for Open-Meteo wind lookup")
    parser.add_argument("--weather", action=argparse.BooleanOptionalAction, default=False,
                        help="Opt in to sending the selected coordinates to Open-Meteo")
    parser.add_argument("--date", help="Override digest date (YYYY-MM-DD)")
    parser.add_argument("--star", action="store_true", help="Star picked segments on Strava (requires STRAVA_ACCESS_TOKEN with profile:write)")
    parser.add_argument("--unstar-previous", action="store_true", help="Unstar ONLY segments previously starred by this script")
    parser.add_argument("--state-file", default=DEFAULT_STATE_FILE, help="Local JSON file tracking script-starred segment IDs")
    parser.add_argument("--out-txt", help="Write plaintext digest preview to this file")
    parser.add_argument("--out-html", help="Write HTML digest preview to this file")
    parser.add_argument("--send-email", action="store_true", help="Send digest via SMTP using SCOUT_* env vars")
    args = parser.parse_args(argv)

    today = date.fromisoformat(args.date) if args.date else date.today()
    segments = load_segments(args.segments)
    events = load_events(args.events) if args.events else []
    today_events, upcoming_events = select_event_highlights(events, today, window_days=args.event_window_days)

    weather = None if not args.weather else fetch_open_meteo_weather(args.lat, args.lon)
    picks = pick_top_segments(segments, weather=weather, top=args.top)

    token = os.getenv("STRAVA_ACCESS_TOKEN")
    api_base = DEFAULT_API_BASE
    star_report = sync_starred_segments(
        picks,
        state_path=args.state_file,
        star=args.star,
        unstar_previous=args.unstar_previous,
        token=token,
        api_base=api_base,
    )

    text_body = render_digest_text(today, picks, weather, today_events, upcoming_events, star_report)
    html_body = render_digest_html(today, picks, weather, today_events, upcoming_events, star_report)

    if args.out_txt:
        Path(args.out_txt).write_text(text_body, encoding="utf-8")
    if args.out_html:
        Path(args.out_html).write_text(html_body, encoding="utf-8")

    if args.send_email:
        sender = os.getenv("SCOUT_EMAIL_FROM", "").strip()
        recipient = os.getenv("SCOUT_EMAIL_TO", "").strip()
        subject = f"Gravel Scout Digest — {today.isoformat()}"
        msg = build_mime_message(subject, sender, recipient, text_body, html_body)
        send_email_smtp(msg)
    elif not args.out_txt and not args.out_html:
        sys.stdout.write(text_body)

    return 1 if star_report["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
