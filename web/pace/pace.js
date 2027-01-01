// Ride Mode pacing. Pure functions: no clock, storage, GPS or locale access.
//
// Finish-time semantics: targetFinishS is elapsed time and includes all stops.
// Inputs are metres and seconds. Speeds are km/h.
//
// All inputs must describe the same instant:
//   moving with no live distance: pass the last fix unchanged
//   stopped: advance elapsedS; in a planned stop, also count
//            plannedStopLeftS down (never below 0)
// The caller decides when the ride is over and then passes remainingM = 0.

/**
 * @typedef {object} PaceInput
 * @property {number} plannedRouteM      planned distance, fixed at planning time
 * @property {number} remainingM         still to ride, detours included
 * @property {number} riddenM            actually ridden, detours included
 * @property {number} elapsedS           since the start, stops included
 * @property {number} movingS            since the start, stops excluded
 * @property {number} targetFinishS      target elapsed time at the finish
 * @property {number} plannedStopTotalS  planned stop time, fixed at planning time
 * @property {number} plannedStopLeftS   planned stop time still to come
 */

/**
 * @typedef {object} PaceOutput
 * @property {'ok'|'finished'|'noTimeLeft'|'invalid'} status
 * @property {?number} requiredKmh    moving speed needed to hit the target
 * @property {?number} movingAvgKmh
 * @property {?number} finishAtAvgS   finish if the moving average holds
 * @property {?number} finishOnPlanS  finish if planned moving speed holds from here
 * @property {?number} planDeltaS     finishOnPlanS - target; positive = behind
 */

const FIELDS = [
  'plannedRouteM', 'remainingM', 'riddenM', 'elapsedS', 'movingS',
  'targetFinishS', 'plannedStopTotalS', 'plannedStopLeftS',
];
const KMH_PER_MPS = 3.6;

function output(status, values = {}) {
  return {
    status,
    requiredKmh: null,
    movingAvgKmh: null,
    finishAtAvgS: null,
    finishOnPlanS: null,
    planDeltaS: null,
    ...values,
  };
}

function isValid(input) {
  if (input === null || typeof input !== 'object') return false;
  // Number.isFinite does not coerce, so "", "40" and null are rejected.
  if (!FIELDS.every((f) => Number.isFinite(input[f]) && input[f] >= 0)) return false;
  return input.plannedRouteM > 0
    && input.movingS <= input.elapsedS
    && input.plannedStopLeftS <= input.plannedStopTotalS
    && input.plannedStopTotalS < input.targetFinishS;
}

/**
 * @param {PaceInput} input
 * @returns {PaceOutput}
 */
export function pace(input) {
  if (!isValid(input)) return output('invalid');

  const {
    plannedRouteM, remainingM, riddenM, elapsedS, movingS,
    targetFinishS, plannedStopTotalS, plannedStopLeftS,
  } = input;

  const hasAverage = movingS > 0 && riddenM > 0;
  const movingAvgKmh = hasAverage ? (riddenM / movingS) * KMH_PER_MPS : null;

  // A finished ride has a known finish time, so nothing is projected.
  if (remainingM === 0) {
    return output('finished', {
      movingAvgKmh,
      finishAtAvgS: elapsedS,
      finishOnPlanS: elapsedS,
      planDeltaS: elapsedS - targetFinishS,
    });
  }

  // Porting to Monkey C: convert to Float or Double first. Number * Number
  // wraps at 32 bits and Number / Number truncates.
  const availableS = targetFinishS - elapsedS - plannedStopLeftS;
  const finishOnPlanS = elapsedS + plannedStopLeftS
    + (remainingM * (targetFinishS - plannedStopTotalS)) / plannedRouteM;
  const hasTime = availableS > 0;

  return output(hasTime ? 'ok' : 'noTimeLeft', {
    requiredKmh: hasTime ? (remainingM / availableS) * KMH_PER_MPS : null,
    movingAvgKmh,
    finishAtAvgS: hasAverage
      ? elapsedS + (remainingM * movingS) / riddenM + plannedStopLeftS
      : null,
    finishOnPlanS,
    planDeltaS: finishOnPlanS - targetFinishS,
  });
}

/** "h:mm:ss". Rounds the total once, then splits. Negative means ahead. */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return '--';
  const total = Math.round(Math.abs(seconds));
  const h = Math.floor(total / 3600);
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  const sign = seconds < 0 && total > 0 ? '-' : '';
  return `${sign}${h}:${m}:${s}`;
}

/**
 * Rounds up to 1 decimal, so riding the displayed speed is not too slow.
 * The 1e-4 slack (in tenths) stops binary noise, including from 32-bit floats,
 * turning 31.2 into 31.3.
 */
export function formatRequiredKmh(kmh) {
  if (!Number.isFinite(kmh) || kmh < 0) return '--';
  return (Math.ceil(kmh * 10 - 1e-4) / 10).toFixed(1);
}
