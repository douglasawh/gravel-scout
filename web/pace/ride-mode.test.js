import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pace } from './pace.js';
import events from '../events.js';
import metrics from '../ride-metrics.js';

const vectors = JSON.parse(readFileSync(new URL('./pace.vectors.json', import.meta.url), 'utf8'));
const route60 = events.rideClock(60, 20, [{km:20, minutes:15, speed:40}]);
const route80 = events.rideClock(80, 30, [{km:60, minutes:5, speed:30}]);
const route400 = events.rideClock(400, 25, [
  {km:100, minutes:2000/60, speed:25},
  {km:300, minutes:2000/60, speed:25},
]);

// Independent manual entries exercise the browser's conversion from km and ms.
function compare(prefix, clock, km, elapsed, goalMinutes, options = {}) {
  const vector = vectors.cases.find(c => c.name.startsWith(prefix));
  assert.ok(vector, prefix);
  const result = metrics.evaluateRide(events, clock, {
    km, actualMs: events.parseElapsed(elapsed), goalMinutes, ...options
  }, pace);
  for (const [i, key] of vectors.outputs.entries()) {
    const expected = vector.out[i], actual = result.target[key];
    if (typeof expected !== 'number') assert.equal(actual, expected, key);
    else {
      const tolerance = key.endsWith('Kmh') ? vectors.tolerance.kmh : vectors.tolerance.s;
      assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
        prefix + ' ' + key + ': ' + actual + ' vs ' + expected);
    }
  }
  return result;
}

test('60 km: the planned stop counts once at arrival, halfway and departure', () => {
  const a = compare('canonical 1:', route60, 20, '1:10', 180);
  const b = compare('halfway through', route60, 20, '1:17:30', 180, {stopSpentMinutes:7.5});
  const c = compare('canonical 2:', route60, 20, '1:25', 180, {leaving:true});
  assert.deepEqual(a.target, b.target);
  assert.deepEqual(b.target, c.target);
  assert.equal(c.stops, 0);
  assert.equal(c.requiredDisplay1, 25.3);
});

test('80 km: finish goal, leg schedule and moving average stay distinct', () => {
  const r = compare('canonical 3:', route80, 40, '1:18', 160);
  assert.equal(r.target.planDeltaS, 30);
  assert.equal(r.delta, -120000);
  assert.equal(r.planFinish, 9780000);
  assert.equal(r.paceFinish, 9660000);
  compare('10 minute', route80, 40, '1:28', 160, {unplannedStopMinutes:10});
  compare('available exactly', route80, 40, '2:35', 160);
});

test('detours keep odometer and route position independent', () => {
  compare('detour ahead', route80, 40, '1:18', 160, {extraKm:2});
  compare('detour behind', route80, 40, '1:18', 160, {riddenKm:42});
  compare('detour at the start', route80, 0, '0:00', 160, {extraKm:2});
  compare('riddenM 0', route80, 0, '0:10', 160);
});

test('long distances and elapsed times retain precision', () => {
  compare('400 km:', route400, 200, '8:20', 1000);
});

test('a missing goal keeps the leg schedule and suppresses required speed', () => {
  const r = metrics.evaluateRide(events, route80, {km:40, actualMs:4680000}, pace);
  assert.equal(r.target, null);
  assert.equal(r.requiredExact, null);
  assert.equal(r.planFinish, 9780000);
  assert.equal(r.paceFinish, 9660000);
});

test('invalid manual overrides fail instead of silently falling back', () => {
  for (const opts of [{extraKm:-1}, {riddenKm:''}, {stopSpentMinutes:16}, {goalMinutes:15}]) {
    assert.throws(() => metrics.evaluateRide(events, route60, {
      km:20, actualMs:4200000, goalMinutes:180, ...opts
    }, pace));
  }
});
