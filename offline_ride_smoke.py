"""Cold offline launch smoke test for Gravel Scout PWA Ride Mode.

Serves only web/ on loopback 127.0.0.1:8080, verifies Service Worker
allowlist caching, prepares synthetic GPX + pacing JSON rides, closes tabs,
blocks network access, reopens cold offline, verifies 60 km and 80 km
acceptance math plus edge cases, crash recovery opt-in, and Forget ride.
"""
import hashlib
import json
import os
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer
from ride_server import RideHandler
from playwright.sync_api import sync_playwright

PORT = int(os.getenv("SCOUT_PORT", "8080"))


def gpx_for_km(total_km):
    # At equator, 1 deg lon = 111.1949266 km (R=6371000m haversine).
    lon = total_km / 111.19492664485872
    points = [{"lat": 0, "lon": 0}, {"lat": 0, "lon": round(lon, 7)}]
    xml = (
        '<gpx><trk><trkseg>'
        f'<trkpt lat="0" lon="0"/>'
        f'<trkpt lat="0" lon="{points[1]["lon"]}"/>'
        '</trkseg></trk></gpx>'
    ).encode("utf-8")
    digest = hashlib.sha256(json.dumps([[p["lat"], p["lon"]] for p in points], separators=(",", ":")).encode()).hexdigest()
    return xml, digest


