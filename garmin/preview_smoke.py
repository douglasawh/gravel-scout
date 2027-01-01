"""Exercise the offline preview against synthetic inputs. Build it first."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright


def main():
    preview = Path(__file__).parent / "bin/Edge1050-preview.html"
    with sync_playwright() as api:
        browser = api.chromium.launch(executable_path=os.getenv("SCOUT_CHROMIUM"))
        page = browser.new_page(offline=True, viewport={"width": 1100, "height": 850})
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.goto(preview.resolve().as_uri())
        assert page.inner_text("#value") == "31.2"
        assert page.inner_text("#diff") == "0:00:30 behind"
        assert page.inner_text("#plan") == "2:40:30"
        assert page.inner_text("#avg") == "2:41:00"
        for mode in ["arrive", "during", "leave"]:
            page.select_option("#scenario", mode)
            assert page.inner_text("#value") == "25.3"
            assert page.inner_text("#avg") == "3:45:00"
        assert page.inner_text("#pause") == "0:00:00"
        page.uncheck("#credit")
        assert page.inner_text("#value") == "30.0"
        page.select_option("#scenario", "ahead")
        assert page.inner_text("#value") == "32.8"
        page.select_option("#scenario", "behind")
        page.select_option("#metric", index=3)
        assert page.inner_text("#value") == "2:37:17"
        page.select_option("#scenario", "missing")
        assert page.inner_text("#value") == "No route"
        page.fill("#left", "0")
        assert page.inner_text("#value") == "At end?"
        page.fill("#left", "40")
        page.fill("#timer", "90")
        assert page.inner_text("#value") == "Check inputs"
        for width in [320, 390, 480, 768, 1024]:
            page.set_viewport_size({"width": width, "height": 800})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors
        browser.close()
    print("Offline Edge preview checks passed")


if __name__ == "__main__":
    main()
