"""One-shot Strava authorization for the desktop CLI. No tokens persisted."""
import getpass
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
import secrets
import sys
import time
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import webbrowser


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_json(request):
    with build_opener(NoRedirect).open(request, timeout=20) as response:
        return json.load(response)


def callback(path, expected):
    url = urlsplit(path)
    if url.path != "/callback" or url.scheme or url.netloc:
        return None
    try:
        values = parse_qs(url.query, max_num_fields=10)
    except ValueError:
        return None
    states = values.get("state", [])
    if len(states) != 1 or not secrets.compare_digest(states[0].encode(), expected.encode()):
        return None
    if "error" in values:
        return False
    codes = values.get("code", [])
    if len(codes) != 1 or not codes[0]:
        return False
    return codes[0]


class ReturnHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # Standard request logs would contain the authorization code.
        pass

    def do_GET(self):
        port = self.server.server_port
        valid_host = self.headers.get("Host") == f"127.0.0.1:{port}"
        code = callback(self.path, self.server.state) if valid_host else None
        if code is not None:
            self.server.result = code
        self.send_response(200 if code else 400)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(b"Return to the Gravel Scout terminal. You may close this tab." if code
                         else b"Authorization not accepted.")


class LoopbackServer(HTTPServer):
    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(3)
        return sock, address


def authorize():
    client = os.getenv("STRAVA_CLIENT_ID", "")
    if not client.isascii() or not client.isdigit():
        raise ValueError("Set STRAVA_CLIENT_ID to the numeric ID of your own Strava application.")
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise ValueError("Run --authorize in an interactive local terminal.")
    secret = getpass.getpass("Strava application client secret (hidden): ")
    if not secret:
        raise ValueError("A client secret is required.")
    with LoopbackServer(("127.0.0.1", 0), ReturnHandler) as server:
        server.state = secrets.token_urlsafe(32)
        server.result = None
        query = urlencode(dict(client_id=client,
                               redirect_uri=f"http://127.0.0.1:{server.server_port}/callback",
                               response_type="code", scope="read", approval_prompt="auto",
                               state=server.state))
        url = "https://www.strava.com/oauth/authorize?" + query
        print("Authorize read access in your local browser. If it did not open, use this URL:",
              url, sep="\n", file=sys.stderr)
        webbrowser.open(url)
        deadline = time.monotonic() + 180
        server.timeout = 1
        while server.result is None and time.monotonic() < deadline:
            server.handle_request()
        if not server.result:
            raise ValueError("Authorization declined or timed out.")
        body = urlencode(dict(client_id=client, client_secret=secret, code=server.result,
                              grant_type="authorization_code")).encode()
    payload = fetch_json(Request("https://www.strava.com/oauth/token", data=body))
    if not payload.get("access_token"):
        raise ValueError("Strava did not return an access token.")
    return payload["access_token"]
