"use strict";
// Pure, platform-agnostic ride pacing metrics built on rideEvents (events.js).
// Zero DOM, IndexedDB, or Service Worker dependencies so core pacing logic
// stays reusable and independent of any future Garmin Connect IQ integration.
const rideMetrics = (() => {
  const HOUR_MS = 3600000;
  const MIN_MS = 60000;

  function formatDuration(ms) {
    const seconds = Math.round(Math.abs(ms) / 1000);
    const pad = (n) => String(n).padStart(2, "0");
    return (
      Math.floor(seconds / 3600) +
      ":" +
      pad(Math.floor(seconds / 60) % 60) +
      ":" +
      pad(seconds % 60)
    );
  }

  function formatOffset(ms, earlyLabel, lateLabel) {
    if (Math.round(Math.abs(ms) / 1000) === 0) return "On time";
    return formatDuration(ms) + (ms < 0 ? earlyLabel : lateLabel);
  }

  /**
   * Compute full ride status from pure inputs.
   * Reuses rideEvents.progressAt for plan-anchored delta, remaining stops,
   * plan-anchored projected finish, and required moving speed.
   *
   * Also computes:
   * - paceFinish: projected elapsed finish if remaining distance is ridden at
   *   the rider's observed moving speed so far (accounting for unplanned stops
   *   already taken and planned stops still ahead).
   * - requiredExact: unrounded required moving speed (km/h) to hit goal.
   * - requiredDisplay1: rounded-up 0.1 km/h display matching events.js.
   * - missedCheckpoints: checkpoints strictly before `km` that had planned
   *   stops or splits (so riders know which stops were passed/skipped).
   * - nextCheckpoint: next leg end strictly beyond `km`, if any.
   */
  function evaluateRide(eventsApi, clock, opts) {
    const {
      km,
      actualMs,
      leaving = false,
      goalMinutes = null,
      unplannedStopMinutes = 0,
      offRoute = false,
      loggedCheckpointKms = [],
    } = opts;

    const base = eventsApi.progressAt(clock, km, actualMs, leaving, goalMinutes);
    const totalKm = clock.legs.at(-1).end;
    const finished = base.remaining <= 1e-9;

    const unplannedMs =
      Number.isFinite(unplannedStopMinutes) && unplannedStopMinutes > 0
        ? unplannedStopMinutes * MIN_MS
        : 0;
    const completedPlannedStopMs = Math.max(
      0,
      clock.stopped - base.stops
    );
    const actualMovingMs = Math.max(0, actualMs - completedPlannedStopMs - unplannedMs);
    const observedSpeedKmh =
      km > 0 && actualMovingMs > 0 ? (km * HOUR_MS) / actualMovingMs : null;

    // Current-moving-speed projection: elapsed so far + remaining at observed
    // moving speed + remaining planned stops ahead.
    const paceFinish =
      finished
        ? actualMs
        : observedSpeedKmh && observedSpeedKmh > 0
        ? actualMs + (base.remaining * HOUR_MS) / observedSpeedKmh + base.stops
        : null;

    const requiredExact = base.required;
    const requiredDisplay1 =
      requiredExact != null && requiredExact <= 150
        ? Math.ceil(requiredExact * 10 - 1e-9) / 10
        : null;

    const nextLeg = finished ? null : clock.legs.find((leg) => leg.end > km) || null;
    const nextCheckpoint =
      nextLeg && nextLeg.end < totalKm
        ? {
            km: nextLeg.end,
            plannedArriveMs: nextLeg.arrive,
            projectedArriveMs: nextLeg.arrive + base.delta,
            stopMinutes: Math.max(0, (nextLeg.leave - nextLeg.arrive) / MIN_MS),
          }
        : null;

    const loggedSet = new Set(
      Array.isArray(loggedCheckpointKms)
        ? loggedCheckpointKms.map((v) => Math.round(Number(v) * 1000))
        : []
    );
    const missedCheckpoints = [];
    for (let i = 0; i < clock.legs.length - 1; i++) {
      const leg = clock.legs[i];
      if (leg.end < km - 1e-6 && !loggedSet.has(Math.round(leg.end * 1000))) {
        missedCheckpoints.push({
          index: i + 1,
          km: leg.end,
          stopMinutes: Math.max(0, (leg.leave - leg.arrive) / MIN_MS),
          plannedArriveMs: leg.arrive,
        });
      }
    }

    return {
      ...base,
      totalKm,
      finished,
      unplannedStopMs: unplannedMs,
      actualMovingMs,
      observedSpeedKmh,
      planFinish: base.finish,
      paceFinish,
      requiredExact,
      requiredDisplay1,
      nextCheckpoint,
      missedCheckpoints,
      offRoute: Boolean(offRoute),
      eventWarning: "Event data unavailable offline; route clearance is not verified.",
    };
  }

  return {
    formatDuration,
    formatOffset,
    evaluateRide,
  };
})();

if (typeof module !== "undefined") module.exports = rideMetrics;
