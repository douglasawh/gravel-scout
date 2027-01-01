"""Offline unit tests for daily_digest.py."""
from __future__ import annotations

from datetime import date
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs

import daily_digest as dd


SAMPLE_SEGMENTS = [
    {
        "id": "101",
        "name": "River Road Eastbound",
        "lat": 44.95,
        "lon": -93.20,
        "km": 3.2,
        "grade": 0.2,
        "bearing": 90.0,  # heading East
        "surface": "paved",
    },
    {
        "id": "102",
        "name": "River Road Westbound",
        "lat": 44.95,
        "lon": -93.20,
        "km": 3.2,
        "grade": 0.2,
        "bearing": 270.0,  # heading West
        "surface": "paved",
    },
    {
        "id": "103",
        "name": "Steep Bluff Climb",
        "lat": 44.96,
        "lon": -93.18,
        "km": 1.1,
        "grade": 8.5,
        "bearing": 90.0,
        "surface": "gravel",
    },
]


class DailyDigestTests(unittest.TestCase):
    def test_load_segments_json_and_csv(self):
        with TemporaryDirectory() as tmp:
            jpath = Path(tmp) / "segs.json"
            jpath.write_text(json.dumps({"segments": SAMPLE_SEGMENTS + [SAMPLE_SEGMENTS[0]]}), encoding="utf-8")
            loaded = dd.load_segments(jpath)
            self.assertEqual([s["id"] for s in loaded], ["101", "102", "103"])

            cpath = Path(tmp) / "segs.csv"
            cpath.write_text(
                "id,name,lat,lon,km,grade,bearing,surface\n"
                "201,Gravel Flat,44.9,-93.1,4.5,-0.3,180,gravel\n"
                "bad,Invalid,,,,,0,paved\n",
                encoding="utf-8",
            )
            csv_loaded = dd.load_segments(cpath)
            self.assertEqual(len(csv_loaded), 1)
            self.assertEqual(csv_loaded[0]["id"], "201")
            self.assertEqual(csv_loaded[0]["bearing"], 180.0)

    def test_decode_polyline_infers_bearing(self):
        # Simple eastbound line segment: (38.5, -120.2) -> (38.5, -120.1)
        seg = dd.normalize_segment(
            {
                "id": "301",
                "name": "Encoded East",
                "distance": 2500,
                "average_grade": 0.0,
                "start_latlng": [38.5, -120.2],
                "points": 'ohjqG~bzwP?owH',
            }
        )
        self.assertIsNotNone(seg)
        self.assertIsNotNone(seg["bearing"])
        self.assertAlmostEqual(seg["bearing"], 90.0, delta=2.0)

    def test_deterministic_scoring_without_wind(self):
        picks = dd.pick_top_segments(SAMPLE_SEGMENTS, weather=None, top=3)
        self.assertEqual([p["id"] for p in picks], ["101", "102", "103"])
        self.assertIn("flat-friendly", picks[0]["reason"])
        self.assertIn("steep", picks[2]["reason"])
        self.assertGreater(picks[0]["score"], picks[2]["score"])

    def test_deterministic_scoring_with_wind(self):
        # Wind blowing FROM West (270 deg) -> tailwind for Eastbound (90 deg)
        west_wind = {"wind_kmh": 20.0, "wind_from_deg": 270.0, "temp_c": 12.0}
        picks_w = dd.pick_top_segments(SAMPLE_SEGMENTS, weather=west_wind, top=3)
        self.assertEqual(picks_w[0]["id"], "101")
        self.assertIn("tailwind", picks_w[0]["reason"])
        self.assertIn("headwind", picks_w[2]["reason"] if picks_w[2]["id"] == "102" else picks_w[1]["reason"])

        # Flip wind FROM East (90 deg) -> tailwind for Westbound (270 deg)
        east_wind = {"wind_kmh": 20.0, "wind_from_deg": 90.0, "temp_c": 12.0}
        picks_e = dd.pick_top_segments(SAMPLE_SEGMENTS, weather=east_wind, top=3)
        self.assertEqual(picks_e[0]["id"], "102")
        self.assertIn("tailwind", picks_e[0]["reason"])

    def test_load_events_json_and_ics(self):
        with TemporaryDirectory() as tmp:
            jpath = Path(tmp) / "tp-events.json"
            jpath.write_text(
                json.dumps(
                    [
                        {
                            "title": "State TT",
                            "date": "2027-07-10",
                            "all_day": True,
                            "rwgps_urls": ["https://ridewithgps.com/routes/123456"],
                        },
                        {
                            "title": "Morning Tempo",
                            "date": "2027-07-01",
                            "description": "See https://ridewithgps.com/routes/654321",
                        },
                    ]
                ),
                encoding="utf-8",
            )
            events = dd.load_events(jpath)
            today_ev, upcoming_ev = dd.select_event_highlights(events, date(2027, 7, 1), window_days=14)
            self.assertEqual([e["title"] for e in today_ev], ["Morning Tempo"])
            self.assertEqual(today_ev[0]["rwgps_urls"], ["https://ridewithgps.com/routes/654321"])
            self.assertEqual([e["title"] for e in upcoming_ev], ["State TT"])
            self.assertEqual(upcoming_ev[0]["days_away"], 9)

            ipath = Path(tmp) / "tp.ics"
            ipath.write_text(
                "BEGIN:VCALENDAR\r\n"
                "BEGIN:VEVENT\r\n"
                "DTSTART;VALUE=DATE:20270701\r\n"
                "SUMMARY:Gravel\\, Long\r\n"
                "DESCRIPTION:Route https://ridewithgps.com/routes/\r\n"
                " 987654\r\n"
                "END:VEVENT\r\n"
                "BEGIN:VEVENT\r\n"
                "DTSTART:20270702T120000Z\r\n"
                "SUMMARY:Cancelled Ride\r\n"
                "STATUS:CANCELLED\r\n"
                "END:VEVENT\r\n"
                "END:VCALENDAR\r\n",
                encoding="utf-8",
            )
            ics_events = dd.load_events(ipath)
            self.assertEqual(len(ics_events), 1)
            self.assertEqual(ics_events[0]["title"], "Gravel, Long")
            self.assertEqual(ics_events[0]["rwgps_urls"], ["https://ridewithgps.com/routes/987654"])

    def test_open_meteo_graceful_fallback(self):
        def boom(_req, timeout=10):
            raise URLError("offline")

        self.assertIsNone(dd.fetch_open_meteo_weather(44.98, -93.26, opener=boom))

    def test_dry_run_default_never_calls_api_or_writes_state(self):
        with TemporaryDirectory() as tmp:
            state = Path(tmp) / ".scout_starred_state.json"
            calls = []

            def fake_fetcher(req):
                calls.append(req)
                return {"starred": True}

            report = dd.sync_starred_segments(
                SAMPLE_SEGMENTS[:2],
                state_path=state,
                star=False,
                unstar_previous=False,
                token=None,
                fetcher=fake_fetcher,
            )
            self.assertEqual(report["mode"], "dry-run")
            self.assertEqual(calls, [])
            self.assertFalse(state.exists())

    def test_state_file_safety_and_mocked_put_calls(self):
        with TemporaryDirectory() as tmp:
            state = Path(tmp) / ".scout_starred_state.json"
            # Pretend script previously starred 999 (and the rider manually starred 888, NOT in state)
            dd.save_starred_state(state, {"999", "101"})
            recorded = []

            def fake_fetcher(req):
                if req.get_method() == "GET":
                    return {"starred": False}
                body = parse_qs(req.data.decode("utf-8"))
                recorded.append((req.get_method(), req.full_url, body["starred"][0], req.get_header("Authorization")))
                return {"starred": body["starred"][0] == "true"}

            picks = SAMPLE_SEGMENTS[:2]  # 101, 102
            report = dd.sync_starred_segments(
                picks,
                state_path=state,
                star=True,
                unstar_previous=True,
                token="super-secret-strava-tok",
                api_base="https://www.strava.com/api/v3",
                fetcher=fake_fetcher,
            )
            self.assertEqual(report["mode"], "live")
            self.assertEqual(report["unstarred"], ["999"])
            self.assertEqual(report["starred"], ["102"])
            self.assertEqual(report["already_starred"], ["101"])
            self.assertEqual(report["errors"], [])

            # Verify PUT calls and exact payloads
            self.assertEqual(
                recorded,
                [
                    ("PUT", "https://www.strava.com/api/v3/segments/999/starred", "false", "Bearer super-secret-strava-tok"),
                    ("PUT", "https://www.strava.com/api/v3/segments/102/starred", "true", "Bearer super-secret-strava-tok"),
                ],
            )
            # 888 was never touched; state only contains 101 and 102
            self.assertEqual(dd.load_starred_state(state), {"101", "102"})

    def test_manual_and_unknown_stars_are_never_claimed(self):
        with TemporaryDirectory() as tmp:
            state = Path(tmp) / "stars.json"
            fetch = MagicMock(side_effect=[{"starred": True}, {}])
            report = dd.sync_starred_segments(SAMPLE_SEGMENTS[:2], state, star=True,
                                              token="example", fetcher=fetch)
            self.assertEqual(report["manual"], ["101"])
            self.assertTrue(report["errors"])
            self.assertEqual(dd.load_starred_state(state), set())
            self.assertEqual([c.args[0].get_method() for c in fetch.call_args_list], ["GET", "GET"])
            dd.save_starred_state(state, {"101"})
            with self.assertRaises(ValueError):
                dd.sync_starred_segments([], state, unstar_previous=True, token="example", fetcher=fetch)
            self.assertEqual(dd.load_starred_state(state), {"101"})

    def test_error_redaction_never_leaks_tokens(self):
        secret = "tok_live_ABCDEF1234567890"

        def failing_fetcher(_req):
            raise RuntimeError(f"upstream rejected Bearer {secret} ({secret})")

        with self.assertRaises(RuntimeError) as ctx:
            dd.set_segment_starred("101", True, token=secret, fetcher=failing_fetcher)
        self.assertNotIn(secret, str(ctx.exception))
        self.assertIn("[REDACTED]", str(ctx.exception))

        # HTTP error path also never leaks token
        def http_fail(_req):
            raise HTTPError("https://www.strava.com/api/v3/segments/101/starred", 401, f"bad {secret}", {}, io.BytesIO(b""))

        with self.assertRaises(RuntimeError) as ctx2:
            dd.set_segment_starred("101", True, token=secret, fetcher=http_fail)
        self.assertNotIn(secret, str(ctx2.exception))
        self.assertIn("401", str(ctx2.exception))

    def test_mime_email_rendering_and_smtp_redaction(self):
        picks = dd.pick_top_segments(
            SAMPLE_SEGMENTS,
            weather={"wind_kmh": 18.0, "wind_from_deg": 270.0, "temp_c": 14.5},
            top=2,
        )
        today_ev = [{"title": "Morning Tempo", "date": "2027-07-01", "rwgps_urls": ["https://ridewithgps.com/routes/42"]}]
        star_report = {"mode": "dry-run", "starred": [], "unstarred": [], "already_starred": [], "errors": []}

        txt = dd.render_digest_text(date(2027, 7, 1), picks, {"wind_kmh": 18.0, "wind_from_deg": 270.0, "temp_c": 14.5}, today_ev, [], star_report)
        html_out = dd.render_digest_html(date(2027, 7, 1), picks, {"wind_kmh": 18.0, "wind_from_deg": 270.0, "temp_c": 14.5}, today_ev, [], star_report)

        self.assertIn("Morning Tempo", txt)
        self.assertIn("https://www.strava.com/segments/101", txt)
        self.assertIn("Routes API is read-only", txt)
        self.assertIn("tailwind", html_out)
        self.assertIn("https://ridewithgps.com/routes/42", html_out)

        msg = dd.build_mime_message("Subject", "a@example.com", "b@example.com", txt, html_out)
        self.assertTrue(msg.is_multipart())
        parts = msg.get_payload()
        self.assertEqual([p.get_content_type() for p in parts], ["text/plain", "text/html"])

        # SMTP password redaction
        smtp_secret = "smtp_pw_ZYXWVU987654"
        fake_cls = MagicMock()
        fake_cls.return_value.__enter__.return_value.login.side_effect = RuntimeError(f"auth failed: {smtp_secret}")
        env = {
            "SCOUT_SMTP_HOST": "smtp.example.com",
            "SCOUT_SMTP_PORT": "587",
            "SCOUT_SMTP_USER": "user",
            "SCOUT_SMTP_PASS": smtp_secret,
            "SCOUT_EMAIL_FROM": "a@example.com",
            "SCOUT_EMAIL_TO": "b@example.com",
        }
        with patch.dict("os.environ", env, clear=False):
            with self.assertRaises(RuntimeError) as ctx:
                dd.send_email_smtp(msg, smtp_factory=fake_cls)
        self.assertNotIn(smtp_secret, str(ctx.exception))
        self.assertIn("[REDACTED]", str(ctx.exception))

    @patch("daily_digest.fetch_open_meteo_weather")
    def test_cli_preview_output(self, weather):
        with TemporaryDirectory() as tmp:
            segs = Path(tmp) / "segments.json"
            segs.write_text(json.dumps(SAMPLE_SEGMENTS), encoding="utf-8")
            out_txt = Path(tmp) / "digest.txt"
            out_html = Path(tmp) / "digest.html"
            rc = dd.main(
                [
                    "--segments", str(segs),
                    "--date", "2027-07-01",
                    "--top", "2",
                    "--out-txt", str(out_txt),
                    "--out-html", str(out_html),
                ]
            )
            weather.assert_not_called()
            self.assertEqual(rc, 0)
            self.assertIn("River Road Eastbound", out_txt.read_text(encoding="utf-8"))
            self.assertIn("Dry run only", out_html.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
