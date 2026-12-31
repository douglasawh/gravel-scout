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