def main():
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), RideHandler)
    except OSError:
        server = ThreadingHTTPServer(("127.0.0.1", 0), RideHandler)
    base_url = f"http://127.0.0.1:{server.server_address[1]}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with tempfile.TemporaryDirectory() as profile_dir:
            with sync_playwright() as api:
                context = api.chromium.launch_persistent_context(
                    user_data_dir=profile_dir,
                    executable_path=os.getenv("SCOUT_CHROMIUM"),
                    viewport={"width": 390, "height": 844},
                )
                try:
                    page = context.pages[0] if context.pages else context.new_page()
                    page.set_default_timeout(10000)

                    # 1. Load online and wait for Service Worker to activate and control page.
                    page.goto(f"{base_url}/ride.html", wait_until="networkidle")
                    page.wait_for_function("async () => { const r = await navigator.serviceWorker.ready; return !!r.active; }")
                    page.wait_for_selector('#offlineCheck[data-state="empty"]')
                    # Trigger a reload so the activated SW controls the document.
                    page.reload(wait_until="networkidle")
                    page.wait_for_function("() => !!navigator.serviceWorker.controller")

                    # Verify allowlist-only caching (no index.html, no query strings, no API/private files).
                    cache_keys = page.evaluate("""async () => {
                        const names = await caches.keys();
                        const keys = [];
                        for (const n of names) {
                            const c = await caches.open(n);
                            const reqs = await c.keys();
                            keys.push(...reqs.map(r => new URL(r.url).pathname + new URL(r.url).search));
                        }
                        return keys.sort();
                    }""")
                    assert "/ride.html" in cache_keys
                    assert "/sw.js" not in cache_keys
                    assert "/events.js" in cache_keys
                    assert "/route-match.js" in cache_keys
                    assert "/ride-metrics.js" in cache_keys
                    assert "/pace/pace.js" in cache_keys
                    assert "/offline-ride.js" in cache_keys
                    assert all("?" not in k for k in cache_keys)
                    assert all("api" not in k.lower() and "oauth" not in k.lower() and not k.endswith(".gpx") for k in cache_keys)

                    # Fetch a non-allowlisted URL with query string and confirm it is NOT added to Cache Storage.
                    page.evaluate("() => fetch('./index.html?token=secret').catch(() => {})")
                    time.sleep(0.2)
                    cache_keys_after = page.evaluate("""async () => {
                        const names = await caches.keys();
                        const keys = [];
                        for (const n of names) {
                            const c = await caches.open(n);
                            const reqs = await c.keys();
                            keys.push(...reqs.map(r => new URL(r.url).pathname + new URL(r.url).search));
                        }
                        return keys;
                    }""")
                    assert not any("token=" in k or "index.html" in k for k in cache_keys_after), cache_keys_after

                    # 2. Prepare synthetic 60 km ride + matching scout-pacing-1 JSON.
                    gpx60, track60 = gpx_for_km(60)
                    wrong_pacing = json.dumps({
                        "format": "scout-pacing-1",
                        "track": "0" * 64,
                        "speed": 20,
                        "goal": 180,
                        "splits": [],
                    }).encode("utf-8")
                    pacing60 = json.dumps({
                        "format": "scout-pacing-1",
                        "track": track60,
                        "speed": 20,
                        "goal": 180,
                        "splits": [
                            {"km": 20, "minutes": 15, "speed": 40},
                            {"km": 40, "minutes": 0, "speed": 20},
                        ],
                    }).encode("utf-8")

                    page.set_input_files("#prepGpx", {"name": "synth-60.gpx", "mimeType": "application/gpx+xml", "buffer": gpx60})
                    page.wait_for_function("document.querySelector('#prepStatus').textContent.includes('Loaded GPX')")
                    # Confirm mismatched track fingerprint is rejected.
                    page.set_input_files("#prepPacing", {"name": "bad.json", "mimeType": "application/json", "buffer": wrong_pacing})
                    page.wait_for_function("document.querySelector('#prepStatus').textContent.includes('Route mismatch')")
                    # Load valid matching pacing JSON and save explicitly.
                    page.set_input_files("#prepPacing", {"name": "good.json", "mimeType": "application/json", "buffer": pacing60})
                    page.wait_for_function("document.querySelector('#prepStatus').textContent.includes('Validated pacing JSON')")
                    page.click("#prepSaveBtn")
                    page.wait_for_function("document.querySelector('#storageStatusBanner').textContent.includes('Saved on device')")

                    page.wait_for_selector('#offlineCheck[data-state="ready"]')
                    # Simulate eviction of one essential file. Repair must work without a reload.
                    page.evaluate("""async () => {
                        for (const name of await caches.keys()) {
                            await (await caches.open(name)).delete("./ride-metrics.js");
                        }
                    }""")
                    page.click("#checkOffline")
                    page.wait_for_selector('#offlineCheck[data-state="blocked"]')
                    assert page.inner_text("#checkOffline") == "Repair"
                    page.click("#checkOffline")
                    page.wait_for_selector('#offlineCheck[data-state="ready"]')

                    # Enter in-memory progress (recovery unchecked by default).
                    assert not page.is_checked("#rmKeepRecovery")
                    page.fill("#rmKm", "20")
                    page.fill("#rmTime", "1:10")
                    assert page.inner_text("#outFinish") == "3:15:00"

                    page.fill("#rmTime", "")
                    assert page.inner_text("#outFinish") == "—"
                    page.fill("#rmTime", "1:10")

                    # Restart the browser with the same profile and no reachable server.
                    context.close()
                    server.shutdown()
                    server.server_close()
                    context = api.chromium.launch_persistent_context(
                        user_data_dir=profile_dir,
                        executable_path=os.getenv("SCOUT_CHROMIUM"),
                        viewport={"width": 390, "height": 844},
                        offline=True,
                    )
                    offline_page = context.new_page()
                    offline_page.set_default_timeout(10000)
                    offline_page.route("**/*", lambda route: route.abort() if not route.request.url.startswith(base_url) else route.continue_())
                    offline_page.goto(f"{base_url}/ride.html", wait_until="domcontentloaded")
                    offline_page.wait_for_function("document.querySelector('#storageStatusBanner').textContent.includes('Saved on device')")

                    offline_page.wait_for_selector('#offlineCheck[data-state="ready"]')
                    assert not offline_page.is_visible("#plannerLink")
                    # Verify default in-memory progress did NOT persist across cold restart.
                    assert not offline_page.is_visible("#rideHero")
                    assert offline_page.is_disabled("#viewPacing")
                    assert offline_page.input_value("#rmKm") == ""
                    assert offline_page.input_value("#rmTime") == ""
                    # Verify offline event warning is visible (never implies route is clear).
                    assert "unavailable offline" in offline_page.inner_text("#eventWarningBanner").lower()

                    # Verify 60 km acceptance test OFFLINE: arriving km 20 at 1:10 AND leaving at 1:25.
                    offline_page.fill("#rmKm", "20")
                    offline_page.fill("#rmTime", "1:10")
                    assert offline_page.inner_text("#outDelta") == "0:15:00 behind"
                    assert offline_page.inner_text("#outFinish") == "3:15:00"
                    assert offline_page.inner_text("#outRequired") == "25.3 km/h"
                    assert "40.00 km" in offline_page.inner_text("#outRemaining")
                    assert "40.0 km" in offline_page.inner_text("#outNextCp")

                    assert "25.26 km/h" in offline_page.inner_text("#outGoalStatus")
                    assert "3:45:00" in offline_page.inner_text("#outPaceFinish")
                    offline_page.fill("#rmTime", "1:17:30")
                    offline_page.fill("#rmSpent", "7.5")
                    assert offline_page.inner_text("#outFinish") == "3:15:00"
                    assert "3:45:00" in offline_page.inner_text("#outPaceFinish")
                    offline_page.fill("#rmTime", "1:25")
                    offline_page.check("#rmLeaving")
                    assert offline_page.inner_text("#outFinish") == "3:15:00"
                    assert offline_page.inner_text("#outRequired") == "25.3 km/h"
                    assert "0:00:00" in offline_page.inner_text("#outStopsLeft")

                    # Verify edge cases offline: hours >24, missed checkpoints, unplanned stop, route deviation.
                    offline_page.fill("#rmKm", "45")
                    offline_page.fill("#rmTime", "25:01:02")
                    offline_page.fill("#rmUnplanned", "10")
                    offline_page.check("#rmOffRoute")
                    assert offline_page.is_visible("#offRouteBanner")
                    assert offline_page.is_visible("#missedCpNote")
                    assert "CP2 (40.0 km)" in offline_page.inner_text("#missedCpNote")
                    assert offline_page.inner_text("#outFinish") == "25:42:17"

                    # Verify finished ride state offline.
                    offline_page.fill("#rmKm", "60")
                    offline_page.fill("#rmTime", "25:01:02")
                    assert offline_page.inner_text("#outNextCp") == "Finish"
                    assert offline_page.inner_text("#outFinish") == "25:01:02"

                    # Verify opt-in crash recovery survives reload offline and clears when unchecked.
                    offline_page.check("#rmKeepRecovery")
                    offline_page.fill("#rmKm", "20")
                    offline_page.fill("#rmTime", "1:10")
                    offline_page.wait_for_function("async () => (await offlineRideStore.loadRecoveryProgress())?.time === '1:10'")
                    offline_page.reload(wait_until="domcontentloaded")
                    offline_page.wait_for_function("document.querySelector('#rmKm').value === '20'")
                    assert offline_page.is_checked("#rmKeepRecovery")
                    assert offline_page.inner_text("#outFinish") == "3:15:00"
                    offline_page.uncheck("#rmKeepRecovery")
                    offline_page.wait_for_function("async () => !(await offlineRideStore.loadRecoveryProgress())")
                    offline_page.reload(wait_until="domcontentloaded")
                    offline_page.wait_for_function("document.querySelector('#storageStatusBanner').textContent.includes('Saved on device')")
                    assert offline_page.input_value("#rmKm") == ""
                    assert not offline_page.is_checked("#rmKeepRecovery")

                    # Verify 80 km synthetic acceptance test OFFLINE (prepare, cold restart, check).
                    gpx80, track80 = gpx_for_km(80)
                    pacing80 = json.dumps({
                        "format": "scout-pacing-1",
                        "track": track80,
                        "speed": 30,
                        "goal": 160,
                        "splits": [{"km": 60, "minutes": 5, "speed": 30}],
                    }).encode("utf-8")
                    offline_page.click("#preparePanel > summary")
                    offline_page.set_input_files("#prepGpx", {"name": "synth-80.gpx", "mimeType": "application/gpx+xml", "buffer": gpx80})
                    offline_page.wait_for_function("document.querySelector('#prepStatus').textContent.includes('Loaded GPX')")
                    offline_page.set_input_files("#prepPacing", {"name": "p80.json", "mimeType": "application/json", "buffer": pacing80})
                    offline_page.wait_for_function("document.querySelector('#prepStatus').textContent.includes('Validated pacing JSON')")
                    offline_page.click("#prepSaveBtn")
                    offline_page.wait_for_function("document.querySelector('#storageStatusBanner').textContent.includes('synth-80')")
                    offline_page.close()

                    p80 = context.new_page()
                    p80.set_default_timeout(10000)
                    p80.goto(f"{base_url}/ride.html", wait_until="domcontentloaded")
                    p80.wait_for_function("document.querySelector('#storageStatusBanner').textContent.includes('synth-80')")
                    p80.fill("#rmKm", "40")
                    p80.fill("#rmTime", "1:18")
                    p80.click("#viewPacing")
                    assert p80.evaluate("document.activeElement.id === 'rideHero'")
                    assert p80.evaluate("document.querySelector('#rideHero').getBoundingClientRect().top >= document.querySelector('header').getBoundingClientRect().bottom")
                    assert p80.inner_text("#outDelta") == "0:00:30 behind"
                    assert "0:02:00 ahead" in p80.inner_text("#outPlanSub")
                    assert "2:43:00" in p80.inner_text("#outPlanSub")
                    assert p80.inner_text("#outRequired") == "31.2 km/h"
                    assert "31.17 km/h" in p80.inner_text("#outGoalStatus")
                    assert "2:41:00" in p80.inner_text("#outPaceFinish")
                    assert p80.inner_text("#outFinish") == "2:40:30"
                    p80.click("#rmDetour summary")
                    p80.fill("#rmExtra", "2")
                    assert "32.73 km/h" in p80.inner_text("#outGoalStatus")
                    p80.fill("#rmExtra", "0")
                    p80.fill("#rmRidden", "42")
                    assert "2:37:17" in p80.inner_text("#outPaceFinish")
                    assert p80.inner_text("#outFinish") == "2:40:30"

                    # Mobile overflow check (390px wide).
                    assert p80.evaluate("document.body.scrollWidth <= innerWidth")

                    # 4. Test Forget ride -> close -> reopen offline -> verify empty state.
                    p80.click("#preparePanel > summary")
                    p80.click("#forgetRideBtn")
                    p80.wait_for_function("document.querySelector('#emptyRideState').hidden === false")
                    p80.close()

                    empty_page = context.new_page()
                    empty_page.set_default_timeout(10000)
                    empty_page.goto(f"{base_url}/ride.html", wait_until="domcontentloaded")
                    empty_page.wait_for_function("document.querySelector('#storageStatusBanner').textContent.includes('No prepared ride')")
                    empty_page.wait_for_selector('#offlineCheck[data-state="empty"]')
                    assert empty_page.is_visible("#emptyRideState")
                    assert not empty_page.is_visible("#metricsGrid")
                    # No server is available. A failed repair must never report ready.
                    empty_page.evaluate("""async () => {
                        for (const name of await caches.keys()) {
                            await (await caches.open(name)).delete("./events.js");
                        }
                    }""")
                    empty_page.click("#checkOffline")
                    empty_page.wait_for_selector('#offlineCheck[data-state="blocked"]')
                    empty_page.click("#checkOffline")
                    empty_page.wait_for_selector('#offlineCheck[data-state="blocked"]')
                    assert empty_page.inner_text("#checkOffline") == "Repair"
                    print("Offline Ride Mode cold-restart smoke checks passed")
                finally:
                    context.close()
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
