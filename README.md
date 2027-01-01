# Gravel Scout

**Pull requests are welcome!** I’d love your help improving Gravel Scout. Bug fixes, new features, tests, and documentation changes are all welcome. [See how to contribute](#contributing).

Model commentary in Compare is restricted to fictional demos. Saved segments use local fit only. The separate optional screenshot parser accepts manually uploaded images only. Keep API keys on your server.

Compare solo and group-assisted Strava KOM targets, from a flying sprint to eight hours with the starting curve. Start with a North Loop, Minneapolis search and a configurable titanium Otso Warakin. No previous attempt, server account or API key is needed to use the planner.

**Demo segments are fictional.** New cycling profiles use a reported 2026 power curve and 185 lb (83.915 kg) without an allowance for kit. Bike mass, drag, rolling resistance and drafting are illustrative. Adjust them in **Rider & bikes**.

Existing browser profiles keep their saved values. Under **Power curve & gravel conditions**, choose **Review 2026 rider defaults** to preview the starting weight, 15 power points and threshold settings. Save to apply or cancel to keep your profile. Back up custom values first. The preset leaves bikes, records, starting points and segments intact. Later edits stay in local browser storage.

The reference model starts at 237 W mFTP, 19.9 kJ FRC, 922 W Pmax and 43:25 TTE (2,605 seconds). The reported 5-second peak of 1,010 W takes precedence over modeled Pmax for ranking. The 8-hour value of 137 W is flagged as interrupted. The preset does not extrapolate below 5 seconds or above 8 hours. A private kit without threshold fields retains the current threshold settings. Review them when changing riders.

[![Checks](https://github.com/douglasawh/gravel-scout/actions/workflows/checks.yml/badge.svg)](https://github.com/douglasawh/gravel-scout/actions/workflows/checks.yml)

## Choose a starting point

| Goal | Start here |
| --- | --- |
| Use Ride Mode offline on Android | [Private setup over USB](#private-android-setup-over-usb) |
| Try the Edge 1050 pacing prototype | [Offline preview and Connect IQ setup](garmin/README.md) |
| Find gravel without a Strava token | [OpenStreetMap search](#start-from-gravel-roads-without-an-account) |
| Search locally across a wider area | [Regional OSM extract](#wider-offline-search-with-a-regional-extract) |
| Check a route or import starred segments | [GPX and Strava imports](#additional-imports) · [Local sign-in](#optional-local-strava-sign-in) |
| Rank with measured power | [Cycling FIT data](#optional-garmin-or-trainingpeaks-power-data) · [Workout ZIPs](#training-export-shortcuts) |
| Separate new targets from past efforts | [Local history](#have-i-ridden-this-segment) |
| Compare wind and early-season conditions | [Forecast hours](#compare-forecast-start-times) · [Surface sensitivity](#compare-a-target-and-export-results) |
| Combine efforts on one ride | [Plan and export a draft](#multi-segment-ride-drafts) |
| Move to a new machine | [Private backup](#moving-to-another-browser-or-host) |

## Run locally

Open `web/index.html` directly, or use a consistent local origin for browser storage.

```sh
git clone https://github.com/douglasawh/gravel-scout.git
cd gravel-scout
python3 -m http.server 8080 --bind 127.0.0.1 --directory web
```

Open [localhost:8080](http://127.0.0.1:8080). For Podman, use these commands instead of the Python server.

```sh
podman build -t localhost/gravel-scout .
podman run --rm --init -p 127.0.0.1:8080:8080 localhost/gravel-scout
```

Only serve the web directory. Keep ride files and tokens outside it. The UI uses browser local storage with no telemetry or server database. Remote map tiles, roads and weather are opt-in. Switching browsers or origins gives you separate data. Export segments periodically. Rider and bike settings stay in your browser and are excluded from segment exports. The development server is intended for local use.

## Rider fit and optional model assessment

For a ranked cycling segment, open **Compare**. **Rider fit** runs locally with no key, including in the static site and existing container. The record assessment uses solo watts versus the active curve first. The training assessment separately considers terrain and the loaded map. Select **40 km TT preparation** to check the 20–45 km rehearsal range. A difficult record can still be a useful workout. The previous effort selector resets on each comparison. Placement alone does not imply spare power. Load a full road layer before comparing interruptions.

To enable optional commentary, stop the static server and run the following from the repository with Node.js 22+ on the same computer as your browser. This example assumes a local OpenAI-compatible Chat Completions service. Replace the model name with one you have installed.

```sh
export SCOUT_LLM_BASE_URL=http://127.0.0.1:11434/v1
export SCOUT_LLM_MODEL=llama3:latest
node assess.js
```

Use [localhost:8080](http://localhost:8080) or your previous loopback hostname and port to preserve browser storage. Set `PORT` to override 8080. The server appends `/chat/completions` to the base URL. For remote services use HTTPS. Supply `SCOUT_LLM_API_KEY` through the server environment if required. Never put credentials in the URL, browser fields, repository or web directory. This single-user server listens only on IPv4 loopback. Keep it private.

Expand **Optional model assessment** to check the provider, model, instructions and summary. Only **Send for assessment** triggers a model request. The summary includes broad distance and duration bands, modeled reserves, evidence labels, effort context, terrain and interruption counts. It omits names, exact times, leaderboards, notes, GPS, files, weight and raw power. Derived information can still be personal. Use a trusted provider and only data you may share. Provider charges and retention policies may apply. Responses are temporary plain text and never change rankings. Changing an input clears the response. A request already sent may still be processed.

Run `node test_assess.js` for a loopback server test with a simulated model. No external provider is contacted.

## First shortlist

1. Open **Rider & bikes**. Enter rider mass including kit, bike mass including bottles and gear, and best average watts by duration. Save a separate bike to compare setups. CdA is the combined drag area in square meters. Crr is a dimensionless rolling resistance coefficient.
2. Find a candidate from a GPX file, a known Strava segment URL/ID (`discover.py --segment ID`), or your starred segments (`discover.py --starred`). (Strava restricted the Explore Segments API on September 1, 2026 to approved Extended Access developers.) Check surface, direction, distance, average grade, coordinates at the start and the relevant record. Choose **KOM** or **QOM** under **Record** on the cycling shortlist. Use **Add segment** to enter either or both times. Leave unknown records blank.
3. Start in Solo or choose Two riders for longer records. The green dot is the highest-ranked start on a north-up distance plot. Radius is straight-line distance from the selected starting point. With no saved locations, adding or importing in radius mode expands the radius for review.
4. Narrow to gravel and compare short and long efforts separately. Review access, traffic, sightlines, speed limits and trail rules in person. Skip unsuitable segments.

### Optional Strava discovery

Use an authorized, current access token from your own [Strava developer application](https://developers.strava.com/docs/authentication/). Keep it out of the browser app, source control and chat. This Bash example prompts without echoing.

```bash
read -rs -p 'Strava access token: ' STRAVA_ACCESS_TOKEN
STRAVA_ACCESS_TOKEN="$STRAVA_ACCESS_TOKEN" python3 discover.py --starred > candidates.json
unset STRAVA_ACCESS_TOKEN
```

This imports one page of starred segments. Use `--segment ID` for a known segment or import a GPX file directly. Since September 1, 2026, [Strava restricts Explore Segments](https://developers.strava.com/docs/changelog/) to approved Extended Access developers. Coordinate searches with `--km` require that approval.

Choose **Import JSON / GPX**. Imported candidates start as Unknown. Follow each segment link, then edit to verify the surface and KOM. Existing IDs are preserved when reimporting. An alternative is to supply your own JSON array following this fictional example.

```json
[{"name":"Example","lat":45.12,"lon":-93.52,"km":3.25,"grade":0.4,"surface":"Gravel","kom":310}]
```

Surface accepts Gravel, Road or Unknown. Optional id is a numeric Strava segment ID as a string. Use null for an unknown kom. Imports under 10 MB are supported.

### Narrow the shortlist for a trip or training session

For a 40 km time trial, select **Filter & sort targets → Distance → TT rehearsal · 20–45 km**. Keep Solo and the desired terrain filter. This range includes both endpoints and works independently of grade, surface, ability and record availability. To review longer efforts that could benefit from a partner, adjust the minimum duration under **Position & two-rider plan**. Select **40 km TT preparation** in Compare for the training assessment.

On either shortlist, **Travel** saves a manual mode and door-to-start duration for the selected origin and destination coordinates in tab session storage. Allow for transfers and waiting. **Travel time** sorts known estimates first. A maximum travel time filters out unknowns. Geographic filters still apply, so widen your radius if needed. These estimates have no effect on power, pace or the two-rider crossover. Only enter distance physically ridden in **Approach ridden**. Travel estimates stay outside backups and model requests. Use **Forget** in the Travel dialog to remove an estimate.

### Batch lookup for cycling records

For a focused refresh, apply your filters and use **Export visible IDs**. This exports just unique Strava IDs from visible saved targets in shortlist order. It skips rows without IDs. Keep the downloaded list unchanged while resuming a batch.

Use **Match record & top-ten lists** to paste Strava segment links and choose **Export IDs for Strava lookup**. The export makes no status changes. Alternatively, use **Export segments** or a text file with one ID or Strava segment link per line. Names and screenshot times alone are insufficient for a lookup. Keep the files private.

```sh
python3 batch.py segment-ids.json --dry-run
STRAVA_CLIENT_ID=12345 python3 batch.py segment-ids.json --authorize
```

Replace the example client ID. The dry run counts unique IDs without using the API. The second command uses one sign-in per invocation, or omit `--authorize` when using `STRAVA_ACCESS_TOKEN`. Each ID costs one detail request. The default limit is 25 per invocation. Use `--limit 5` for a small trial. The script skips 404s and ineligible segments and stops on other HTTP errors. After a 429, wait for the rate limit to reset.

Repeat the command with the same ordered list to resume. The script saves progress after each response under `private/batch/`. Only run one process per directory. For a fresh lookup or a different list use a new directory, for example `--out private/week2`. Completed lookups are cached even if Strava omitted a record.

Import **segments.json** from the output folder via **Import JSON / GPX**, even after a partial run. The file appears after the first eligible result. Keep **progress.json** for resuming. Neither file contains authorization tokens. New segments start with unknown surfaces. Select **All** under Surface to see them and confirm the road type before ranking. Existing segments merge by ID. Use the record switch to review gaps for known PRs or matched Top 10 efforts.

### Optional Garmin or TrainingPeaks power data

Check a ZIP with `python3 power.py --inventory workouts.zip` before installing dependencies. This counts file types from the ZIP directory without reading workout contents or exposing names. Only FIT and FIT.GZ contribute to the power curve. A CSV-only export cannot supply a continuous power curve. The inventory does not verify file integrity.

Use a trusted workout ZIP or a local directory. Select only cycling FIT or FIT.GZ files from a representative period. Exclude running power and suspect meter data. With Python 3.10+ run

```sh
python3 -m venv .venv
.venv/bin/python -m pip install fitdecode
.venv/bin/python power.py --coverage /path/to/cycling-files > curve.json
```

The optional `--coverage` report shows UTC dates and months with qualifying power samples on stderr. This helps spot missing months without adding dates to the JSON. A month with samples may still be incomplete. By default, for each duration the highest continuous average across all files wins. If no continuous effort qualifies, the export uses an elapsed-time average with missing seconds counted as zero. The JSON lists these durations in `interruptedSeconds` so the import preview and saved profile label them **Interrupted**. Re-export older files to recover missing labels.

For brief recording gaps, try `python3 power.py --max-missing 2 workouts.zip > curve.json`. This allows up to two missing seconds **in total** per window, counted as zero watts. The limit is capped at 1% of each duration and cannot exceed 30 seconds. The best qualifying effort can replace a lower continuous value. If none qualifies, the elapsed fallback still applies. Across files, ties in rounded watts within the same eligibility group favor fewer missing seconds.

All gapped efforts remain **Interrupted**. The import preview shows the count from `missingBySecond`. The rider profile saves the label. Keep the original JSON privately for the counts. A gap alone cannot distinguish a stop from a recording failure.

Import the resulting JSON and open **Compare power with saved profile** to check each incoming wattage, difference and previous source before saving. A change against an interrupted or estimated point is not evidence of a fitness change. Cancel to keep the original curve. The export contains watts and gap metadata by duration. Recorded zeros count as valid readings. The script never joins separate files. Smart recording and stops may eliminate longer efforts. Missing durations retain earlier values. Review the whole curve for spikes and ensure power does not rise with duration. A best observed effort may understate fitness.

## Model and limits

For a KOM of T seconds, the target time is T minus one second. At that duration the app interpolates watts linearly against log duration. It estimates power at constant speed v in meters per second, with grade as a fraction and d as the effective drag reduction over the full effort.

```
P = max(0, v × [mass × 9.81 × (grade + Crr) + 0.5 × 1.225 × CdA × v² × (1 − d)] / 0.97)
reserve = 100 × (1 − P / available watts)
```

Higher reserve ranks first. A 10% reserve means the model needs 90% of your estimated capacity. It is not a success probability. The default 22% drag reduction applies only while following. Older bike profiles retain their stored draft percentage, so review it if you previously averaged in turns on the front. Road Crr defaults to 0.005 and is adjustable per setup. Unknown surfaces, missing records, nonpositive required power and targets outside the active power curve are unranked.

The default model assumes still air, a rolling start and constant average grade. It omits acceleration, entry speed, corners, elevation changes, weather, fatigue and gravel variability. Expect especially large errors for short sprints and rolling courses. Test sensitivity to Crr and draft before drawing conclusions.

## Contributing

Found a bug or have an improvement in mind? Fork the repository, make your changes on a branch, and [open a pull request](https://github.com/douglasawh/gravel-scout/compare) against `main`. For a larger idea, feel free to [start a discussion in an issue](https://github.com/douglasawh/gravel-scout/issues/new) first.

In your PR, explain what changed, why it helps, and how you tested it. For a mobile fix, include the browser and screen size if you know them. Small fixes and first-time contributions are welcome.

Please use synthetic data for tests and screenshots. Keep credentials, personal routes, workout files, and Strava API data out of commits, issues, PRs, and CI logs. Never send Strava API data to an LLM.

## Development

Run the core checks from the repository root.

```sh
node test.js
node test_assess.js
node --test web/pace/*.test.js
python3 -m unittest -v
```

For browser changes, use a Python virtual environment and run the same browser checks as CI.

```sh
python3 -m pip install playwright osmium fitdecode
python3 -m playwright install chromium
python3 smoke.py
python3 map_smoke.py
python3 offline_ride_smoke.py
```

The browser tests use synthetic data. The offline test restarts Chromium with the server stopped. The CI container check serves the UI on loopback and confirms that Python source stays outside the document root.

Licensed under AGPL-3.0-only.

## Map and OpenStreetMap surfaces

Use **Map** on any row to center its start and trace. In **Explore roads & segment traces**, drag and release to pan, click empty space to recenter, use arrow keys or the zoom buttons, and select a road line or numbered start. A numbered pin is a shortlist position. A road line alone is not evidence of a Strava segment or permission to ride.

- Online tiles are off by default. Serve the app over HTTP for opt-in [standard OSM tiles](https://operations.osmfoundation.org/policies/tiles/). Tile requests disclose the viewed area and origin. Do not prefetch, bulk download or proxy public tiles.
- Zoom to a small area and click **Load visible roads** to send a rounded bounding box to the public [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API). The area must fit within 6 × 6 km. This loads one temporary layer. Wait at least 15 seconds between requests. No automatic queries on pan or zoom.
- For offline road analysis or longer segments, open a local Overpass JSON file under 25 MB. In [Overpass Turbo](https://overpass-turbo.eu/) select an area, run the query below and export raw JSON with geometry. GeoJSON is a different format.
- Select a way to draft a segment, check the mapped direction and supply the average grade and actual record. A Strava segment may span several ways. Use a matching trace instead of shortening the distance to a single way.
- The discovery helper preserves Strava's encoded polyline when present. You can also import a JSON segment with an optional path array of ordered latitude/longitude pairs, starting within 250 m of its pin.

```
[out:json][timeout:20];
(
  way["highway"]({{bbox}});
  node["highway"~"^(traffic_signals|stop)$"]({{bbox}});
  node["crossing"="traffic_signals"]({{bbox}});
  node["railway"~"^(crossing|level_crossing)$"]({{bbox}});
);
out body geom;
```

Select a traced segment after loading roads to see estimated length shares. Samples are spaced at most 25 m apart. We compare line orientation within 35 degrees and search within 18 m. Competing surface classes within 4 m of the closest match count as ambiguous. Generic unpaved is separate from gravel, compacted, pebblestone and fine gravel. At least 85% of the full trace must match a single supported surface before manual acceptance. Restricted matches or a length discrepancy above 15% block suggestions. Tags, access checks and GPS geometry can be incomplete. Verify manually. This regional matcher is designed for Minnesota, not traces crossing the antimeridian.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licensed under ODbL. Preserve relevant attribution and license obligations when sharing derived data.

### Check for interruptions before choosing a training route

Choose **Map** on a traced segment. For a small area, leave **Gravel search** off and choose **Load visible roads**. For longer segments, build a full layer with `osm_extract.py` centered on the trace and use **Open OSM JSON**. Rebuild older extracts for signal, stop and rail data. **Review visible traces** compares counts alongside surface coverage. The flags do not change power estimates or leaderboard rankings.

The inspection panel lists distances from the trace start. Select a distance to zoom to the feature. Orange dots indicate nearby mapped features. OSM links open the source node. Purple dots indicate turns detected in the trace even without a road layer. Start pins alone are insufficient.

- The matcher looks within 15 m for signals, stop signs, rail crossings and major junctions. Same-type hits within 25 m along the trace and within 25 m of each other are grouped. A junction and a signal may describe the same location.
- Major junctions need at least three distinct road arms sharing a mapped node on a trunk, primary, secondary or tertiary road or link. Crossing lines alone do not count. Controls may apply to a side street, path or opposite direction.
- Sharp turns use a heading change of at least 60 degrees over roughly 20 m on each side. Simplified geometry and GPS noise can create or hide bends.
- A layer boundary describes the requested area only. Tags and extracts can be incomplete. These are review flags, not expected stops or time penalties. Check the route and obey traffic controls.

## Wind scenarios and forecasts

Open **Wind & recent precipitation**. Enter meteorological wind direction (from north is 0°, west is 270°) and speed in km/h. Traces use distance-weighted air resistance along each leg. For a start-only segment set the travel bearing in Edit or provide a numeric heading field in JSON. A segment without either stays unranked in wind.

For a forecast, choose your saved start or the leading visible start, then **Fetch forecast**. The app sends the selected coordinates rounded to 0.01° to [Open-Meteo](https://open-meteo.com/en/docs). The public endpoint is for [noncommercial use](https://open-meteo.com/en/terms). Attribution for weather data and derived estimates is Open-Meteo under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Times use the forecast location’s time zone (UTC fallback). Each selected hour applies to the whole list and entire effort. Fetch again to change locations. No forecasts are saved. Prior 24-hour precipitation includes the hour ending at the forecast timestamp and may combine modeled history and forecast data.

With wind the model replaces v² in the drag term by the length-weighted mean of relative airspeed magnitude times its nonnegative forward component. It ignores sailing effects, shelter, gust variation and yaw-dependent CdA. Use manual wind to test lower exposure. Recorded 10 m wind is not a measurement at handlebar height.

## Multi-segment ride drafts

Load a single connected OSM road layer including node IDs (use **out body geom**). Under the map, open **Plan a ride & export GPX** and select one to eight visible traces. First selection sets the start. The other efforts are reordered to minimize total connection distance. A return leg is optional. Changing the shortlist clears the selections. Export produces start waypoints and separate GPX track segments for attempts and transfers. Itinerary data stays in the browser.

The planner uses directed shortest paths over shared OSM node IDs and searches all remaining effort orders with cost pruning. It does not assume that crossing roads meet. Each effort endpoint must be within 30 m of an eligible node. Endpoint gaps are excluded from distance totals and are not filled with fictitious road links. Snapping can pick a parallel road. An offline extract is usually needed for long rides.

Transfers consider tracks, cycleways, residential, living streets, unclassified, tertiary and some service roads and paths. Explicit one-way directions, bicycle exceptions and roundabouts affect transfers. The filter omits some access restrictions, driveway and parking aisle service roads, ambiguous conditional routes and several major road classes from the network. Efforts themselves retain their supplied direction and geometry. A draft does not certify access, turn legality, safety, surface, navigation continuity or suitability for racing. Inspect the entire draft in a routing tool before riding. Some GPX readers bridge track gaps.

## Additional imports

**Import JSON / GPX** can open a single continuous GPX track segment or route up to 20,000 points and 10 MB. The preview derives distance from coordinates and approximate grade from endpoint elevations, when available. Confirm these against the actual segment. Multiple tracks are rejected to prevent accidental straight links between disconnected efforts. A ride draft containing multiple efforts is deliberately not one segment.

The Strava helper also supports a segment ID or URL and one page of starred segments per call. With the token set as above, use

```bash
STRAVA_ACCESS_TOKEN="$STRAVA_ACCESS_TOKEN" python3 discover.py --segment 123456 > detail.json
STRAVA_ACCESS_TOKEN="$STRAVA_ACCESS_TOKEN" python3 discover.py --starred --page 1 > starred.json
```

Replace the example ID. Rows flagged private, hazardous or non-Ride are skipped. Details can include personal-best seconds, number of riders and a trace when provided. A matching ID import can fill a missing trace or refresh PR and rider count while preserving the local surface.

For a record lookup, use `--segment` with a segment ID or URL. The importer reads both `xoms.kom` and `xoms.qom` in the same request and prints the results to stderr so redirected stdout stays valid JSON. These fields are undocumented and may be missing, especially in Explore or starred results. Neither category falls back to the other, the overall record or a personal best.

Use **Import JSON / GPX** to load the file. Each Strava time independently fills a blank or refreshes a previous Strava time for the same segment ID. Missing or invalid times leave saved records alone. Editing a time or setting its last-checked date protects that category from refreshes. Clear the time to allow the next import to fill it again.

**Record** defaults to KOM. The browser remembers your choice and includes it in private backups. Switching changes cycling rankings, gaps, comparisons, forecasts and the record columns in the ranking CSV. Segment JSON retains both times in seconds (`kom` and optional `qom`). Older files still work. Reimport segment details to add a missing QOM or edit it manually. A missing selected record leaves the segment unranked. Status, PRs and personal placement lists remain shared across the two views.

For a PR or possible Top 10 match, the cycling table compares that effort with the saved record. For example, 2:04 against 2:01 is 3 seconds behind and takes a 4-second improvement to win outright. Check the segment and current record on Strava before planning an attempt.
Exports may contain personal statistics and locations. Never commit them. A successful import does not establish that a course is safe or open.

### Compare forecast start times

After fetching a forecast, open **Compare forecast start times**. Enter the first and last local start hour (inclusive, 0–23). Optionally filter by gusts, temperature and preceding 24-hour precipitation. The comparison ranks each visible effort at its best eligible future whole-hour start, checking limits for every hour of the attempt. Missing readings for enabled limits and incomplete windows are excluded. Each time slot uses the forecast at the single selected location. The comparison splits long efforts across successive winds, distributing target time by trace length at uniform ground speed. The main shortlist remains a single-hour scenario for comparison. Start windows are independent of each other and do not imply a feasible combined itinerary.

## Position and two-rider plan

The shortlist opens in **Solo** with gravel and flat terrain prioritized around North Loop. Small fields outside the terrain limits follow flat candidates. Open **Position & two-rider plan** to try temporary changes. The table still shows your pair watts alongside solo watts for eligible segments. **Two riders** limits the shortlist to records meeting the minimum (60 minutes by default) and ranks by your average demand in the pair. Set the minimum to zero to compare sprints. Eligibility uses the original record even when the finish estimate is faster.

Enter distance actually ridden before the segment. The app assumes you lead 40% before 200 accumulated km and 60% afterward. All three values are editable. For a 60 km segment after a 180 km approach, the first 20 km use 40% and the final 40 km use 60%. You lead 53.3% overall. Set both shares equal for a fixed rotation.

At constant speed the share of distance equals the share of time. Your average watts combine full solo demand while leading and reduced aerodynamic drag while following. Rolling and climbing forces are unchanged. This assumes the partner can take their turns. The crossover only changes pull allocation. It cannot establish partner fitness, account for repeated surges or predict fatigue from the approach. Use the available power control for a separate fatigue scenario.

**Rider & bikes** stores bike-specific baseline, hoods and drops CdA values. Older backups use illustrative hoods and drops values of 0.38 and 0.33 m² until edited. No aero bars are assumed. Select the position you expect to hold. **Compare** shows how solo demand changes with bike and cargo mass (default ±2 kg, clipped to 1–100 kg). Plan controls reset on reload. Ranking CSV records position, effective CdA, bike mass, curve source, draft and pull assumptions.

### Power evidence

Each curve point can be marked **Observed**, **Estimated** or **Interrupted**. Mark stitched moving time or a ride with recovery stops as interrupted. The planner retains that point for scenarios and flags it wherever it contributes to the target power. Keep a private backup of observed values before replacing any with alternative scenarios. The source label describes the input, even when the available power percentage scales it. Between points, the shortlist identifies interpolation and the source labels of both bounds. Imported identifies file origin only. The FIT peak importer continues to require contiguous valid one-second samples.

## Compare a target and export results

Select **Compare** on a ranked row for solo and pair power at the target speed and an approximate finish time in the current single-wind scenario. The calculator checks duration brackets and uses a whole-second search against the power curve. It assumes one steady effort, a plausible smooth power curve and positive pedaling power. A steep descent, extreme tailwind or an irregular curve can produce no estimate or a misleading time. Gravel sensitivity uses 75%, 100% and 150% of the current bike's rolling coefficient. The scenarios illustrate uncertainty, not measured or forecast surface conditions.

**Ranking CSV** saves the displayed rows in rank order with the active bike and wind scenario. Fictional data is labeled. Use **Export segments** for the JSON trace backup instead. The CSV is a report, not a restorable backup.

### Training export shortcuts

You can pass a trusted workout ZIP, FIT.GZ or FIT directly instead of unzipping it. Optional UTC dates are inclusive.

```sh
.venv/bin/python power.py /path/to/workouts.zip --since 2026-04-01 --through 2026-09-30 > summer.json
```

FIT and FIT.GZ entries are read in memory, one at a time, with no paths extracted. Nested ZIPs are ignored. Limits are 64 MiB per expanded FIT and 4 GiB of expanded FIT data per ZIP. The script skips explicitly noncycling and mixed-sport files. Some devices omit sport information, so use cycling-only exports if possible. File counts and decode errors go to the terminal. JSON contains only the power curve.

### Review many traces

Open **Search an area & review surfaces** in the map. Center on coordinates, then load nearby roads or open a local extract. Select **All** surfaces, click **Review visible traces** and inspect coverage. Only eligible unknown surfaces can be checked for assignment. Existing classifications are preserved. Inspect a row for an individual override.

## Optional local Strava sign-in

If you have a Strava developer application but no current token, run this from a desktop terminal with the browser on the same computer. Replace 12345 with your public numeric client ID.

```sh
STRAVA_CLIENT_ID=12345 python3 discover.py --authorize --starred > starred.json
```

Enter your **application client secret** only into the hidden terminal prompt. Never paste a password, secret or token in an issue or chat. The CLI opens Strava's [authorization flow](https://developers.strava.com/docs/authentication/) requesting only the read scope. It listens on a random 127.0.0.1 port for up to three minutes, checks the returned state, exchanges the code and makes the requested lookup. It does not save access or refresh tokens. The application grant on Strava can remain until revoked in your account. The local web app does not receive credentials. Use a new output filename to avoid overwriting a prior export on shell redirection.

## Moving to another browser or host

**Local backup & restore** downloads the whole personal dataset, including rider mass, bike profiles, power settings and GPS traces. Keep this file private. Restore validates the file and requests confirmation before replacing stored profiles and segments. It does not include temporary road layers, weather, ride drafts or credentials. The browser may enforce a storage quota smaller than the import size. If saving fails, a warning appears and the session continues in memory. Download a backup before leaving.

## Have I ridden this segment?

Export your personal segments from the app (including traces), then run the optional local history matcher with cycling FIT files. Use the same virtual environment as the power extractor.

```sh
.venv/bin/python history.py segments.json /path/to/workouts.zip > history.json
```

Import the resulting JSON into the same collection. The **History** filter separates candidates with no known effort from those with either a PR or a local match. The fastest local match is labeled separately. Compare shows recorded watts relative to the capacity curve when available. This can highlight segments previously ridden below your best effort. It never changes the KOM or official PR. Import updates only matched rows. Use a fresh export after changing a segment.

This is an approximate regional GPS matcher. It checks a 20 m endpoint neighborhood, direction, traveled distance and shape in order. It skips traces shorter than 100 m and matches under five seconds. Time gaps over ten seconds or abrupt GPS jumps split rides. The fastest match gets average power only for complete one-second records. Parallel paths, stops, sparse traces and duplicate files can skew results. No known effort does not prove a route is new. Outputs include identifying segment fields, elapsed time, match count and optional watts, with no workout tracks, dates or filenames. Keep all exports private.

## Start from gravel roads without an account

In **Explore roads & segment traces**, select **Gravel search** and zoom until the view is no more than 20 km in either dimension. Load visible roads to request only explicit gravel, fine gravel, pebblestone and compacted tags. **Browse gravel roads** lists individual OSM ways. Filter by name or minimum length and sort by length, distance from North Loop to the mapped start, or straightness (endpoint separation divided by mapped length). Straightness says nothing about crossings or access.

Inspect a road to highlight it, see its OSM page and get a command for importing starred segments. The command prints JSON. Redirect it to a private file to import it. Strava matches are independent of the selected OSM way. Confirm overlap and direction. A draft can be created without Strava. Enter the grade and use a blank KOM until verified.

The wider search intentionally lacks neighboring paved and restricted roads. Matching and route planning therefore require switching back to the full smaller-area request or loading complete local geometry. A local extract should include all nearby roads and their node IDs, not just gravel ways.

## Maintain a target list

Paste a segment URL or numeric ID and use whole seconds, m:ss or h:mm:ss for KOM and personal times. Optional fields include rider count, the day the KOM was checked and private notes. Use **Priority** for high-interest efforts. Active excludes **Held** and **Skip** entries while preserving them for later. Show All to recover them. These labels are manual. The app does not infer ownership from a personal record.

In **Filter & sort targets**, search notes, name or ID. Select **Needs group** to isolate efforts where only the modeled group scenario fits the rider curve. Sort by proximity, length, rider count or relative PR gap. Missing values follow known ones. CSV includes the status and record-check date but excludes private notes.

## Review curve coverage and early-season scenarios

Open **Power curve & gravel conditions**. Imported, manually changed and example watts are labeled separately. Older saved curves without a source history are marked unverified. The plot places each visible target at its required watts and record-minus-one-second duration. Extremely high demands are clipped to the top of the chart. Hover for the value.

Choose firmer or looser gravel to rerank the list without editing your saved bike. The available-power percentage lets you test scenarios such as 90% of measured peak power. It does not estimate fatigue. The comparison dialog varies rolling resistance around your current selection. Reset restores the active bike coefficient and 100% power. Scenario settings are temporary and included in ranking CSV reports.

## Wider offline search with a regional extract

Download a regional file such as [Minnesota from Geofabrik](https://download.geofabrik.de/north-america/us/minnesota.html). Keep it outside the repository. Install [pyosmium](https://docs.osmcode.org/pyosmium/latest/) in your local virtual environment. The following commands assume you named the file minnesota-latest.osm.pbf and saved it in Downloads.

```sh
.venv/bin/python -m pip install osmium
.venv/bin/python osm_extract.py ~/Downloads/minnesota-latest.osm.pbf --km 40 --gravel-only > scouting.json
.venv/bin/python osm_extract.py ~/Downloads/minnesota-latest.osm.pbf --lat 45.03 --lon -93.77 --km 5 > roads.json
```

Open either output with **Open OSM JSON**. The first example searches a box extending about 40 km in each direction from North Loop. The second shows how to prepare a detailed layer around a different center. Substitute the center of your chosen area. The command reads the regional file locally and can require significant memory for its node index. It preserves whole intersecting ways, so some geometry extends outside the requested box. Ways missing coordinates are skipped. Lower the half-width if the output exceeds 25 MB or the browser's matcher reports too many edges. No map tiles are bundled.

Only use the gravel-only layer for discovery. Load a smaller full extract for surface classification and ride planning. These layers are OSM-derived data under ODbL. Keep the attribution and review the [license](https://www.openstreetmap.org/copyright) before redistributing.

## Terrain and results lists

**Terrain & competition** defaults to an absolute grade within 1%, with steeper exceptions for known fields of 25 riders or fewer. Change these cutoffs or select Flat only or All terrain. The same grade limit checks total gain when present (10 m/km at 1%). Continuous GPX elevations also flag rises over 3% across 250 m ending at a recorded sample. Noise can inflate gain, and sparse or missing elevation can hide ramps. Small fields follow ordinary candidates in the shortlist and forecast comparison. Rider count alone does not indicate record difficulty.

**Match KOM & top-ten lists** accepts copied segment links or one ID per line. Import the corresponding segments first. Paste the held list as Held and the top-ten list as Priority. Only matched personal entries change, after confirmation. Priority preserves Held and Skip. Unmatched IDs are listed for later lookup. Use All terrain, All statuses and Fit results to inspect mapped records.

## Custom power durations

Import a JSON object with format `scout-power-1`, a name, optional massKg, and parallel arrays seconds, watts and sources. Use increasing whole seconds from 1 to 28800, nonincreasing positive watts and source labels Imported, Manual or Estimated. A custom curve replaces the previous curve after review. The app interpolates watts on log time only between supplied points. Uncovered durations stay unranked. Existing segments and bikes are preserved. Keep a backup when switching between seasonal and lifetime curves.

## Travel and surface filters

Open **Start location, trips & gravel**. North Loop is the initial starting point. For another city, use **Look up city** and select a result. The optional [Open-Meteo geocoder](https://open-meteo.com/en/docs/geocoding-api) sends the search text to Open-Meteo and uses GeoNames data. To work offline enter a name and decimal coordinates, or pan the map and select **Use center as start**. Locations and the active selection are stored in this browser and included in private backups.

Changing starts resets the radius to 80 km and clears wind and forecast data. It also updates the map, distance plot, nearby sort, weather target and suggested local Strava command. Save that command's JSON output to a new private file and import it. Searches require your own Strava API setup. A different starting point does not fetch segments automatically. Ranking CSV now uses `km_from_start` and includes the start label. Review exports for personal details before sharing.

For a trip choose **I-35 to Duluth**, **Duluth + North Shore** or **Load drive GPX**. Minnesota presets stay anchored in Minneapolis. A custom route can start elsewhere. Use one continuous route or track segment up to 1,000 km and 20,000 points. A purple line shows the drive. The corridor replaces the radius. **Closest to drive** sorts by the approximate perpendicular distance from each start to the nearest part of the line. Road discovery uses the first point of each mapped way. These are rough geographic filters. They cannot estimate driving time, lake crossings or legal access. The drive GPX stays in memory until reload. Optional maps and weather requests may reveal the area viewed.

Under **Rider & bikes**, enter tire model, measured width, tubeless setup, front and rear PSI and optional rider height. Unknown pressures can stay blank. These are setup notes. Each saved bike has its own rolling coefficient and drag settings. Mark gravel condition under **Edit**. **Smooth first** prioritizes marked starts within terrain groups when sorting by reserve. **Smooth only** hides unconfirmed starts. In road discovery the closest proxies are fine gravel and compacted tags. Check actual conditions. Use **Firmer** to explore a lower rolling coefficient.

## Private records

Use **My records → Import private JSON**. A starter file has `format` set to `scout-kit-1`, a validated backup `profile`, and a `records` array. Each record contains `name`, `km`, `seconds`, `elev` (displayed meters) and `date` (YYYY-MM-DD). The first prompt merges records by name and distance. The second independently offers the rider profile and bike. Existing segments stay intact. Back up first if you already customized your power curve.

**Review possible matches** searches your saved segments across all locations. Matching requires a unique record with the same name ignoring case and extra spaces, within 10 meters of the listed distance. Check the original segment before marking Held. Matching cannot identify a current leaderboard, recover missing coordinates or infer grade from the displayed elevation. Use the ID-based list tool for confirmed links. Keep the private kit and backups outside the public web directory.

## Competition and threshold comparisons

Under **Terrain & competition**, enter a rider cap to hide known fields above the limit. Unknown counts remain visible without qualifying for a small-field exception. Comma-separated exclusions match substrings in names and notes without regard to case. **Add Twin Cities exclusions** appends local examples. Clear the fields to remove these session filters.

Under **Rider & bikes**, optionally enter mFTP in watts and FRC in kJ together. Pmax in watts and time to exhaustion (TTE) in seconds are optional. **Compare** displays a rough threshold estimate of mFTP + 1000 × FRC / target seconds, capped by Pmax if provided. Work above mFTP assumes a constant demand. It misses surges, recovery and alternating pulls. Beyond TTE, interpret the estimate with particular caution. This approximation does not reproduce a proprietary power model. Ranking and finish times continue to use your power curve. Private cycling backups include these fields.

## Running targets

Open **Running** on the cycling page. Running starts at the active cycling location until you select a running start. Under **Find a starting point**, search by city or postal code, or save a named latitude and longitude offline. Lookup sends the search text to Open-Meteo. Choose the right region in the results, then adjust the radius. For example, search for Charlotte and select North Carolina. The same controls work for other destinations.

Running remembers the chosen coordinates and up to 100 additional starts in this browser. These preferences are separate from the runs export. Cycling starts are available read-only in Running. Forgetting a running start keeps saved runs. Tokyo, Osaka and Kyoto are optional examples. The seven examples are illustrative, with unverified distances, grades and coordinates. They have no live records or IDs. **Use example** opens an editable copy. Verify the route and enter a current record before relying on the comparison. You can add other runs manually anywhere. Map links send start coordinates to OpenStreetMap when opened.

Mark saved runs **Road**, **Trail** or **Unknown**. Choose Trail to narrow the list and optionally set a separate level-ground reference pace for similar trail conditions. Older entries remain Unknown until edited. The general pace is used when the trail reference is blank.

Enter a reference pace in minutes and seconds per kilometer. The display toggle converts results to minutes per mile. To beat a record by one second, target seconds per km equal (record seconds − 1) / km. The flat equivalent divides target pace by 1 + 0.033 × uphill grade in percentage points or 1 + 0.015 × signed downhill grade. These are illustrative assumptions. Steeper than ±8% or missing a record leaves a run unranked. Reserve is 100 × (1 − reference pace / equivalent pace). A positive result suggests a feasible target if your reference is sustainable for that distance.

**Export runs** and **Restore runs** use a separate private JSON file. Cycling exports, record matching, weather and Strava discovery remain cycling-only. Switching sports does not convert or overwrite cycling targets. Use the same local server address for both pages so browser storage is shared.

## Top 10 results and tire setups

Open **Top 10 results** on the cycling page. Paste text with one result per line, optionally including the header.

```text
Sport | Rank | Segment | km | Elev m | Time | Date
Ride | 2 | Example road | 1.50 | 6 | 2:04 | 2025-01-01
Run | 3 | Example path | 1.20 | 5 | 5:30 | 2025-01-02
```

Use Ride, Run or Virtual Ride, ranks 2–10 and m:ss or h:mm:ss. Use the displayed elevation and elapsed effort time. Import replaces this list after validation. Private cycling backups include the list. Cycling and running look for a unique result of the same sport by name and distance within 10 m. Check the match before relying on it. For cycling, filter to **Second place** and sort by **Seconds to win** or **Percent to cut**. The table uses the selected KOM or QOM across all saved locations, even for segments outside the current map radius. Behind shows seconds to tie. To win includes one additional second. Percent to cut divides the required improvement by your listed time. Faster listed times are flagged for verification. Missing or ambiguous matches do not receive a gap. A placement alone does not supply a current record, surface, grade, location or Strava ID. Virtual results remain available only in the list.

In **Rider & bikes** choose the Schwalbe 35 mm gravel or Continental GP5000 30 mm road preset. Both set tubeless, clear pressures and leave coefficients unchanged. Enter rolling coefficients separately for road and gravel. Older setups retain the road default of 0.005. Edit any field, give each setup a distinct name and select **Save as a separate bike or tire setup** to preserve the previous configuration. Switch setups with the Bike selector.

## Recent additions

- **Screenshot Top 10 parser & Strava policy note (`web/assess.js`)**: Optional **Screenshot Top 10 parser** uses a user-configured OpenAI-compatible vision `/chat/completions` endpoint strictly for user-uploaded screenshots (use a keyless endpoint or a proxy that holds credentials server-side). Explore Segments and sending Strava API data to LLMs are intentionally omitted to align with Strava's 2026 API policy (Section 5.3).
- **Top 10 target mode, paste-to-parse & screenshot extraction (`web/model.js`, `web/running.js`, `web/assess.js`)**: Switch either Cycling or Running between **Record (KOM/QOM/CR)** and **Top 10 cutoff**. Defaults to `top10` on Running and `record` on Cycling. Paste ranks 1–10 offline or upload a Strava leaderboard screenshot (client-side via your configured OpenAI-compatible vision `/chat/completions` endpoint, use a keyless endpoint or a proxy that holds credentials server-side, zero scraping) to preview and explicitly apply the #10 cutoff without silently overwriting existing records.
- **Effort classification & manual override**: Tag segments as `unknown`, `incidental`, `workout`, `dedicated`, or `race`, with an optional manual opportunity override flag (preserved in backups and CSV exports).
- **40 km State TT training value & 30-minute pair minimum**: `trainingValue(s)` scores 0–100 peaking at 20–45 km flat road segments independently of KOM/QOM attainability. The two-rider minimum duration default is now 30 minutes.
- **Approach & travel logistics**: Optional per-segment `approach` metadata (`walk`, `run`, `bike`, `transit`, `rideshare`, `drive`, travel time in minutes, independent warm-up km, fatigue notes, return logistics), filterable and sortable (`Fastest approach`) without altering athletic reserve.
- **Trail running terrain types & Otso Warakin tire presets**: Running supports `paved`, `gravel`, `smooth dirt`, `technical trail`, and `stairs` filtering. **Rider & bikes** includes configurable presets for Gravel (Schwalbe 35 mm, ~60 psi), Road (Continental GP5000 30 mm, ~70 psi), and State TT placeholder (28F/30R).
- **RideWithGPS / GPX route-to-segment matcher (`web/route-match.js`)**: Paste a public RideWithGPS route URL (or upload a GPX file offline for private/CORS-blocked routes) to find saved segments along the route with direction-aware end-point checks, `kmIntoRoute` and Fresh/Mid/Late fatigue buckets, interruption counts, and a **Worth trying** flag — sorted by route order or best opportunity.
- **Temperature-adjusted air density & `power.py` pause handling**: Aero drag computes dry-air density `101325 / (287.058 * (tempC + 273.15))` clamped to `-30..50 °C` (defaulting to `1.225 kg/m³`). `power.py` deduplicates repeated timestamps and adds elapsed-time `interrupted: True` fallbacks for gap-broken durations so 4h+ rides are preserved.

## Check events before a ride

Open **Match RideWithGPS route / GPX**, load a route, then expand **Plan pacing and check events and closures**. Enter your first leg’s moving speed. Leave departure blank for an elapsed-only plan. Add a departure in your device time zone to check event conflicts and see local arrival times.

Use **Add checkpoint** to change pace or plan a stop. The first checkpoint defaults to halfway. Set the distance from the start, stop duration in minutes and speed for the next leg. Keep checkpoints in increasing distance order. Enter zero minutes for a speed change alone. Loading a different route or reloading the page clears checkpoints.

Enter an optional elapsed goal in minutes to see the time margin and the moving speed needed on the last leg, rounded up to the next tenth of a km/h. This assumes you follow the earlier legs and stops as planned. Checkpoint times and finish estimates work offline without event data.

### Check progress during a ride

When stopped, open **Check progress during a ride**. Select a checkpoint or enter kilometres from the start of the loaded route. Enter elapsed time including stops as hours and minutes or hours, minutes and seconds. For example, `2:05` means two hours and five minutes. At a planned stop, use the arrival time or select **Leaving now** and enter the departure time to avoid counting the stop twice.

The projected finish assumes you resume the planned speeds and keep the remaining stops. The required speed is the average moving speed over the rest of the route after subtracting those stops from your goal time. Neither calculation needs a calendar date or GPS.

If a departure and events are loaded, the progress panel shifts arrival estimates and checks the remaining route against those events locally. The original schedule, departure comparisons and exported ride sheets remain unchanged. Use **Clear progress** to remove the readings. Applying another pacing file or loading another route also clears them.

### Reuse a pacing plan without dates

Choose **Save pacing JSON** to download a local file with your initial speed, elapsed goal, checkpoint distances, stops and next-leg speeds. It leaves out departure dates and times, coordinates, city and event details, free-text names, file names and API keys. A track fingerprint lets the app compare the ordered points locally. Someone with a copy of the same route could recognize it, so keep the file private.

Load the same route and choose **Reopen pacing JSON**. Review the summary before choosing **Apply pacing** or **Cancel**. Applying replaces the pacing settings and clears checkpoint names. It keeps the departure currently entered on the page. Renaming a GPX is fine. Reversing, editing or resampling the track may prevent a match. If the browser lacks Web Crypto, serve the app on localhost or HTTPS.

### Print or save a ride sheet

With a route loaded, open **Preview, print or save ride sheet**. Add optional distance checks every 10, 20, 25 or 50 km. The sheet lists each stop and restart separately and places event warnings in ride order. Save standalone HTML for an offline copy or use **Print / PDF**. No event search is required.

- **Elapsed only** is the default. The sheet uses a generic title and numbered checkpoints. It excludes dates, clock times, city and event names, custom labels and the route file name. It retains distances, speeds, elapsed times and anonymous warnings. Review these before sharing.
- **Personal** requires a departure and adds your title, checkpoint names, event names, local times, dates and search status. Keep this version private. Closing the preview or changing routes resets the mode.

Both versions are built locally without the track, credentials or stored rider profile. Disable print headers and footers to avoid adding a browser address and print date. The optional Ticketmaster search separately sends the city and a date range to the provider. Use manual entries for a fully offline event check.

### Event search

The initial settings flag passes within 500 m from one hour before an event until one hour after it ends. Change the time on the same day to compare departures without another search.

- **Search a city** with a personal [Ticketmaster Discovery API key](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/). The browser sends the key, city, date window and paging parameters directly to Ticketmaster. The search covers event starts from the previous UTC day through two days after the selected date, up to 1,000 listings. Changing the city, date or route replaces the search. The app does not save the key or include it in backups.
- **Add events manually** without a key or network connection. Use the venue or a road closure point and enter the affected times. For a parade or race, add each relevant crossing separately. Manual entries remain until cleared or reloaded.

### Compare departure times

After loading events, choose **Compare starts** to check departures at 15-minute intervals up to one, two, four or six hours either side of your planned start. Only departures on the selected local date are shown. Finish estimates can cross midnight. The table counts each pass separately, so a venue on both legs of an out-and-back can appear twice.

If another time reduces the number of flagged passes, the suggested start minimizes that count and then the change to your schedule. Equally close options favor the earlier start. Select the suggested time or any other departure to update the ride. Comparisons reuse the loaded events locally without additional network requests.

The check estimates the nearest point during each overlapping pass, including return legs. Matching uses local route geometry, each leg’s speed and time spent at checkpoints. A conflict can occur while you are stopped. Missing end times use a three-hour estimate. Listings without start times or coordinates are skipped. A venue radius cannot predict specific road closures. Always check local traffic notices, especially for unticketed events and rides spanning multiple cities or days.

## Compare late-ride targets

After matching a GPX or RideWithGPS route, adjust **Est. kJ/km** and **Fatigue penalty**. Full model uses your durability curve. Half penalty turns a modeled 20% loss into 10%. Fresh legs removes that loss. The estimate uses distance from the route start and does not account for work before the route. Set kJ/km to zero for a fresh comparison.

**Margin** is available watts after fatigue minus estimated demand. **Go** includes zero. **Close calls** includes both small deficits and small surpluses within the selected range. **Above margin** requires a surplus strictly larger than that range. For example, a 12 W surplus passes Go but remains a close call at ±20 W. The range is a planning assumption, not a calibrated confidence interval. Classification uses unrounded values.

Route preferences stay in local browser storage. Reset restores full fatigue and a ±20 W range. The target sheet and CSV include the scenario and margin so you can compare different assumptions without changing your rider profile.

## Android Installable App & Offline Ride Mode

Open `ride.html` (or choose **Ride Mode ↗** from the planner header) for a single-column, high-contrast mobile view designed for offline checks at stops without calendar dates, location permissions, or sign-in.

- **Install on Android:** Serve `web/` over HTTPS (or `http://127.0.0.1:8080` for local testing). Open `ride.html` in Chrome or Edge on Android, open the browser menu, and choose **Add to Home screen** or **Install app**. The manifest and service worker use relative paths (`./`), so self-hosting under a subdirectory works without changing the source.
- **Prepare for offline use:** Under **Prepare for offline use**, load a local `.gpx` file and optional `scout-pacing-1` JSON (verified locally via SHA-256 track fingerprint). Tap **Save on device** to store only the selected route and validated pacing settings in an isolated IndexedDB store (`gravel-scout-offline-ride-v1`), separate from `web/storage.js` backups. Use **Forget ride** to clear both the saved ride and any optional recovery entry.
- **Allowlist-only Service Worker (`web/sw.js`):** Caches only an explicit list of static Ride Mode app-shell files. Never blanket-caches API responses, keys, OAuth requests, location data, model requests, event queries, or private GPX/JSON files. Updates wait in the background instead of force-reloading an active ride.
- **Progress & privacy:** Actual ride progress stays in memory by default. An opt-in toggle saves progress on the device for crash recovery and clears it immediately when unchecked. Ride Mode displays an explicit warning whenever event data is unavailable or stale offline and never implies a route is clear without verified closures.

### How Ride Mode measures pace

**Finish target** includes every planned stop. Ride Mode subtracts the full stop budget from the target to calculate a steady moving pace. It compares the projected finish at that pace with the target. **Leg schedule** uses the speeds you chose for each leg. **Current moving pace** uses distance actually ridden and estimated time moving. Only the displayed required speed rounds up to a tenth of a km/h.

- On a 60 km route with a three-hour target and one 15-minute stop, arriving at km 20 after 1:10 and leaving after 1:25 both require 25.26 km/h (displayed as 25.3). Adding another five-minute stop raises the requirement to 26.67 km/h.
- On an 80 km route with a 2:40 target and five minutes of stops remaining, km 40 at 1:18 is 30 seconds behind the steady target. The finish projections are 2:40:30 at target pace, 2:41:00 at current moving pace with no prior stops, and 2:43:00 at a selected 30 km/h leg speed. The last schedule puts you two minutes ahead at km 40.

Enter elapsed time and route position together while stopped. At a checkpoint, enter planned minutes spent so far or select **Leaving now** when the full stop is complete. Enter excess stop time under unplanned stops. Earlier planned stops are assumed taken. For a detour, set your actual odometer distance and extra distance still ahead separately. Changing route position clears those overrides. Without a finish target the app shows the original leg schedule.

The [portable pacing module](web/pace/pace.js) uses metres and seconds. Its [synthetic test vectors](web/pace/pace.vectors.json) can be reused in a separate device implementation. No Garmin SDK or device access is required.

### Private Android setup over USB

1. On a trusted computer, install [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools). Connect one Android phone by USB, enable USB debugging and authorize only that computer.
2. From the repository root run `python3 ride_server.py --usb`. This serves static web assets on the computer's loopback address and forwards port 8741 over USB. No public deployment or Wi-Fi listener is needed.
3. Open **http://localhost:8741/ride.html** in Chrome on the phone. Use **Install Ride Mode** if offered or the browser's home screen option. Use the same browser, hostname and port on future visits to keep the same local storage.
4. Select your GPX and optional pacing file **on the phone**. Nothing is synced from the desktop planner. Tap **Save on device**. Wait for **Ready offline**. The check verifies the app cache and the saved ride. It does not verify route access, closures or event schedules.
5. Press Ctrl+C to stop the server and remove the forwarding rule. Disconnect USB and disable USB debugging. Enable airplane mode, close and reopen Ride Mode and verify your route and pacing before leaving. Keep the GPX separately in case Android clears browser storage.

If app files are missing, reconnect to the original server and tap **Repair**. That button restores missing static files only. To recover a missing ride, import your GPX again. If an update is waiting, save your progress before reloading.

Without `adb`, run `python3 ride_server.py` and use [Chrome DevTools USB port forwarding](https://developer.chrome.com/docs/devtools/remote-debugging/local-server) from phone port 8741 to `127.0.0.1:8741`. Remove the forwarding rule in DevTools when finished. Existing HTTPS installations can use the same offline checks without USB.

### Import TrainingPeaks events (.ics / tp-events.json)

Under **Match RideWithGPS route / GPX**, expand **Import TrainingPeaks events (.ics / tp-events.json)** to load a TrainingPeaks calendar export (`.ics`) or a `tp-events.json` file generated by `trainingpeaks-auto-scheduler`'s `export-events` command.

- All-day `VEVENT` entries are preserved along with timed events (RFC 5545 line unfolding and escaping are handled in the browser).
- Events containing a `https://ridewithgps.com/routes/<id>` link show a **Load route** button that fetches the route and runs the existing segment matcher.
- Events without a route link show **Find route** with a copy-ready web search link (`"<Event Title>" <year> ridewithgps OR gpx`), an offline GPX upload fallback, and an in-browser match list for pasted RideWithGPS links.
- Ranking uses shared title, location and year words without model calls. Opening the search link shares the displayed query with DuckDuckGo. Loading a route contacts RideWithGPS. Clear removes imported events and candidate notes from the panel.

### Daily morning digest & optional segment starring (`daily_digest.py`)

`daily_digest.py` runs a purely deterministic morning briefing using only the Python standard library and existing local repo helpers. It makes zero LLM calls and never sends Strava API data to any model.

```bash
# Dry-run preview (no Strava writes, no SMTP required)
python3 daily_digest.py \
  --segments segments.json \
  --events tp-events.json \
  --out-txt digest.txt \
  --out-html digest.html
```

- **Segments of the day**: Loads local segments from JSON or CSV, optionally fetches wind and temperature from Open-Meteo with `--weather --lat LAT --lon LON` (network lookup disabled by default), infers segment bearing from encoded polylines when available, and deterministically ranks the top `--top` (default `3`) picks favoring flat-friendly grades and tailwinds with clear explanation strings.
- **Event highlights**: Optionally loads `tp-events.json` or a TrainingPeaks `.ics` export to highlight today's and upcoming events along with any linked RideWithGPS route URLs.
- **Manual-star safety (`--star`, `--unstar-previous`)**: Auto-starring is **off (dry-run) by default**. When enabled, it calls `PUT /api/v3/segments/{id}/starred` using `STRAVA_ACCESS_TOKEN` (requires `profile:write` scope). A local state file (`.scout_starred_state.json` by default) records **only** the segment IDs starred by this script after checking their previous status. Existing manual stars are skipped. Use a separate state file per account. A later manual re-star cannot be distinguished from a managed star. Strava's Routes API is read-only and cannot auto-star routes.
- **Email delivery (`--send-email`)**: Builds a plaintext + HTML MIME digest and sends via SMTP configured exclusively through environment variables (`SCOUT_SMTP_HOST`, `SCOUT_SMTP_PORT`, `SCOUT_SMTP_USER`, `SCOUT_SMTP_PASS`, `SCOUT_EMAIL_FROM`, `SCOUT_EMAIL_TO`). Tokens and SMTP passwords are never hardcoded and are redacted on errors.
- **GitHub Actions template (`.github/workflows/daily-digest.yml`)**: Uses `actions/checkout@v7` and `actions/setup-python@v7` with `permissions: contents: read` and `workflow_dispatch` enabled. The schedule stays commented out. Without a `SCOUT_SEGMENTS_JSON` secret the job checks only a synthetic dry run. Keep private data local. For a hosted run with non-sensitive fixtures, use JSON secrets `SCOUT_SEGMENTS_JSON` and optionally `SCOUT_EVENTS_JSON`. Reports are never uploaded. Use the local CLI for managed unstars because runners have no persistent state.
