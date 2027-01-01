import subprocess
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from threading import Thread
from unittest.mock import Mock, call, patch

from ride_server import RideHandler, serve


class RideServerTests(unittest.TestCase):
    def test_serve_assets_only(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), RideHandler) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                for path, expected in [("/", 302), ("/ride.html", 200), ("/sw.js", 200),
                                       ("/icons/icon-192.png", 200), ("/manifest.webmanifest", 200),
                                       ("/icons/", 404), ("/../discover.py", 404),
                                       ("/tp-events.json", 404), ("/private/test.gpx", 404),
                                       ("/index.html", 403)]:
                    conn = HTTPConnection("127.0.0.1", server.server_port, timeout=3)
                    headers = {"Host": "external.invalid"} if expected == 403 else {}
                    conn.request("GET", path, headers=headers)
                    response = conn.getresponse()
                    self.assertEqual(response.status, expected, path)
                    response.read()
                    conn.close()
            finally:
                server.shutdown()
                thread.join()

    @patch("ride_server.subprocess.run")
    def test_usb_removes_only_its_forward_on_interrupt(self, run):
        server = Mock(server_port=8741)
        server.serve_forever.side_effect = KeyboardInterrupt()
        with self.assertRaises(KeyboardInterrupt):
            serve(server, usb=True)
        adb = ["adb", "-d", "reverse"]
        self.assertEqual(run.call_args_list, [
            call([*adb, "--no-rebind", "tcp:8741", "tcp:8741"], check=True, timeout=15),
            call([*adb, "--remove", "tcp:8741"], check=True, timeout=15),
        ])
        run.reset_mock()
        run.side_effect = subprocess.CalledProcessError(1, "adb")
        with self.assertRaises(subprocess.CalledProcessError):
            serve(server, usb=True)
        run.assert_called_once()
