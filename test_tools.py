import unittest
from discover import candidates
from power import peaks


class Tools(unittest.TestCase):
    def test_explore(self):
        payload = {"segments": [dict(name="Test", start_latlng=[45, -93],
                                     id=123, distance=1300, avg_grade=1)]}
        item, = candidates(payload)
        self.assertEqual(item["km"], 1.3)
        self.assertIsNone(item["kom"])
        self.assertEqual(item["surface"], "Unknown")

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
