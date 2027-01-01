import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pace, formatDuration, formatRequiredKmh } from './pace.js';

const vectors = JSON.parse(
  readFileSync(new URL('./pace.vectors.json', import.meta.url), 'utf8'));
const { fields, outputs, tolerance, cases } = vectors;

const toInput = (values) =>
  Object.fromEntries(fields.map((name, i) => [name, values[i]]));

for (const { name, in: values, out } of cases) {
  test(name, () => {
    assert.equal(values.length, fields.length);
    const actual = pace(toInput(values));
    assert.deepEqual(Object.keys(actual).sort(), [...outputs].sort());
    outputs.forEach((key, i) => {
      const got = actual[key];
      const want = out[i];
      if (typeof want !== 'number') return assert.equal(got, want, key);
      const tol = key.endsWith('Kmh') ? tolerance.kmh : tolerance.s;
      // The type check matters: Math.abs(null - 0) would pass on its own.
      assert.ok(typeof got === 'number' && Math.abs(got - want) <= tol,
        `${key}: got ${got}, want ${want}`);
    });
  });
}

test('a planned stop counting down moves no output', () => {
  const arrival = toInput(cases[0].in);
  for (let spent = 0; spent <= 900; spent += 45) {
    const during = pace({
      ...arrival,
      elapsedS: arrival.elapsedS + spent,
      plannedStopLeftS: 900 - spent,
    });
    assert.deepEqual(during, pace(arrival), `${spent} s into the stop`);
  }
});

test('rejects bad values without coercing them', () => {
  const good = toInput(cases[2].in);
  for (const field of fields) {
    for (const bad of [NaN, Infinity, -Infinity, -1, '', '300', null, undefined]) {
      assert.equal(pace({ ...good, [field]: bad }).status, 'invalid',
        `${field} = ${String(bad)}`);
    }
  }
  assert.equal(pace().status, 'invalid');
  assert.equal(pace(null).status, 'invalid');
});

test('formatDuration', () => {
  for (const [seconds, text] of vectors.formatDuration) {
    assert.equal(formatDuration(seconds), text, `${seconds}`);
  }
});

test('formatDuration never prints :60', () => {
  for (let tenths = 0; tenths <= 100_000; tenths++) {
    assert.doesNotMatch(formatDuration(tenths / 10), /:60/);
  }
});

test('formatRequiredKmh', () => {
  for (const [kmh, text] of vectors.formatRequiredKmh) {
    assert.equal(formatRequiredKmh(kmh), text, `${kmh}`);
  }
});

test('formatRequiredKmh never shows a speed that is too slow', () => {
  for (let kmh = 0.5; kmh < 60; kmh += 0.0137) {
    assert.ok(Number(formatRequiredKmh(kmh)) >= kmh - 1e-5, `${kmh}`);
  }
});

test('formatters return -- for missing or non-finite values', () => {
  for (const bad of [null, undefined, NaN, Infinity]) {
    assert.equal(formatDuration(bad), '--');
    assert.equal(formatRequiredKmh(bad), '--');
  }
});
