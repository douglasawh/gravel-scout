import unittest
from discover import candidates
from power import dedupe_samples, elapsed_peaks, peaks, peaks_with_flags


class Tools(unittest.TestCase):
    def test_explore(self):
        payload = {"segments": [dict(name="Test", start_latlng=[45, -93],
                                     id=123, distance=1300, avg_grade=1)]}
        item, = candidates(payload)
        self.assertEqual(item["km"], 1.3)
        self.assertIsNone(item["kom"])
        self.assertEqual(item["surface"], "Unknown")

    def test_record_import(self):
        row = dict(name="Test", start_latlng=[45, -93], average_grade=1, id=42, distance=100,
                   athlete_segment_stats={"pr_elapsed_time": 124})
        for value, seconds in [(" 2:01 ", 121), ("50:03", 3003), ("1:03:32", 3812),
                               ("23s", 23), (100, 100), ("24:00:00", 86400)]:
            with self.subTest(value=value):
                item, = candidates(dict(row, xoms=dict(kom=value, overall="1:00", qom="1:10")))
                self.assertEqual(item["kom"], seconds)
                self.assertEqual(item["komSource"], "strava")
                self.assertEqual(item["qom"], 70)
                self.assertEqual(item["qomSource"], "strava")
                self.assertEqual(item["pr"], 124)
        for xoms in [None, [], "2:01", {"overall": "1:00", "qom": "1:10"}] + [
                {"kom": v} for v in (None, True, 1, 2.5, "", "-5", "2:1", "1:60",
                                     "1:61:00", "24:00:01", "0:00", "unknown")]:
            with self.subTest(xoms=xoms):
                item, = candidates([dict(row, xoms=xoms)])
                self.assertIsNone(item["kom"])
                self.assertNotIn("komSource", item)

        for times, expected in [({"qom": "42s"}, 42), ({"kom": "32s"}, None),
                                ({"overall": "32s", "qom": "1:99"}, None)]:
            item, = candidates(dict(row, xoms=times))
            self.assertEqual(item["qom"], expected)
            self.assertEqual("qomSource" in item, expected is not None)

    def test_power(self):
        self.assertEqual(peaks(enumerate([100, 200, 300, 400, 500, 600])), {1: 600, 5: 400})
        self.assertEqual(peaks(enumerate([100, 100, 0, 100, 100]))[5], 80)

    def test_pause(self):
        self.assertNotIn(5, peaks((t, 300) for t in [1, 2, 3, 5, 6, 7]))
        self.assertNotIn(5, peaks(enumerate([100, 200, None, 400, 500, 600])))

    def test_single_and_starred(self):
        from argparse import Namespace
        from discover import endpoint, ROOT
        row = dict(name="Test", start_latlng=[45, -93], average_grade=1, id=42, distance=100,
                   map={"polyline":"abc"}, athlete_segment_stats={"pr_elapsed_time":20})
        items = list(candidates([row, dict(row, private=True), dict(row, hazardous=True), dict(row, activity_type="Run")]))
        self.assertEqual(items, list(candidates(row)))
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["pr"], 20)
        self.assertEqual(items[0]["points"], "abc")
        self.assertEqual(endpoint(Namespace(segment="https://www.strava.com/segments/42")), ROOT+"/42")
        with self.assertRaises(ValueError):
            endpoint(Namespace(segment="https://example.com/42"))
        self.assertIn("page=2",endpoint(Namespace(segment=None,starred=True,page=2)))

    def test_binary_fit(self):
        import importlib.util
        if not importlib.util.find_spec("fitdecode"):
            self.skipTest("install fitdecode for binary FIT test")
        import struct
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from power import records
        # Little-endian global record message (20) with timestamp and watts.
        definition=bytes([64,0,0,20,0,2,253,4,134,7,2,132])
        payload=definition+b"".join(struct.pack("<BIH",0,1000000000+i,200+i) for i in range(5))
        body=struct.pack("<BBHI4s",12,16,100,len(payload),b".FIT")+payload
        crc=0
        for value in body:
            crc ^= value
            for _ in range(8):
                crc=(crc>>1)^(0xA001 if crc&1 else 0)
        with TemporaryDirectory() as directory:
            path=Path(directory)/"synthetic.fit"
            path.write_bytes(body+struct.pack("<H",crc))
            self.assertEqual(peaks(records(path)),{1:204,5:202})
            import gzip
            import zipfile
            from power import summarize
            bundle=path.with_suffix(".zip")
            with zipfile.ZipFile(bundle,"w") as archive:
                archive.writestr("rides/data.fit.gz",gzip.compress(path.read_bytes()))
                archive.writestr("ignore.csv","not a workout")
            self.assertEqual(summarize(bundle),{1:204,5:202})
            self.assertEqual(summarize(bundle,until=1),{})

    def test_archive_reader(self):
        from power import inputs
        import zipfile
        from pathlib import Path
        from tempfile import TemporaryDirectory
        with TemporaryDirectory() as directory:
            path=Path(directory)/"export.zip"
            with zipfile.ZipFile(path,"w") as archive:
                archive.writestr("rides/sample.fit",b"sample")
                archive.writestr("other.json","ignored")
            self.assertEqual(list(inputs(path)),[b"sample"])
            self.assertFalse((path.parent/"rides").exists())

    def test_callback(self):
        from strava_auth import callback
        self.assertEqual(callback("/callback?code=temporary&state=abc", "abc"), "temporary")
        self.assertIsNone(callback("/callback?code=temporary&state=wrong", "abc"))
        self.assertIsNone(callback("/callback?state=abc&state=abc&code=a", "abc"))
        self.assertIsNone(callback("/other?code=temporary&state=abc", "abc"))
        self.assertFalse(callback("/callback?error=access_denied&state=abc", "abc"))

    def test_local_authorization(self):
        import contextlib
        import io
        from unittest.mock import patch
        from urllib.parse import parse_qs, urlsplit
        from urllib.request import urlopen
        from threading import Thread
        from strava_auth import authorize

        def browser(url):
            params = parse_qs(urlsplit(url).query)
            self.assertEqual(params["scope"], ["read"])
            target = params["redirect_uri"][0]+"?code=temporary&state="+params["state"][0]

            def visit():
                with urlopen(target, timeout=5) as response:
                    response.read()
            Thread(target=visit, daemon=True).start()

        def exchange(req):
            self.assertEqual(req.full_url,"https://www.strava.com/oauth/token")
            self.assertEqual(parse_qs(req.data.decode())["code"],["temporary"])
            return {"access_token":"sample"}

        output = io.StringIO()
        with contextlib.redirect_stderr(output), patch.dict("os.environ",STRAVA_CLIENT_ID="123"), \
                patch("sys.stdin.isatty",return_value=True), patch.object(output,"isatty",return_value=True), \
                patch("strava_auth.getpass.getpass",return_value="fake-secret"), \
                patch("strava_auth.webbrowser.open",side_effect=browser), \
                patch("strava_auth.fetch_json",side_effect=exchange):
            self.assertEqual(authorize(),"sample")
        self.assertNotIn("fake-secret",output.getvalue())
        self.assertNotIn("temporary",output.getvalue())

    def test_history(self):
        from history import history
        path=[[45+i*.0001,-93] for i in range(101)]
        row=dict(name="North",km=1.112,lat=45,lon=-93,path=path)
        ride=[(i,p,250) for i,p in enumerate(path)]
        matched=history([row],[ride,ride])["localEfforts"][0]
        self.assertEqual(matched["seconds"],100)
        self.assertEqual(matched["count"],2)
        self.assertEqual(matched["watts"],250)
        reverse=[(i,p,250) for i,p in enumerate(reversed(path))]
        self.assertFalse(history([row],[reverse])["localEfforts"])
        gap=ride[:40]+ride[65:]
        self.assertFalse(history([row],[gap])["localEfforts"])
        detour=[(i,[p[0],p[1]+(.002 if 45<i<55 else 0)],250) for i,p in enumerate(path)]
        self.assertFalse(history([row],[detour])["localEfforts"])
        smart=[(2*i,p,250) for i,p in enumerate(path)]
        self.assertNotIn("watts",history([row],[smart])["localEfforts"][0])

    def test_osm_box(self):
        from osm_extract import bounds, intersects
        box=bounds(45,-93,1)
        self.assertTrue(intersects((45,-94),(45,-92),box))
        self.assertTrue(intersects((45,-93),(45,-93),box))
        self.assertFalse(intersects((44,-94),(44,-92),box))
        self.assertFalse(intersects((45,-92),(46,-93),box))
        with self.assertRaises(ValueError):
            bounds(95,0,10)

    def test_osm_file(self):
        import importlib.util
        if not importlib.util.find_spec("osmium"):
            self.skipTest("install osmium for local extract test")
        import json
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from osm_extract import build,bounds
        fixture="""<osm version="0.6">
          <node id="1" lat="45" lon="-93.01"/>
          <node id="2" lat="45" lon="-92.99"><tag k="highway" v="traffic_signals"/></node>
          <node id="3" lat="45.002" lon="-92.99"/>
          <node id="4" lat="45.004" lon="-92.99"><tag k="highway" v="stop"/></node>
          <node id="5" lat="45.005" lon="-92.99"><tag k="railway" v="level_crossing"/></node>
          <node id="6" lat="46" lon="-92.99"><tag k="highway" v="stop"/></node>
          <way id="10"><nd ref="1"/><nd ref="2"/>
          <tag k="highway" v="track"/><tag k="surface" v="gravel"/>
          <tag k="access:conditional" v="private @ (winter)"/></way>
          <way id="11"><nd ref="2"/><nd ref="3"/>
          <tag k="highway" v="unclassified"/><tag k="surface" v="asphalt"/></way>
        </osm>"""
        with TemporaryDirectory() as directory:
            path=Path(directory)/"roads.osm"
            path.write_text(fixture)
            box=bounds(45,-93,2)
            full=json.loads(build(path,box,False))
            self.assertTrue(full["scout"]["controls"])
            self.assertEqual([n["id"] for n in full["elements"] if n["type"]=="node"], [2,4,5])
            roads=[w for w in full["elements"] if w["type"]=="way"]
            self.assertEqual(len(roads),2)
            self.assertEqual(roads[1]["nodes"],[2,3])
            filtered=json.loads(build(path,box,True))
            self.assertEqual(len(filtered["elements"]),1)
            self.assertIn("access:conditional",filtered["elements"][0]["tags"])
            self.assertTrue(filtered["scout"]["gravelOnly"])


    def test_duplicate_timestamps_dedupe(self):
        raw = [(1, 200), (2, 250), (2, 300), (3, 350), (4, 400), (5, 450)]
        self.assertEqual(dedupe_samples(raw), [(1, 200), (2, 300), (3, 350), (4, 400), (5, 450)])
        # Keeps valid reading over a trailing invalid duplicate
        self.assertEqual(dedupe_samples([(1, 250), (1, None)]), [(1, 250)])
        self.assertEqual(peaks(raw)[5], 340)

    def test_elapsed_peaks_and_interrupted_flag(self):
        # 5-second span with a 1-second gap at t=3 (counts as 0 W in elapsed average)
        gapped = [(1, 300), (2, 300), (4, 300), (5, 300)]
        self.assertNotIn(5, peaks(gapped))
        self.assertEqual(elapsed_peaks(gapped, durations=(1, 5))[5], 240)
        flagged = peaks_with_flags(gapped, durations=(1, 5))
        self.assertEqual(flagged[1], {"watts": 300, "interrupted": False})
        self.assertEqual(flagged[5], {"watts": 240, "interrupted": True})

    def test_curve_export_preserves_gaps_across_files(self):
        from unittest.mock import patch
        from power import curve_export
        paused = [(0, 300), (1, 300), (3, 300), (4, 300)]
        steady = list(enumerate([190] * 5))
        with patch("power.decode", side_effect=lambda raw, *_: raw):
            for rides in ([paused], [steady, paused], [paused, steady]):
                with patch("power.inputs", return_value=rides):
                    curve = curve_export(None)
                self.assertEqual(curve["wattsBySecond"][5], 240 if len(rides) == 1 else 190)
                self.assertEqual(curve["interruptedSeconds"], [5] if len(rides) == 1 else [])

    def test_gap_budget_across_files(self):
        from unittest.mock import patch
        from power import curve_export, window_peaks
        steady = list(enumerate([180] * 300))
        brief = [(i, 210) for i in range(300) if i not in (70, 190)]
        pause = [(i, 300) for i in range(300) if i >= 50 or i < 40]
        for rides in ([steady, brief, pause], [pause, brief, steady]):
            with patch("power.inputs", return_value=rides), patch("power.decode", side_effect=lambda raw, *_: raw):
                strict = curve_export(None)
                self.assertEqual(strict["wattsBySecond"][300], 180)
                self.assertNotIn(300, strict["interruptedSeconds"])
                for limit in (2, 30):  # 1% cap blocks the longer gap
                    curve = curve_export(None, max_missing=limit)
                    self.assertEqual(curve["wattsBySecond"][300], 209)
                    self.assertEqual(curve["missingBySecond"][300], 2)
                    self.assertIn(300, curve["interruptedSeconds"])
        self.assertEqual(window_peaks(pause, (300,))[300]["missing"], 10)
        with self.assertRaises(ValueError):
            window_peaks(steady, max_missing=31)

    def test_gap_windows_against_exhaustive_search(self):
        import random
        from power import window_peaks
        rng = random.Random(617)
        for _ in range(15):
            readings = [rng.choice([0, 130, 230, 300]) for _ in range(350)]
            for i in rng.sample(range(1, 349), 6):
                readings[i] = None
            for limit in (0, 2, 15):
                windows = [readings[i:i+200] for i in range(151)]
                score = lambda x: (x.count(None) <= min(limit, 2), sum(v or 0 for v in x), -x.count(None))
                best = max(windows, key=score)
                result = window_peaks(enumerate(readings), (200,), limit)[200]
                self.assertEqual(result, {"watts": round(score(best)[1]/200), "missing": best.count(None)})

    def test_endurance_windows(self):
        result = peaks((t, 175) for t in range(28800))
        for hours in (2, 3, 4, 5, 6, 8):
            self.assertEqual(result[hours * 3600], 175)
        self.assertNotIn(28800, peaks((t, 175) for t in range(28800) if t != 100))


    def test_v5_api_base_and_id_str(self):
        import discover, batch, os
        self.assertEqual(discover.segments_root("https://v3.api.strava.com/"), "https://v3.api.strava.com/segments")
        self.assertEqual(discover.NEXT_API_BASE, "https://v3.api.strava.com")
        big_id = "9223372036854775807"
        rows = list(discover.candidates({
            "id": 123, "id_str": big_id, "name": "64-bit Seg",
            "start_latlng": [44.9, -93.2], "avg_grade": 0.0, "distance": 1000.0
        }))
        self.assertEqual(rows[0]["id"], big_id)
        self.assertEqual(batch.segment_ids(f'[{{"id": 123, "id_str": "{big_id}"}}]'), [big_id])
        self.assertEqual(batch.segment_ids(f"https://www.strava.com/segments/{big_id}"), [big_id])
