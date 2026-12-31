"""Headless local HTTP smoke test with no calls to mapping or forecast providers."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright, expect


class QuietServer(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check_map(page, origin):
    requests = []
    errors = []
    payload = {"elements": [
        {"type": "way", "id": 24, "tags": {"name": "Fixture", "highway": "track",
                                         "surface": "fine_gravel", "oneway": "yes"},
         "nodes": [1, 2], "geometry": [{"lat": 44.985, "lon": -93.276},
                                       {"lat": 44.987, "lon": -93.276}]},
        {"type": "way", "id": 25, "tags": {"name": "Access check", "highway": "track",
                                         "surface": "gravel", "access": "private"},
         "nodes": [3, 4], "geometry": [{"lat": 44.985, "lon": -93.275},
                                       {"lat": 44.987, "lon": -93.275}]}
    ]}

    def intercept(route):
        req = route.request
        if req.url.startswith(origin + "/"):
            route.continue_()
            return
        requests.append(req)
        url = urlsplit(req.url)
        headers = {"Access-Control-Allow-Origin": "*"}
        if url.hostname == "overpass-api.de":
            route.fulfill(json=payload, headers=headers)
        elif url.hostname == "api.open-meteo.com":
            route.fulfill(status=503, body="Unavailable", headers=headers)
        elif url.hostname == "tile.openstreetmap.org":
            route.fulfill(status=503, body="Unavailable")
        else:
            route.abort()

    page.route("**/*", intercept)
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.goto(origin)
    page.click("#atlas summary")
    page.click("#roads")
    expect(page.locator("#osmStatus")).to_contain_text("Zoom in")
    assert not requests, "Default view must not contact map or weather services"
    page.click("#layerTools summary")
    page.click("#goPoint")
    page.check("#gravelOnly")
    page.click("#roads")
    expect(page.locator("#osmStatus")).to_contain_text("Discovery layer only")
    req, = requests
    assert req.method == "POST"
    query = parse_qs(req.post_data)["data"][0]
    assert "fine_gravel" in query and "out body geom" in query
    assert "North Loop" not in query and "profile" not in query
    expect(page.locator("#prospectList")).to_contain_text("Fixture")
    expect(page.locator("#prospectList")).not_to_contain_text("Access check")
    page.click("text=Inspect road")
    expect(page.locator("#inspection")).to_contain_text("Draft in mapped direction")
    expect(page.locator("#inspection")).not_to_contain_text("Draft reversed")
    page.click("#bulkSurface")
    expect(page.locator("#bulkRows")).to_contain_text("Load roads")
    page.check("#tiles")
    expect(page.locator("#osmStatus")).to_contain_text("tiles failed")
    page.uncheck("#tiles")
    tile_requests = [r for r in requests if "tile.openstreetmap.org" in r.url]
    assert tile_requests and all(r.headers.get("referer", "").startswith(origin) for r in tile_requests)
    page.click("#conditions summary")
    page.click("#applyWind")
    page.click("#forecast")
    expect(page.locator("#weatherStatus")).to_contain_text("503")
    expect(page.locator("#windBadge")).to_contain_text("manual")
    assert not errors, errors


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietServer, directory="web")) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as api:
                browser = api.chromium.launch()
                check_map(browser.new_page(), f"http://127.0.0.1:{server.server_port}")
                browser.close()
        finally:
            server.shutdown()
    print("Map request and failure checks passed")
