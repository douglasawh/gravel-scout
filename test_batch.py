"""Offline tests with synthetic segment responses and workout metadata."""
import contextlib
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
import zipfile

import batch
import power


def detail(number):
    return dict(id=number, name="Test", distance=1200, average_grade=0,
                start_latlng=[45, -93], xoms={"kom": "32s", "qom": "1:01"})


class BatchTests(unittest.TestCase):
    def test_inputs(self):
        self.assertEqual(batch.segment_ids('["12","12",34]'), ["12", "34"])
        self.assertEqual(batch.segment_ids('[{"id":"35"},{"id":null}]'), ["35"])
        self.assertEqual(batch.segment_ids("12\nhttps://www.strava.com/segments/12?x=1\n34"),
                         ["12", "34"])
        for bad in ("", "0", "https://example.com/segments/12", "12\nbad", "[{}]"):
            with self.assertRaises(ValueError):
                batch.segment_ids(bad)

    @patch("batch.fetch_json")
    def test_resume(self, fetch):
        ids = ["12", "13", "14", "15"]
        fetch.side_effect = [detail(12), HTTPError("", 429, "", {}, None),
                             HTTPError("", 404, "", {}, None),
                             dict(detail(14), private=True), detail(15)]
        with TemporaryDirectory() as temp, contextlib.redirect_stderr(io.StringIO()):
            folder = Path(temp)
            token = lambda: "dummy-token"
            with self.assertRaises(HTTPError):
                batch.run(ids, folder, 25, token)
            output = folder / "segments.json"
            self.assertEqual(json.loads(output.read_text())[0]["kom"], 32)
            batch.run(ids, folder, 2, token)
            self.assertEqual(fetch.call_count, 4)
            batch.run(ids, folder, 25, token)
            batch.run(ids, folder, 25, lambda: self.fail("unexpected authorization"))
            self.assertEqual([call.args[0].full_url.split("/")[-1] for call in fetch.call_args_list],
                             ["12", "13", "13", "14", "15"])
            self.assertEqual([s["id"] for s in json.loads(output.read_text())], ["12", "15"])
            self.assertEqual(json.loads(output.read_text())[1]["qom"], 61)
            for path in folder.iterdir():
                self.assertNotIn("dummy-token", path.read_text())
            with self.assertRaises(ValueError):
                batch.run(["16"], folder, 1, token)

    def test_response_id(self):
        with patch("batch.fetch_json", return_value=detail(20)), self.assertRaises(ValueError):
            batch.lookup("21", "dummy-token")

    def test_inventory(self):
        with TemporaryDirectory() as temp:
            path = Path(temp) / "workouts.zip"
            with zipfile.ZipFile(path, "w") as archive:
                for name in ["rides/", "rides/A.FIT.gz", "b.fit", "c.tcx", "d.csv", "x.bin"]:
                    archive.writestr(name, b"")
            self.assertEqual(power.inventory(path),
                             {"fit.gz": 1, "fit": 1, "tcx": 1, "csv": 1, "other": 1})

    def test_coverage(self):
        log = io.StringIO()
        samples = [(i, 200) for i in range(120)] + [(32*86400, None), (65*86400, 210)]
        with patch("power.inputs", return_value=[b"test"]), patch("power.decode", return_value=samples), \
                contextlib.redirect_stderr(log):
            self.assertEqual(power.summarize(None, coverage=True)[120], 200)
        self.assertIn("2 UTC days", log.getvalue())
        self.assertIn("1970-01, 1970-03", log.getvalue())
        self.assertNotIn("1970-02", log.getvalue())
