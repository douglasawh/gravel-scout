"""Optional browser smoke test. Run with Playwright and Chromium installed."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as api:
    browser = api.chromium.launch()
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.set_default_timeout(2500)
    page.goto(Path("web/index.html").resolve().as_uri())
    assert page.locator("tbody tr").count() == 6
    before = page.inner_text("#summary")
    page.select_option("#mode", "Solo")
    assert page.inner_text("#summary") != before
    page.select_option("#duration", "1 hour +")
    assert page.locator("tbody tr").count() == 1

    def upload(value):
        page.set_input_files("#file", {"name": "input.json", "mimeType": "application/json",
                                       "buffer": json.dumps(value).encode()})

    upload([dict(name="Test", lat=45, lon=-93, path=[[45,-93],[45.01,-93]], km=1.2, grade=0, surface="Unknown", kom=None)])
    page.click("text=Edit")
    page.fill("[name=kom]", "125")
    page.select_option("[name=surface]", "Gravel")
    page.click("text=Save changes")
    assert page.inner_text("#winner") == "Test"
    page.click("[data-map]")
    page.set_input_files("#osmInput", {"name":"roads.json", "mimeType":"application/json",
        "buffer":json.dumps({"elements":[{"type":"way", "id":15,
            "tags":{"highway":"track","surface":"gravel"},
            "geometry":[{"lat":45,"lon":-93},{"lat":45.01,"lon":-93}]}]}).encode()})
    page.get_by_text("Use Gravel for this segment").click()
    page.locator("canvas").click()
    assert "Surface tag: gravel" in page.inner_text("#inspection")
    page.click("text=Draft reversed")
    assert page.input_value("[name=lat]") == "45.01"
    page.click("#cancel")
    page.reload()
    assert page.inner_text("#winner") == "Test"
    upload({"wattsBySecond": {"1": 1200}})
    assert page.input_value("[name=w0]") == "1200"
    page.check("[name=newBike]")
    page.fill("[name=name]", "Second bike")
    page.click("text=Save changes")
    assert page.locator("#bike option").count() == 2
    page.set_viewport_size({"width": 390, "height": 850})
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    assert not errors, errors
    print("Browser checks passed")
    browser.close()
