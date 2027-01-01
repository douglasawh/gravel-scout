# Gravel Scout for Edge 1050

Experimental Connect IQ data field for the [Edge 1050](https://developer.garmin.com/connect-iq/device-reference/edge1050/). This is a source prototype. It has not been compiled with Garmin's SDK or tested on a physical Edge. Do not rely on it for navigation.

## Try the browser preview

From the repository root, run `python3 garmin/build.py` with Python 3.10 or newer. Open `garmin/bin/Edge1050-preview.html` in a browser. No server, login, network or device is needed. The preview embeds the existing JavaScript pacing module and uses synthetic examples. It shows one example field in green and extra values for comparison. Garmin controls the actual layout of a [SimpleDataField](https://developer.garmin.com/connect-iq/api-docs/Toybox/WatchUi/SimpleDataField.html).

## Configure a plan

The prototype uses manual settings. No calendar, route upload, account link, Strava data, phone pairing code or network permission is involved. The course and the recorded activity must start together. Use a course with the intended finish as its destination.

| Setting | Example | Meaning |
| --- | ---: | --- |
| Original course length | 80000 | Metres in the plan before any detour |
| Finish target | 160 | Total minutes including stops |
| Total planned stops | 5 | Minutes reserved across the ride |
| Count paused time | Off | Optional credit against that reserve |
| Display | Need km/h | Choose one value for the data field |

The example at km 40 with 78 minutes elapsed, 78 timer minutes and 40 km remaining gives **31.2 km/h**. The delta is 30 seconds behind, projected finish at target pace is 2:40:30, and projected finish at timer pace is 2:41:00. Times are elapsed durations. Negative delta means ahead.

### What the Edge can measure

The field reads [Activity.Info](https://developer.garmin.com/connect-iq/api-docs/Toybox/Activity/Info.html). It uses navigation distance to destination separately from recorded distance. If navigation is missing, the field shows **No route**. A zero distance prompts **At end?** because navigation ending alone cannot confirm that the rider finished. Rerouting to a different destination changes the meaning of every projection.

Elapsed time includes stops. Timer time is an approximation for moving time. If the timer runs while stopped, the timer-pace projection includes that delay. With pause credit off, all planned stop minutes stay reserved. With it on, the field deducts the difference between elapsed time and timer time from planned stops, down to zero. Auto-pause, traffic lights and unplanned pauses can consume the reserve. Enable credit only when that matches how you pause the timer. The field cannot infer which checkpoint you visited.

## Native build and tests

Use a [Garmin Connect IQ SDK](https://developer.garmin.com/connect-iq/sdk/) installation with the `edge1050` device profile. Put its bin directory on PATH. Keep the developer signing key outside the checkout. Do not upload or commit it.

1. Run `python3 garmin/build.py --test --key /path/to/developer_key.der` to build the test binary.
2. Start the Connect IQ simulator with `connectiq` and run `monkeydo garmin/bin/ScoutTests.prg edge1050 -t` using the SDK's test mode.
3. Build the regular field with `python3 garmin/build.py --key /path/to/developer_key.der`. Run `monkeydo garmin/bin/Scout.prg edge1050` for a simulator session.
4. Before field use, verify setting changes, course cancellation, detours, auto-pause, a planned stop, missing telemetry and both narrow and full-width layouts. Test on a spare activity profile before using it on a ride.

The [shared cases](../web/pace/pace.vectors.json) generate Monkey C tests in `bin/generated`. Production builds omit test sources. The generator checks the field order, settings, resources and device target. It does not compile or run Monkey C without the SDK. The browser checks run separately with `python3 garmin/preview_smoke.py` after generating the preview and installing Playwright and Chromium. No signing key is needed for CI.
