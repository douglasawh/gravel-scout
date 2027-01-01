import { pace } from "./pace/pace.js";
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);

  let draftPoints = null;
  let draftTotalKm = 0;
  let draftTrack = "";
  let draftPacingValidated = false;

  let activeRide = null;
  let activeClock = null;
  // Actual progress stays strictly in memory by default.
  let loggedCheckpointKms = new Set();

  async function computeTrackId(points) {
    if (!globalThis.crypto?.subtle) {
      throw Error("Open Gravel Scout on HTTPS or localhost to verify pacing fingerprints.");
    }
    const coords = JSON.stringify(points.map((p) => [p.lat, p.lon]));
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(coords));
    return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
  }

  function setStorageBanner(kind, text) {
    const el = $("storageStatusBanner");
    el.className = "status-pill status-" + kind;
    el.textContent = text;
    el.dataset.savedAt = activeRide?.savedAt || "";
    window.dispatchEvent(new Event("ride-storage-change"));
  }

  function updateConnectionBanner() {
    const online = navigator.onLine;
    $("plannerLink").hidden = !online;
    $("connStatus").textContent = online
      ? "Online · manual elapsed mode"
      : "Offline · manual elapsed mode";
    const warn = $("eventWarningBanner");
    if (!online) {
      warn.textContent = "Event data unavailable offline · route clearance is not verified.";
    } else if (activeRide?.eventStatus === "stale") {
      warn.textContent = "Event data may be stale · verify closures and access locally before riding.";
    } else {
      warn.textContent = "Event data not verified in Ride Mode · never assume the route is clear without checking closures.";
    }
  }

  function addSplitRow(split = { km: "", minutes: 0, speed: 30 }) {
    const wrap = $("prepSplits");
    const row = document.createElement("div");
    row.className = "split-row";
    row.innerHTML =
      '<label>km<input type="number" step="any" min="0" class="sp-km"></label>' +
      '<label>stop min<input type="number" step="any" min="0" max="720" class="sp-min"></label>' +
      '<label>next km/h<input type="number" step="any" min="1" max="150" class="sp-spd"></label>' +
      '<button type="button" aria-label="Remove stop">×</button>';
    row.querySelector(".sp-km").value = split.km;
    row.querySelector(".sp-min").value = split.minutes;
    row.querySelector(".sp-spd").value = split.speed;
    row.querySelector("button").onclick = () => {
      draftPacingValidated = false;
      row.remove();
      updatePrepButton();
    };
    for (const input of row.querySelectorAll("input")) {
      input.oninput = () => {
        draftPacingValidated = false;
        updatePrepButton();
      };
    }
    wrap.append(row);
  }

  function readDraftSplits() {
    return Array.from($("prepSplits").children, (row) => ({
      km: row.querySelector(".sp-km").valueAsNumber,
      minutes: row.querySelector(".sp-min").valueAsNumber,
      speed: row.querySelector(".sp-spd").valueAsNumber,
    }));
  }

  function updatePrepButton() {
    $("prepSaveBtn").disabled = !(draftPoints && draftPoints.length >= 2 && draftTotalKm > 0);
  }

  function resetMetricOutputs() {
    $("rideHero").hidden = Boolean(activeRide);
    $("viewPacing").disabled = true;
    for (const id of ["outDelta", "outFinish", "outRemaining", "outRequired", "outNextCp"]) {
      $(id).textContent = "—";
      $(id).className = "metric-value";
    }
    $("outPlanSub").textContent = "Enter progress below";
    $("outPaceFinish").textContent = "At planned leg speeds";
    $("outStopsLeft").textContent = "—";
    $("outGoalStatus").textContent = activeRide?.pacing?.goal ? "Goal " + rideMetrics.formatDuration(activeRide.pacing.goal * 60000) : "No goal set";
    $("outNextCpSub").textContent = "—";
    $("missedCpNote").hidden = true;
    $("missedCpNote").textContent = "";
    $("rmError").hidden = true;
    $("rmError").textContent = "";
  }

  function renderPlanSummary() {
    if (!activeRide || !activeClock) {
      $("planSummaryCard").hidden = true;
      return;
    }
    $("planSummaryCard").hidden = false;
    const total = activeClock.legs.at(-1).end;
    const goal = activeRide.pacing.goal;
    $("planMeta").textContent =
      total.toFixed(2) +
      " km · " +
      rideMetrics.formatDuration(activeClock.elapsed) +
      " planned elapsed · " +
      rideMetrics.formatDuration(activeClock.stopped) +
      " planned stops" +
      (goal ? " · Goal " + rideMetrics.formatDuration(goal * 60000) : "");

    const list = $("planLegs");
    list.replaceChildren();
    activeClock.legs.forEach((leg, i, legs) => {
      const li = document.createElement("li");
      const label = i === legs.length - 1 ? "Finish" : "Checkpoint " + (i + 1);
      const stopMin = Math.round((leg.leave - leg.arrive) / 6000) / 10;
      li.textContent =
        leg.end.toFixed(2) +
        " km · " +
        label +
        " · arrive +" +
        rideMetrics.formatDuration(leg.arrive) +
        (stopMin > 0 ? " (stop " + stopMin + " min, leave +" + rideMetrics.formatDuration(leg.leave) + ")" : "") +
        " · leg " +
        leg.speed +
        " km/h";
      list.append(li);
    });
  }

  function populateCheckpointSelect() {
    const sel = $("rmAt");
    sel.replaceChildren(new Option("Custom distance", ""));
    if (!activeClock) return;
    activeClock.legs.forEach((leg, i, legs) => {
      const label = i === legs.length - 1 ? "Finish" : "Checkpoint " + (i + 1);
      sel.add(new Option(label + " · " + leg.end.toFixed(2) + " km", String(leg.end)));
    });
  }

  function showActiveRide(ride) {
    activeRide = ride;
    if (!ride) {
      activeClock = null;
      $("rideHero").hidden = false;
      loggedCheckpointKms.clear();
      $("rideRouteTitle").textContent = "No ride prepared";
      $("emptyRideState").hidden = false;
      $("metricsGrid").hidden = true;
      $("progressSection").hidden = true;
      $("forgetRideBtn").hidden = true;
      $("preparePanel").open = true;
      $("offRouteBanner").hidden = true;
      renderPlanSummary();
      updateConnectionBanner();
      return;
    }
    try {
      activeClock = rideEvents.rideClock(ride.totalKm, ride.pacing.speed, ride.pacing.splits);
    } catch (err) {
      activeRide = null;
      activeClock = null;
      setStorageBanner("incomplete", "Saved ride pacing is invalid: " + err.message);
      return;
    }
    $("rideRouteTitle").textContent = ride.routeName + " · " + ride.totalKm.toFixed(1) + " km";
    $("emptyRideState").hidden = true;
    $("metricsGrid").hidden = false;
    $("progressSection").hidden = false;
    $("forgetRideBtn").hidden = false;
    $("preparePanel").open = false;
    populateCheckpointSelect();
    renderPlanSummary();
    resetMetricOutputs();
    updateConnectionBanner();
  }

  function currentProgressPayload() {
    return {
      km: $("rmKm").value,
      time: $("rmTime").value,
      leaving: $("rmLeaving").checked,
      spent: $("rmSpent").value,
      ridden: $("rmRidden").value,
      extra: $("rmExtra").value,
      unplanned: $("rmUnplanned").value,
      offRoute: $("rmOffRoute").checked,
      loggedCheckpointKms: Array.from(loggedCheckpointKms),
    };
  }

  function persistRecoveryIfOptedIn() {
    if (!$("rmKeepRecovery").checked) return;
    offlineRideStore.saveRecoveryProgress(currentProgressPayload()).catch(() => {
      // Keep running in memory if storage write fails.
    });
  }

  function refreshMetrics() {
    if (!activeRide || !activeClock) return;
    const kmRaw = $("rmKm").value;
    const timeRaw = $("rmTime").value;
    const offRoute = $("rmOffRoute").checked;
    $("offRouteBanner").hidden = !offRoute;

    const kmVal = Number(kmRaw);
    const hasStopHere =
      kmRaw !== "" &&
      Number.isFinite(kmVal) &&
      activeClock.legs.some((leg) => leg.end === kmVal && leg.leave > leg.arrive);
    $("rmStopWrap").hidden = !hasStopHere;
    if (!hasStopHere) $("rmLeaving").checked = false;
    $("rmSpentWrap").hidden = !hasStopHere || $("rmLeaving").checked;
    if ($("rmSpentWrap").hidden) $("rmSpent").value = "";

    if (!kmRaw || !timeRaw) {
      resetMetricOutputs();
      persistRecoveryIfOptedIn();
      return;
    }

    let result;
    try {
      const actualMs = rideEvents.parseElapsed(timeRaw);
      const unplanned = $("rmUnplanned").value === "" ? 0 : $("rmUnplanned").valueAsNumber;
      if (!$("rmUnplanned").validity.valid || unplanned * 60000 > actualMs) throw Error("Check unplanned stop minutes against elapsed time.");
      const optional = (id, fallback) => {
        const input = $(id);
        if (!input.validity.valid) throw Error("Check the distance and stop fields.");
        return input.value === "" ? fallback : input.valueAsNumber;
      };
      result = rideMetrics.evaluateRide(rideEvents, activeClock, {
        km: kmVal,
        riddenKm: optional("rmRidden", kmVal),
        extraKm: optional("rmExtra", 0),
        stopSpentMinutes: optional("rmSpent", 0),
        actualMs,
        leaving: $("rmLeaving").checked,
        goalMinutes: activeRide.pacing.goal,
        unplannedStopMinutes: Number.isFinite(unplanned) ? unplanned : 0,
        offRoute,
        loggedCheckpointKms: Array.from(loggedCheckpointKms),
      }, pace);
      if (activeClock.legs.slice(0, -1).some((leg) => Math.abs(leg.end - kmVal) < 1e-6)) {
        loggedCheckpointKms.add(kmVal);
      }
    } catch (err) {
      resetMetricOutputs();
      $("rmError").textContent = err.message;
      $("rmError").hidden = false;
      return;
    }

    $("rmError").hidden = true;
    $("rideHero").hidden = false;
    $("viewPacing").disabled = false;
    const target = result.target;
    const delta = target ? target.planDeltaS * 1000 : result.delta;
    const finish = target ? target.finishOnPlanS * 1000 : result.planFinish;
    const deltaEl = $("outDelta");
    $("deltaLabel").textContent = target ? "Finish target" : "Leg schedule";
    $("finishLabel").textContent = result.finished ? "Elapsed time" : target ? "At target pace" : "At leg speeds";
    deltaEl.textContent = rideMetrics.formatOffset(delta, " ahead", " behind");
    deltaEl.className = "metric-value " +
      (Math.round(Math.abs(delta) / 1000) === 0 ? "state-even" : delta < 0 ? "state-ahead" : "state-behind");
    $("outPlanSub").textContent = target
      ? "Leg schedule · " + rideMetrics.formatOffset(result.delta, " ahead", " behind") +
        " · finish " + rideMetrics.formatDuration(result.planFinish)
      : "Planned here +" + rideMetrics.formatDuration(result.planned);
    if (result.extraKm) $("outPlanSub").textContent = "Leg schedule excludes the detour.";
    $("outFinish").textContent = rideMetrics.formatDuration(finish);
    if (result.finished) {
      $("outPaceFinish").textContent = "Final elapsed time";
    } else if (result.paceFinish != null) {
      $("outPaceFinish").textContent =
        "At current moving pace: " + rideMetrics.formatDuration(result.paceFinish);
    } else {
      $("outPaceFinish").textContent = "No moving average yet";
    }

    $("outRemaining").textContent = result.remaining.toFixed(2) + " km";
    $("outStopsLeft").textContent =
      rideMetrics.formatDuration(result.stops) + " planned stop left";

    if (result.goal === null) {
      $("outRequired").textContent = "—";
      $("outGoalStatus").textContent = "No goal set";
    } else if (result.finished) {
      $("outRequired").textContent = "Done";
      $("outGoalStatus").textContent =
        "Goal · " + rideMetrics.formatOffset(delta, " to spare", " over");
    } else if (result.requiredExact === null) {
      $("outRequired").textContent = "None left";
      $("outGoalStatus").textContent = "No moving time left within goal";
    } else if (result.requiredExact > 150) {
      $("outRequired").textContent = ">150 km/h";
      $("outGoalStatus").textContent = "Exceeds planner range";
    } else {
      $("outRequired").textContent = result.requiredDisplay1.toFixed(1) + " km/h";
      $("outGoalStatus").textContent =
        result.requiredExact.toFixed(2) +
        " km/h exact · " +
        rideMetrics.formatOffset(delta, " under goal", " over goal");
    }

    if (result.finished) {
      $("outNextCp").textContent = "Finish";
      $("outNextCpSub").textContent = result.totalKm.toFixed(2) + " km complete";
    } else if (result.nextCheckpoint) {
      $("outNextCp").textContent = result.nextCheckpoint.km.toFixed(1) + " km";
      $("outNextCpSub").textContent =
        (result.extraKm ? "Original route ETA +" : "ETA +") +
        rideMetrics.formatDuration(result.nextCheckpoint.projectedArriveMs) +
        (result.nextCheckpoint.stopMinutes > 0
          ? " · " + Math.round(result.nextCheckpoint.stopMinutes) + " min stop"
          : " · pass-through");
    } else {
      $("outNextCp").textContent = "Finish";
      $("outNextCpSub").textContent = "Route km " + result.totalKm.toFixed(2);
    }

    if (result.missedCheckpoints.length) {
      $("missedCpNote").hidden = false;
      $("missedCpNote").textContent =
        "Passed unlogged checkpoint(s): " +
        result.missedCheckpoints.map((c) => "CP" + c.index + " (" + c.km.toFixed(1) + " km)").join(", ");
    } else {
      $("missedCpNote").hidden = true;
      $("missedCpNote").textContent = "";
    }

    persistRecoveryIfOptedIn();
  }

  function clearProgress(clearSavedRecovery = true) {
    loggedCheckpointKms.clear();
    $("rmAt").value = "";
    $("rmKm").value = "";
    $("rmTime").value = "";
    $("rmLeaving").checked = false;
    $("rmUnplanned").value = "0";
    for (const id of ["rmRidden", "rmExtra", "rmSpent"]) $(id).value = "";
    $("rmDetour").open = false;
    $("rmSpentWrap").hidden = true;
    $("rmOffRoute").checked = false;
    $("rmStopWrap").hidden = true;
    $("offRouteBanner").hidden = true;
    resetMetricOutputs();
    if (clearSavedRecovery) {
      offlineRideStore.clearRecoveryProgress().catch(() => {});
    }
  }

  $("rmAt").onchange = (e) => {
    $("rmKm").value = e.target.value;
    $("rmLeaving").checked = false;
    $("rmSpent").value = "";
    $("rmRidden").value = "";
    $("rmExtra").value = "";
    refreshMetrics();
  };
  $("rmKm").oninput = () => {
    $("rmAt").value = "";
    $("rmLeaving").checked = false;
    $("rmSpent").value = "";
    $("rmRidden").value = "";
    $("rmExtra").value = "";
    refreshMetrics();
  };
  $("rmTime").oninput = refreshMetrics;
  $("rmLeaving").onchange = refreshMetrics;
  for (const id of ["rmUnplanned", "rmRidden", "rmExtra", "rmSpent"]) $(id).oninput = refreshMetrics;
  $("rmOffRoute").onchange = refreshMetrics;

  $("rmKeepRecovery").onchange = async (e) => {
    if (e.target.checked) {
      persistRecoveryIfOptedIn();
    } else {
      await offlineRideStore.clearRecoveryProgress().catch(() => {});
    }
  };

  $("viewPacing").onclick = () => {
    $("rideHero").focus({preventScroll: true});
    const target = $("rmOffRoute").checked ? $("offRouteBanner") : $("rideHero");
    target.scrollIntoView({block: "start"});
  };
  $("rmClearBtn").onclick = () => clearProgress(true);

  $("prepAddSplit").onclick = () => {
    draftPacingValidated = false;
    const defaultKm = draftTotalKm > 0 ? Math.round(draftTotalKm * 500) / 1000 : "";
    addSplitRow({ km: defaultKm, minutes: 0, speed: $("prepSpeed").valueAsNumber || 30 });
    updatePrepButton();
  };

  $("prepSpeed").oninput = () => {
    draftPacingValidated = false;
    updatePrepButton();
  };
  $("prepGoal").oninput = () => {
    draftPacingValidated = false;
    updatePrepButton();
  };

  $("prepGpx").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    draftPacingValidated = false;
    try {
      const xml = await file.text();
      const points = parseGpxPoints(xml);
      const cum = routeCumulativeKm(points);
      const totalKm = cum.at(-1);
      if (!(totalKm > 0)) throw Error("GPX track has zero distance.");
      draftPoints = points;
      draftTotalKm = totalKm;
      try {
        draftTrack = await computeTrackId(points);
      } catch {
        draftTrack = "";
      }
      if (!$("prepName").value.trim()) {
        $("prepName").value = file.name.replace(/\.gpx$/i, "").slice(0, 120) || "Prepared route";
      }
      $("prepStatus").textContent =
        "Loaded GPX · " + totalKm.toFixed(2) + " km · " + points.length + " track points.";
    } catch (err) {
      draftPoints = null;
      draftTotalKm = 0;
      draftTrack = "";
      $("prepStatus").textContent = "Could not load GPX: " + err.message;
    }
    updatePrepButton();
  };

  $("prepPacing").onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (!draftPoints || !draftTotalKm) {
      $("prepStatus").textContent = "Load the matching GPX file first before importing pacing JSON.";
      return;
    }
    try {
      if (file.size > 131072) throw Error("Choose a pacing file under 128 KiB.");
      if (!draftTrack) draftTrack = await computeTrackId(draftPoints);
      const text = await file.text();
      const data = rideEvents.checkedPacing(JSON.parse(text), draftTrack, draftTotalKm);
      $("prepSpeed").value = data.speed;
      $("prepGoal").value = data.goal == null ? "" : data.goal;
      $("prepSplits").replaceChildren();
      for (const split of data.splits) addSplitRow(split);
      draftPacingValidated = true;
      $("prepStatus").textContent =
        "Validated pacing JSON matches GPX · " +
        data.speed +
        " km/h · " +
        data.splits.length +
        " checkpoints" +
        (data.goal == null ? "" : " · goal " + data.goal + " min") +
        ". Tap Save on device.";
    } catch (err) {
      draftPacingValidated = false;
      $("prepStatus").textContent =
        err instanceof SyntaxError ? "Invalid JSON pacing file." : err.message;
    }
    updatePrepButton();
  };

  $("prepSaveBtn").onclick = async () => {
    if (!draftPoints || !(draftTotalKm > 0)) {
      $("prepStatus").textContent = "Load a GPX file first.";
      return;
    }
    try {
      const speed = $("prepSpeed").valueAsNumber;
      const goal = $("prepGoal").value === "" ? null : $("prepGoal").valueAsNumber;
      const splits = readDraftSplits();
      const plan = rideEvents.rideClock(draftTotalKm, speed, splits);
      if (goal !== null && goal * 60000 <= plan.stopped) {
        throw Error("Choose a finish target longer than the planned stops.");
      }
      if (goal !== null && !(Number.isFinite(goal) && goal >= 1 && goal <= 10080)) {
        throw Error("Goal must be 1–10,080 minutes or blank.");
      }
      if (!draftTrack && globalThis.crypto?.subtle) {
        draftTrack = await computeTrackId(draftPoints);
      }
      const record = {
        format: "scout-offline-ride-1",
        routeName: $("prepName").value.trim() || "Prepared route",
        savedAt: new Date().toISOString(),
        points: draftPoints,
        totalKm: draftTotalKm,
        track: draftTrack,
        pacing: {
          format: "scout-pacing-1",
          track: draftTrack,
          speed,
          goal,
          splits,
        },
        eventStatus: "unavailable",
        eventCheckedAt: null,
      };
      const saved = await offlineRideStore.savePreparedRide(record);
      clearProgress(false);
      $("rmKeepRecovery").checked = false;
      showActiveRide(saved);
      setStorageBanner(
        "saved",
        "Saved on device · " +
          saved.routeName +
          " (" +
          saved.totalKm.toFixed(2) +
          " km" +
          (draftPacingValidated ? ", pacing JSON verified" : "") +
          ")."
      );
      $("prepStatus").textContent = "Ride saved. Check offline availability before disconnecting.";
    } catch (err) {
      $("prepStatus").textContent = "Could not save offline ride: " + err.message;
    }
  };

  $("forgetRideBtn").onclick = async () => {
    try {
      await offlineRideStore.forgetRide();
    } catch {
      setStorageBanner("incomplete", "Could not delete the saved ride. Retry or clear site data.");
      return;
    }
    draftPoints = null;
    draftTotalKm = 0;
    draftTrack = "";
    draftPacingValidated = false;
    for (const id of ["prepName", "prepGpx", "prepGoal", "prepPacing"]) $(id).value = "";
    $("prepSpeed").value = $("prepSpeed").defaultValue;
    $("prepSplits").replaceChildren();
    updatePrepButton();
    clearProgress(false);
    $("rmKeepRecovery").checked = false;
    showActiveRide(null);
    setStorageBanner("empty", "Ride cleared from this device. Your original GPX and JSON files remain unchanged.");
    $("prepStatus").textContent = "";
  };

  window.addEventListener("online", updateConnectionBanner);
  window.addEventListener("offline", updateConnectionBanner);

  async function init() {
    updateConnectionBanner();
    const loaded = await offlineRideStore.loadPreparedRide();
    if (loaded.status === "saved") {
      showActiveRide(loaded.ride);
      if (!activeClock) return;
      setStorageBanner("saved", "Saved on device · " + loaded.ride.routeName + " (" + loaded.ride.totalKm.toFixed(2) + " km).");
      // Only restore progress if the user previously opted into crash recovery.
      const recovered = await offlineRideStore.loadRecoveryProgress();
      if (recovered) {
        $("rmKeepRecovery").checked = true;
        $("rmKm").value = recovered.km || "";
        $("rmTime").value = recovered.time || "";
        $("rmLeaving").checked = Boolean(recovered.leaving);
        $("rmUnplanned").value = recovered.unplanned || "0";
        $("rmRidden").value = recovered.ridden ?? "";
        $("rmExtra").value = recovered.extra ?? "";
        $("rmSpent").value = recovered.spent ?? "";
        $("rmDetour").open = Boolean(recovered.ridden || recovered.extra);
        $("rmOffRoute").checked = Boolean(recovered.offRoute);
        loggedCheckpointKms = new Set(Array.isArray(recovered.loggedCheckpointKms) ? recovered.loggedCheckpointKms : []);
        refreshMetrics();
      }
    } else if (loaded.status === "unavailable") {
      showActiveRide(null);
      setStorageBanner("unavailable", loaded.message);
    } else if (loaded.status === "incomplete") {
      showActiveRide(null);
      setStorageBanner("incomplete", loaded.message);
    } else {
      showActiveRide(null);
      setStorageBanner("empty", "No prepared ride saved on this device yet.");
    }
  }

  init();
})();
