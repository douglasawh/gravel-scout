"""Optional browser smoke test. Run with Playwright and Chromium installed."""
import json
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

with sync_playwright() as api:
    browser = api.chromium.launch(executable_path=os.getenv("SCOUT_CHROMIUM"))
    # Synthetic venue and a local GPX. Intercept every provider request.
    event_requests = []
    def mock_events(route):
        event_requests.append(route.request.method)
        from urllib.parse import parse_qs, urlsplit
        query = parse_qs(urlsplit(route.request.url).query)
        assert set(query) == {"apikey", "city", "startDateTime", "endDateTime", "size", "sort", "page"}
        assert query["city"] == ["Test City"]
        item = {"name": "Test Stadium", "dates": {"start": {"dateTime": "2027-04-01T09:00:00Z"}},
                "_embedded": {"venues": [{"location": {"latitude": "0", "longitude": "0.09"}}]}}
        route.fulfill(json={"page": {"totalPages": 1}, "_embedded": {"events": [item, {}]}},
                      headers={"Access-Control-Allow-Origin": "*"})
    ep = browser.new_page(timezone_id="UTC")
    ep.set_default_timeout(5000)
    ep.route("https://app.ticketmaster.com/**", mock_events)
    ep.goto(Path("web/index.html").resolve().as_uri())
    ep.evaluate("document.querySelector('#routeMatchPanel').open=true")
    ep.click("#tpEventsPanel > summary")
    ep.set_input_files("#tpEventsFile", {"name": "tp-events.json", "mimeType": "application/json",
        "buffer": json.dumps({"events":[{"title":"Test Loop","date":"2099-02-01","all_day":True}]}).encode()})
    ep.click("#tpEventsList button")
    ep.fill("#tpFinderCandidates", "https://ridewithgps.com/routes/42 Test Loop")
    ep.click("#tpFinderRank")
    assert "/routes/42" in ep.inner_text("#tpFinderConfirm")
    ep.click("#tpEventsClear")
    assert not ep.input_value("#tpFinderCandidates")
    assert not ep.get_attribute("#tpFinderLink", "href")
    assert not ep.text_content("#tpEventsPanel").count("Test Loop")
    ep.click("#tpEventsPanel > summary")
    ep.set_input_files("#rwgpsGpxFile", {"name": "loop.gpx", "mimeType": "application/gpx+xml",
        "buffer": b'<gpx><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.18"/><trkpt lat="0" lon="0"/></gpx>'})
    ep.click("#eventPanel > summary")
    ep.wait_for_selector("#paceSave:enabled")
    assert "Events not checked" in ep.inner_text("#eventStatus")
    assert "elapsed" in ep.inner_text("#paceSummary")
    ep.click("#rideSheet summary")
    ep.frame_locator("#sheetPreview").get_by_text("Events not checked", exact=False).first.wait_for()
    assert ep.is_disabled("#sheetMode")
    ep.click("#rideSheet summary")
    ep.fill("#eventDeparture", "2027-04-01T08:30")
    ep.click("#paceAdd")
    ep.fill("#paceRows input >> nth=0", "20")
    ep.fill("#paceRows input >> nth=1", "15")
    ep.fill("#paceRows .nextSpeed", "40")
    ep.fill("#eventSpeed", "20")
    ep.fill("#paceGoal", "120")
    ep.fill(".cueLabel", "Private stop")
    ep.click("#rideProgress summary")
    ep.select_option("#progressAt", "20")
    ep.fill("#progressTime", "1:10")
    assert "0:10:00 behind plan" in ep.inner_text("#progressResult")
    assert "0:15:00 remaining stop time" in ep.inner_text("#progressResult")
    ep.check("#progressLeaving")
    assert "0:05:00 ahead of plan" in ep.inner_text("#progressResult")
    assert "0:00:00 remaining stop time" in ep.inner_text("#progressResult")
    assert "24.1 km/h" in ep.inner_text("#progressResult")
    with ep.expect_download() as pacing_download:
        ep.click("#paceSave")
    pacing = pacing_download.value
    assert pacing.suggested_filename == "gravel-pacing.json"
    payload = pacing.path().read_bytes()
    plan = json.loads(payload)
    assert set(plan) == {"format", "track", "speed", "goal", "splits"}
    assert plan["splits"] == [{"km":20,"speed":40,"minutes":15}]
    assert len(plan["track"]) == 64 and plan["speed"] == 20 and plan["goal"] == 120
    def reopen():
        # Clearing the previous route removes its rows before the new GPX is parsed.
        ep.wait_for_selector("#paceLoad:enabled", state="attached")
        ep.set_input_files("#paceLoad", {"name":"plan.json","mimeType":"application/json","buffer":payload})
    ep.fill("#eventSpeed", "25")
    reopen()
    ep.click("#paceCancel")
    assert ep.input_value("#eventSpeed") == "25"
    reopen()
    ep.click("#paceApply")
    assert ep.input_value("#eventSpeed") == "20"
    assert ep.input_value(".cueLabel") == ""
    assert ep.input_value("#progressTime") == ""
    assert ep.input_value("#eventDeparture") == "2027-04-01T08:30"
    # A translated route of equal length must not inherit stops.
    ep.set_input_files("#rwgpsGpxFile", {"name":"loop.gpx","mimeType":"application/gpx+xml",
        "buffer":b'<gpx><trkpt lat="0" lon="1"/><trkpt lat="0" lon="1.18"/><trkpt lat="0" lon="1"/></gpx>'})
    ep.wait_for_selector("#paceRows input", state="detached")
    reopen()
    ep.get_by_text("Route mismatch.",exact=False).wait_for()
    assert not ep.is_visible("#paceApply")
    ep.set_input_files("#rwgpsGpxFile", {"name":"renamed.gpx","mimeType":"application/gpx+xml",
        "buffer":b'<gpx><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.18"/><trkpt lat="0" lon="0"/></gpx>'})
    ep.get_by_text("Route mismatch.",exact=False).wait_for(state="hidden")
    ep.fill("#eventDeparture", "")
    reopen()
    ep.click("#paceApply")
    assert not ep.input_value("#eventDeparture")
    assert "+1:00:00" in ep.inner_text("#paceRows output")
    ep.fill("#eventDeparture", "2027-04-01T08:30")
    assert "0:15:00 stopped" in ep.inner_text("#paceSummary")
    assert "inside goal" in ep.inner_text("#paceSummary")
    assert "Arrive" in ep.inner_text("#paceRows output")
    ep.click("#rideSheet summary")
    sheet = ep.frame_locator("#sheetPreview")
    sheet.get_by_text("No events loaded.", exact=False).first.wait_for()
    ep.fill("#paceGoal", "90")
    assert "over goal" in ep.inner_text("#paceSummary")
    assert "Last leg needs 80.2 km/h" in ep.inner_text("#paceSummary")
    ep.fill("#paceGoal", "75")
    assert "used up" in ep.inner_text("#paceSummary")
    ep.fill("#paceRows input >> nth=0", "41")
    assert "increasing distances" in ep.inner_text("#eventStatus")
    assert not ep.inner_text("#paceSummary")
    assert not ep.is_visible("#rideSheet")
    ep.click("#paceRows button")
    ep.fill("#eventSpeed", "30")
    ep.fill("#paceGoal", "")
    ep.fill("#eventCity", "Test City")
    ep.fill("#eventKey", "dummy")
    ep.click("#eventSearch")
    ep.wait_for_selector("#eventHits li")
    assert ep.locator("#eventHits li").count() == 2
    ep.click("#rideProgress summary")
    ep.fill("#progressKm", "20")
    ep.fill("#progressTime", "0:45:00")
    assert "Potential conflicts ahead · 1" in ep.inner_text("#progressResult")
    assert ep.locator("#eventHits li").count() == 2
    ep.fill("#progressTime", "9:00")
    assert "Potential conflicts ahead · 0" in ep.inner_text("#progressResult")
    ep.click("#progressClear")
    assert not ep.inner_text("#progressResult")
    assert "3 h assumed" in ep.inner_text("#eventHits")
    assert "1 missing" in ep.inner_text("#eventSource")
    assert ep.locator("#departureRows tr").count() == 17
    assert "from 2 to 0" in ep.inner_text("#departureHint")
    ep.click("#useDeparture")
    assert ep.input_value("#eventDeparture") == "2027-04-01T06:45"
    assert "0 potential conflicts" in ep.inner_text("#eventStatus")
    assert not ep.is_visible("#useDeparture")
    ep.select_option("#eventFlex", "60")
    assert ep.locator("#departureRows tr").count() == 9
    ep.locator("#departureRows button").last.click()
    assert ep.input_value("#eventDeparture") == "2027-04-01T07:45"
    assert event_requests == ["GET"]
    ep.fill("#eventDeparture", "2027-04-01T08:30")
    ep.fill("#eventBuffer", "0")
    assert ep.locator("#eventHits li").count() == 1
    ep.fill("#eventDeparture", "2027-04-01T15:00")
    assert "0 potential conflicts" in ep.inner_text("#eventStatus")
    ep.fill("#eventDeparture", "2027-04-01T08:30")
    assert ep.locator("#eventHits li").count() == 1
    ep.click("#eventPanel details:not(#rideSheet):not(#rideProgress) > summary")
    for field, value in (("Name", "Street closure"), ("Lat", "0"), ("Lon", "0.09"),
                         ("Start", "2027-04-01T08:00"), ("End", "2027-04-01T09:00")):
        ep.fill("#event" + field, value)
    ep.click("#eventAdd")
    assert "Street closure" in ep.inner_text("#eventHits")
    assert "Street closure" in ep.inner_text("#departureRows tr[aria-current]")
    ep.click("#paceAdd")
    ep.fill("#paceRows input >> nth=1", "20")
    assert "0:20:00 stopped" in ep.inner_text("#paceSummary")
    ep.fill(".cueLabel", "Water <img src=x>")
    assert ep.input_value("#sheetMode") == "elapsed"
    assert not ep.is_visible("#sheetTitle")
    ep.select_option("#sheetMode", "personal")
    ep.fill("#sheetTitle", "Training & test")
    ep.select_option("#sheetInterval", "10")
    sheet.get_by_text("Leave · Water <img src=x>", exact=True).wait_for()
    assert sheet.locator("img,script").count() == 0
    assert sheet.locator("tr.warning").count() == 2
    with ep.expect_download() as pending:
        ep.click("#saveSheet")
    download = pending.value
    assert download.suggested_filename == "personal-ride-sheet.html"
    html = download.path().read_text()
    assert all(term not in html for term in ("dummy", "loop.gpx", "imageDataUrl", "apikey", "longitude", "latitude"))
    assert "Street closure" in html and "Test Stadium" in html and "Distance check" in html
    assert "Water &lt;img src=x&gt;" in html
    assert ep.is_enabled("#printSheet")
    ep.select_option("#sheetMode", "elapsed")
    sheet.get_by_text("Leave · Checkpoint 1", exact=True).wait_for()
    with ep.expect_download() as neutral:
        ep.click("#saveSheet")
    assert neutral.value.suggested_filename == "ride-sheet.html"
    clean = neutral.value.path().read_text()
    assert all(term not in clean for term in ("Local time", "2027", "Apr ", "8:30 AM", "Test Stadium",
        "Test City", "Street closure", "Water", "Training &amp; test", "dummy", "loop.gpx"))
    assert "Nearby event" in clean and "Distance check" in clean
    offline = browser.new_page(viewport={"width":390,"height":850})
    offline.set_content(clean)
    assert offline.evaluate("document.body.scrollWidth <= innerWidth")
    assert offline.pdf(format="A4").startswith(b"%PDF")
    offline.close()
    ep.select_option("#sheetMode", "personal")
    ep.click("#rideSheet summary")
    ep.wait_for_function("document.querySelector('#sheetMode').value === 'elapsed'")
    assert ep.locator("#departureRows tr").count() == 9
    assert event_requests == ["GET"]
    ep.set_viewport_size({"width": 390, "height": 850})
    assert ep.evaluate("document.body.scrollWidth <= innerWidth")
    ep.set_viewport_size({"width": 1280, "height": 800})
    ep.click("#eventClear")
    assert not ep.is_visible("#eventPlan")
    assert ep.locator("#departureRows tr").count() == 0
    assert not ep.input_value("#eventKey") and not ep.inner_text("#eventHits")
    ep.set_input_files("#rwgpsGpxFile", {"name": "effort.gpx", "mimeType": "application/gpx+xml",
        "buffer": b'<gpx><trkpt lat="44.80" lon="-93.7"/><trkpt lat="45.11" lon="-93.7"/></gpx>'})
    ep.wait_for_selector("#rwgpsRows tr")
    assert ep.locator("#paceRows input").count() == 0
    ep.fill("#rwgpsKjPerKm", "75")
    first = ep.inner_text("#rwgpsRows tr td:nth-child(7)")
    ep.select_option("#routePenalty", "0")
    assert first != ep.inner_text("#rwgpsRows tr td:nth-child(7)")
    ep.fill("#routeSwing", "0")
    ep.click("#rwgpsResetPrefs")
    assert ep.input_value("#routePenalty") == "1"
    assert ep.input_value("#routeSwing") == "20"
    ep.close()
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.set_default_timeout(10000)
    page.goto(Path("web/index.html").resolve().as_uri())
    assert not errors, errors
    assert page.locator(".scroll").first.locator("tbody tr").count() == 6
    page.set_input_files("#file", {"name":"sample.gpx","mimeType":"application/gpx+xml",
        "buffer":b'<gpx><trk><name>Sample</name><trkseg><trkpt lat="45" lon="-93"><ele>12</ele></trkpt><trkpt lat="45.01" lon="-93"><ele>22</ele></trkpt></trkseg></trk></gpx>'})
    page.wait_for_function("document.querySelector('[name=grade]')?.value === '0.9'")
    assert page.input_value("[name=grade]") == "0.9"
    page.click("#cancel")
    page.locator("[data-analyze]").first.click()
    assert page.locator("#analysisRows tr").count()==3
    assert "solo" in page.inner_text("#fitRecord").lower()
    page.select_option("#fitGoal","40 km TT preparation")
    assert "rehearsal" in page.inner_text("#fitTraining")
    page.select_option("#fitEffort","During workout")
    assert "workout" in page.inner_text("#fitRecord")
    page.click("#aiPanel summary")
    assert page.locator("#aiSend").is_disabled()
    assert page.inner_text("#analysisTitle") not in page.inner_text("#aiPreview")
    page.click("#aiPanel summary")
    page.click("#closeAnalysis")
    with page.expect_download() as csv_download:
        page.click("#csv")
    assert "Fictional demo" in csv_download.value.path().read_text()
    before = page.inner_text("#summary")
    assert page.input_value("#mode") == "Solo"
    page.select_option("#mode", "Group")
    assert page.inner_text("#summary") != before
    assert page.locator("[data-analyze]").count() == 2
    page.click("#strategy summary")
    page.fill("#approach","161")
    page.press("#approach","Tab")
    page.select_option("#position","Drops")
    page.locator("[data-analyze]").first.click()
    assert "50.0%" in page.inner_text("#planInfo")
    assert "0.33" in page.inner_text("#planInfo")
    assert "9 / 13 kg" in page.inner_text("#planInfo")
    page.click("#closeAnalysis")
    drops = page.inner_text("#summary")
    page.select_option("#position","Hoods")
    assert drops != page.inner_text("#summary")
    page.click("#resetStrategy")
    page.select_option("#mode","Solo")
    assert page.inner_text("#summary")==before
    page.select_option("#duration", "1 hour +")
    assert page.locator(".scroll").first.locator("tbody tr").count() == 1

    def upload(value):
        page.set_input_files("#file", {"name": "input.json", "mimeType": "application/json",
                                       "buffer": json.dumps(value).encode()})

    upload([dict(name="Test", lat=45, lon=-93, path=[[45,-93],[45.01,-93]], km=1.2, grade=0, surface="Unknown", kom=None)])
    page.get_by_role("button",name="Edit",exact=True).click()
    page.fill("[name=kom]", "2:05")
    page.fill("[name=qom]", "2:32")
    page.select_option("[name=status]", "Priority")
    page.fill("[name=notes]", "spring gravel")
    page.select_option("[name=surface]", "Gravel")
    page.get_by_role("button", name="Save changes").click()
    assert "KOM 02:05" in page.inner_text("#detail")
    page.select_option("#recordType", "QOM")
    assert "QOM 02:32" in page.inner_text("#detail")
    page.reload()
    assert page.input_value("#recordType") == "QOM"
    assert "QOM 02:32" in page.inner_text("#detail")
    page.select_option("#recordType", "KOM")
    assert "KOM 02:05" in page.inner_text("#detail")
    assert page.inner_text("#winner") == "Test"
    page.click("#refine summary")
    page.fill("#query","no hits")
    assert page.inner_text("#winner") == "No matching segments"
    page.fill("#query","spring")
    assert page.inner_text("#winner") == "Test"
    page.click("#clearRefine")
    page.click("#conditions summary")
    page.click("#applyWind")
    assert "manual" in page.inner_text("#windBadge")
    import time
    now = int(time.time())
    hourly = dict(time=[now+3600*i for i in range(-24, 5)],
                  wind_speed_10m=[12]*29, wind_direction_10m=[180]*29,
                  temperature_2m=[8]*29, wind_gusts_10m=[20]*29,
                  precipitation=[1]*29)
    page.route("https://api.open-meteo.com/**",lambda r:r.fulfill(json={"hourly":hourly,"timezone":"Europe/Paris"},headers={"Access-Control-Allow-Origin":"*"}))
    page.click("#forecast")
    page.get_by_text("Europe/Paris",exact=False).first.wait_for()
    page.get_by_text("24.0 mm",exact=False).first.wait_for()
    page.click("#windows summary")
    page.fill("#firstHour","0")
    page.fill("#lastHour","23")
    page.click("#compare")
    page.locator(".windowRow").wait_for()
    page.fill("#maxGust","10")
    page.click("#compare")
    assert "No complete" in page.inner_text("#results")
    page.click("#clearWind")
    page.click("[data-map]")
    page.set_input_files("#osmInput", {"name":"roads.json", "mimeType":"application/json",
        "buffer":json.dumps({"elements":[{"type":"way", "id":15, "nodes":[10,11],
            "tags":{"highway":"track","surface":"gravel"},
            "geometry":[{"lat":45,"lon":-93},{"lat":45.01,"lon":-93}]}]}).encode()})
    page.get_by_text("Use Gravel for this segment").click()
    page.click("#prospects summary")
    assert "1.11 km" in page.inner_text("#prospectList")
    page.click("text=Inspect road")
    assert "--starred" in page.inner_text("#inspection")
    page.click("#layerTools summary")
    page.click("#bulkSurface")
    assert "Gravel 100.0%" in page.inner_text("#bulkRows")
    page.locator("canvas").click()
    assert "Surface tag: gravel" in page.inner_text("#inspection")
    page.click("text=Draft reversed")
    assert page.input_value("[name=lat]") == "45.01"
    page.click("#cancel")
    page.click("#planner summary")
    page.check("#choices input")
    page.check("#loop")
    page.click("#buildTrip")
    assert "km total" in page.inner_text("#trip")
    with page.expect_download() as result:
        page.click("#downloadTrip")
    from xml.etree import ElementTree
    root=ElementTree.parse(result.value.path()).getroot()
    assert len(root.findall(".//{*}trkseg")) == 2
    page.reload()
    assert page.inner_text("#winner") == "Test"
    upload({"localEfforts":[{"segment":{"id":None,"name":"Test","lat":45,"lon":-93,"km":1.2},"seconds":130,"watts":210,"count":3}]})
    page.get_by_text("Local 02:10",exact=False).wait_for()
    page.select_option("#historyFilter","No known effort")
    assert "No matching segments" in page.inner_text("#winner")
    page.select_option("#historyFilter","All")
    upload({"wattsBySecond": {"1": 1200}})
    page.click("#fields details summary")
    assert "Kept" in page.inner_text("#fields details")
    assert "1200" in page.inner_text("#fields details")
    page.click("#fields details summary")
    assert page.input_value("[name=w0]") == "1200"
    page.select_option("[name=source1]", "Interrupted")
    page.check("[name=newBike]")
    page.fill("[name=name]", "Second bike")
    page.get_by_role("button", name="Save changes").click()
    assert page.locator("#bike option").count() == 2
    page.click("#curvePanel summary")
    assert "1 imported" in page.inner_text("#curveInfo")
    assert page.locator("#curveInputs .unverified").count()==2
    page.select_option("#gravelFactor","1.5")
    assert "0.01350" in page.inner_text("#curveInfo")
    page.click("#resetScenario")
    page.click("#privacy summary")
    with page.expect_download() as backup:
        page.click("#backup")
    private=json.loads(backup.value.path().read_text())
    assert private["profile"]["watts"][0]==1200
    assert private["profile"]["sources"][1]=="Interrupted"
    assert private["profile"]["bikes"][1]["drops"]==0.33
    assert private["segments"][0]["name"]=="Test"
    private["segments"][0]["name"]="Restored"
    page.once("dialog",lambda d:d.accept())
    page.set_input_files("#restoreFile",{"name":"backup.json","mimeType":"application/json","buffer":json.dumps(private).encode()})
    page.get_by_role("heading",name="Restored").wait_for()
    upload({"format":"scout-power-1","name":"Sample curve","seconds":[5,12,20,300],"watts":[990,840,740,300],"massKg":78,"sources":["Imported"]*3+["Estimated"]})
    page.wait_for_function("document.querySelector('[name=w1]')?.value === '840'")
    assert page.input_value("[name=w1]")=="840"
    page.get_by_role("button", name="Save changes").click()
    page.reload()
    assert "Sample curve" in page.text_content("#lead"), page.text_content("#lead")
    assert page.locator("#curveInputs div").count()==4
    upload({"wattsBySecond":{"18000":180,"21600":180,"28800":160},"interruptedSeconds":[28800],"missingBySecond":{"28800":4}})
    page.wait_for_selector("#fields details table", state="attached")
    assert "Interrupted · 4 s missing" in page.text_content("#fields details table")
    page.get_by_role("button", name="Save changes").click()
    page.reload()
    assert page.locator("#curveInputs div").count()==7
    assert "160 W · Interrupted" in page.text_content("#curveInputs")
    page.click("#terrain summary")
    page.select_option("#collection","demo")
    page.select_option("#terrainMode","Flat only")
    assert "Old mill grade" not in page.locator("#rankRows").inner_text()
    page.set_viewport_size({"width": 390, "height": 850})
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    assert not errors, errors
    page.click("#travel summary")
    page.route("https://geocoding-api.open-meteo.com/**",lambda r:r.fulfill(
        json={"results":[dict(name="Trailhead",latitude=40,longitude=-104)]},
        headers={"Access-Control-Allow-Origin":"*"}))
    page.fill("#city","Trailhead")
    page.click("#citySearch")
    page.click("#cityResults button")
    assert page.inner_text("#baseName")=="Trailhead"
    assert "40.00000" in page.inner_text("#baseInfo")
    assert "--starred" in page.inner_text("#baseCommand")
    assert page.is_disabled("#hour")
    page.reload()
    assert page.inner_text("#baseName")=="Trailhead"
    page.click("#travel summary")
    page.select_option("#base","0")
    sample=dict(name="Test route",km=5,lat=47.75,lon=-90.33,grade=0,surface="Gravel",texture="Smooth",kom=600)
    upload([sample,dict(sample,name="Western route",lat=46,lon=-95.8)])
    # Wait for asynchronous file parsing and showReal() before switching corridors.
    page.wait_for_function("document.querySelector('#file').files.length === 0")
    page.select_option("#corridor","shore")
    assert page.is_disabled("#radius")
    assert "Test route" in page.inner_text("#rankRows")
    assert "Western route" not in page.inner_text("#rankRows")
    page.select_option("#corridor","duluth")
    assert "Test route" not in page.inner_text("#rankRows")
    page.set_input_files("#driveFile",{"name":"drive.gpx","mimeType":"application/gpx+xml",
        "buffer":b'<gpx><rte><rtept lat="45" lon="-95.8"/><rtept lat="47" lon="-95.8"/></rte></gpx>'})
    page.wait_for_function("document.querySelector('#corridor').value==='custom'")
    assert "Western route" in page.inner_text("#rankRows")
    page.click("#seeTrip")
    page.select_option("#texture","Smooth only")
    assert page.locator("#rankRows tr").count()==1
    page.on("dialog",lambda d:d.accept())
    upload({"format":"scout-kit-1","profile":private["profile"],
            "records":[dict(name="Test route",km=5,elev=1,date="2025-01-01",seconds=605)]})
    page.click("#reviewRecords")
    assert page.locator("#rankRows tr").count()==1
    assert "Possible record" in page.inner_text("#rankRows")
    assert "Held" not in page.inner_text("#rankRows")
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    assert not errors, errors
    page.reload()
    page.click("#profile")
    page.fill("[name=mass]", "80")
    page.fill("[name=mftp]", "250")
    page.fill("[name=frcKj]", "20")
    page.get_by_role("button", name="Save changes").click()
    page.reload()
    page.click("#profile")
    assert page.input_value("[name=mftp]")=="250"
    page.click("#cancel")
    page.click("#terrain summary")
    page.click("#curvePanel summary")
    page.click("#loadStarter")
    assert float(page.input_value("[name=mass]"))==85.0
    assert page.input_value("[name=w0]")=="1010"
    page.click("#cancel")
    page.click("#profile")
    assert page.input_value("[name=mass]")=="80"
    assert page.input_value("[name=mftp]")=="250"
    page.click("#cancel")
    page.click("#loadStarter")
    page.get_by_role("button", name="Save changes").click()
    page.reload()
    page.click("#profile")
    assert page.input_value("[name=mftp]")=="237"
    assert float(page.input_value("[name=mass]"))==85.0
    assert page.locator("#bike option").count()==2
    page.click("#cancel")
    page.click("#terrain summary")
    page.fill("#excludeTerms","test route")
    assert "Test route" not in page.inner_text("#rankRows")
    page.click("#skipParkways")
    assert "test route" in page.input_value("#excludeTerms")
    page.click("#topList summary")
    page.fill("#topInput","Run|2|Example|1|5|4:15|2026-01-01\nRide|4|Example|1|5|1:42|2026-01-01")
    page.click("#topImport")
    assert page.locator("#topRows tr").count()==2
    page.select_option("#topSport","Ride")
    assert page.locator("#topRows tr").count()==1
    page.click("#profile")
    page.fill("[name=front]","40")
    page.fill("[name=roadCrr]","0.004")
    page.click('[data-tire-preset="road"]')
    assert page.input_value("[name=width]")=="30"
    assert page.input_value("[name=front]")=="70"
    assert page.input_value("[name=roadCrr]")=="0.004"
    page.click('[data-tire-preset="gravel"]')
    assert page.input_value("[name=width]")=="35"
    assert page.is_checked("[name=tubeless]")
    page.click("#cancel")
    page.click('a[href="running.html"]')
    page.wait_for_selector("#runTargetMode")
    page.click("#runTravel summary")
    page.fill("#runPlace","Charlotte")
    page.fill("#runLat","35.2271")
    page.fill("#runLon","-80.8431")
    page.click("#runAddBase")
    assert "Charlotte" in page.text_content("#runLabel")
    assert page.locator("#runs tr").count()==0
    page.reload()
    assert "Charlotte" in page.text_content("#runLabel")
    page.select_option("#runBase",label="Tokyo · Shinjuku")
    page.wait_for_selector("#runs tr")
    assert "Test route" not in page.inner_text("#runs")
    page.select_option("#runTargetMode","record")
    page.get_by_text("Use example", exact=True).first.click()
    page.fill("[name=title]","Test 5k")
    page.fill("[name=km]","5")
    page.fill("[name=grade]","0")
    page.fill("[name=record]","27:31")
    page.select_option("[name=terrain]","Trail")
    page.click("text=Save run")
    assert "5:30 /km" in page.inner_text("#runSummary")
    page.select_option("#runTerrain","Trail")
    page.fill("#trailReference","6:00")
    assert "6:00 /km" in page.inner_text("#runSummary")
    page.get_by_role("button",name="Travel",exact=True).click()
    page.fill("dialog [name=minutes]","20")
    page.click("text=Save travel")
    assert "Transit 20 min" in page.inner_text("#runs")
    page.fill("#runTravelLimit","19")
    assert page.locator("#runs tr").count()==0
    page.fill("#runTravelLimit","20")
    assert page.locator("#runs tr").count()==1
    page.select_option("#unit","mi")
    assert "8:51 /mi" in page.inner_text("#runSummary")
    page.reload()
    assert "Test 5k" in page.inner_text("#runs")
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    assert not errors, errors
    print("Browser checks passed")
    browser.close()
