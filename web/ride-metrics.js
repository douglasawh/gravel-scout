"use strict";
// Pure, platform-agnostic ride pacing metrics built on rideEvents (events.js).
// Zero DOM, IndexedDB, or Service Worker dependencies so core pacing logic
// stays reusable and independent of any future Garmin Connect IQ integration.
const rideMetrics = (() => {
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
   * Compute ride status with the portable pace function supplied by the caller.
   * target uses elapsed seconds. Leg schedule fields use milliseconds.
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
  function evaluateRide(eventsApi, clock, opts, pace) {
    const {
      km,
      actualMs,
      riddenKm = km,
      extraKm = 0,
      stopSpentMinutes = 0,
      leaving = false,
      goalMinutes = null,
      unplannedStopMinutes = 0,
      offRoute = false,
      loggedCheckpointKms = [],
    } = opts;

    const totalKm = clock.legs.at(-1).end;
    // GPX coordinate precision can put a nominal finish a few millimetres away.
    const position = Number.isFinite(km) && km > 0 && Math.abs(km - totalKm) < 1e-5 ? totalKm : km;
    const base = eventsApi.progressAt(clock, position, actualMs, leaving, goalMinutes);
    if (![riddenKm, extraKm, stopSpentMinutes, unplannedStopMinutes].every(
      v => Number.isFinite(v) && v >= 0
    )) throw Error("Use non-negative distances and stop times.");
    if (base.remaining === 0 && extraKm > 0) throw Error("Clear the extra distance at the finish.");
    const remaining = base.remaining + extraKm;
    const finished = remaining === 0;
    const stop = clock.legs.find(leg => leg.end === km);
    const spent = stopSpentMinutes * MIN_MS;
    if (spent && (!stop || leaving || spent > stop.leave - stop.arrive + 1e-6)) {
      throw Error("Use only the minutes spent at this planned stop. Enter any excess as unplanned.");
    }
    const stops = Math.max(0, base.stops - spent);

    const unplannedMs = unplannedStopMinutes * MIN_MS;
    if (spent + unplannedMs > actualMs) throw Error("Stop time exceeds elapsed time.");
    const actualMovingMs = Math.max(0, actualMs - Math.max(0, clock.stopped - stops) - unplannedMs);
    // The split schedule may intentionally differ from the finish goal.
    // When no goal is set, use the schedule only to compute the moving ETA.
    const snapshot = pace({
      plannedRouteM: totalKm * 1000,
      remainingM: remaining * 1000,
      riddenM: riddenKm * 1000,
      elapsedS: actualMs / 1000,
      movingS: actualMovingMs / 1000,
      targetFinishS: (base.goal ?? clock.elapsed) / 1000,
      plannedStopTotalS: clock.stopped / 1000,
      plannedStopLeftS: stops / 1000,
    });
    if (snapshot.status === "invalid") throw Error("The finish target must allow time for riding after all stops.");
    const observedSpeedKmh = snapshot.movingAvgKmh;
    const paceFinish = snapshot.finishAtAvgS === null ? null : snapshot.finishAtAvgS * 1000;
    const requiredExact = base.goal === null ? null : snapshot.requiredKmh;
    const requiredDisplay1 = requiredExact != null && requiredExact <= 150
      ? Math.ceil(requiredExact * 10 - 1e-9) / 10 : null;

    const nextLeg = finished ? null : clock.legs.find((leg) => leg.end > km) || null;
    const nextCheckpoint =
      nextLeg && nextLeg.end < totalKm
        ? {
            km: nextLeg.end,
            plannedArriveMs: nextLeg.arrive,
            projectedArriveMs: nextLeg.arrive + base.delta - spent,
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
      delta: base.delta - spent,
      planned: base.planned + spent,
      finish: base.finish - spent,
      remaining,
      stops,
      required: requiredExact,
      target: base.goal === null ? null : snapshot,
      extraKm,
      totalKm,
      finished,
      unplannedStopMs: unplannedMs,
      actualMovingMs,
      observedSpeedKmh,
      planFinish: base.finish - spent,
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
