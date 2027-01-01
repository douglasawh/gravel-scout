"""Serve Gravel Scout on loopback, optionally forwarding one port over Android USB."""
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent / "web"
PORT = 8741


class RideHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".webmanifest": "application/manifest+json",
        ".js": "text/javascript",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *args):
        pass  # Never log URL parameters.

    def send_head(self):
        port = self.server.server_port
        if self.headers.get("Host") not in {f"localhost:{port}", f"127.0.0.1:{port}"}:
            return self.send_error(403)
        if urlsplit(self.path).path == "/":
            self.send_response(302)
            self.send_header("Location", "/ride.html")
            self.end_headers()
            return None
        target = Path(self.translate_path(self.path)).resolve()
        if target == ROOT / "pace" / "pace.js":
            return super().send_head()
        if (target.parent not in {ROOT, ROOT / "icons"} or not target.is_file()
                or target.suffix not in {".html", ".js", ".css", ".png", ".svg", ".webmanifest"}):
            return self.send_error(404)
        return super().send_head()


def serve(server, usb=False):
    port = server.server_port
    endpoint = f"tcp:{port}"
    adb = ["adb", "-d", "reverse"]
    if usb:
        # Never replace a forwarding rule owned by another app.
        subprocess.run([*adb, "--no-rebind", endpoint, endpoint], check=True, timeout=15)
    try:
        print(f"Open http://localhost:{port}/ride.html in Chrome. Press Ctrl+C to stop.", flush=True)
        server.serve_forever()
    finally:
        if usb:
            subprocess.run([*adb, "--remove", endpoint], check=True, timeout=15)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--usb", action="store_true", help="Forward to one authorized USB device via adb")
    args = parser.parse_args()
    try:
        with ThreadingHTTPServer(("127.0.0.1", PORT), RideHandler) as server:
            serve(server, args.usb)
    except KeyboardInterrupt:
        pass
    except FileNotFoundError:
        parser.error("Install Android platform-tools or run without --usb and use Chrome port forwarding.")
    except (subprocess.SubprocessError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
