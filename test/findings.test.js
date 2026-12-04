import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storyOf } from '../web/lib/story.js';
import { findingsOf } from '../web/lib/findings.js';
import { addDays, parseDate } from '../web/lib/dates.js';

const START = '2026-08-03'; // a Monday
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const noise = (k = 1) => (rnd() - 0.5) * 2 * k;

/** A diary of `days` days with pain from fn(i, date), rounded and kept within 0 to 10. */
function diary(days, fn, extra = {}) {
  const dailyEntries = Array.from({ length: days }, (_, i) => {
    const date = addDays(START, i);
    const p = fn(i, date);
    return p == null ? null : { date, painScore: Math.max(0, Math.min(10, Math.round(p))) };
  }).filter(Boolean);
  return { data: { dailyEntries, factorLogs: [], flares: [], healthDays: [], routineCompletions: [], ...extra }, today: addDays(START, days - 1) };
}
const run = ({ data, today }, opts) => findingsOf(storyOf(data, [], today), opts);

test('a clear drop in pain is found, dated near when it happened', () => {
  seed = 7;
  const d = diary(60, i => (i < 40 ? 6 : 3) + noise());
  const f = run(d).find(x => x.kind === 'shift');
  assert.ok(f, 'shift found');
  assert.match(f.title, /eased since/);
  assert.ok(Math.abs(f.mark - 40) <= 3, `marked at ${f.mark}`);
  assert.match(f.kicker, /Strong|Clear/);
});

test('on pure noise, sure-sounding findings are rare (the tests hold their error rates)', () => {
  let strong = 0, any = 0;
  for (let t = 0; t < 60; t++) {
    seed = 1000 + t * 7919;
    for (let w = 0; w < 5; w++) rnd(); // let the generator wander off its seed
    const fs = run(diary(60, () => 4 + noise(1.5))).filter(x => ['shift', 'trend', 'weekday', 'weekend'].includes(x.kind));
    if (fs.some(x => /Strong/.test(x.kicker))) strong++;
    if (fs.length) any++;
  }
  assert.ok(strong <= 3, `${strong} of 60 had a Strong finding`);
  assert.ok(any <= 24, `${any} of 60 had any finding`);
});

test('steady noise still says something', () => {
  seed = 11;
  assert.ok(run(diary(60, () => 4 + noise(1.5))).length >= 1);
});

test('a hard weekday shows up', () => {
  seed = 3;
  const d = diary(56, (i, date) => 3 + (parseDate(date).getDay() === 1 ? 3 : 0) + noise(0.6));
  const f = run(d).find(x => x.kind === 'weekday');
  assert.ok(f);
  assert.equal(f.weekday, 1);
  assert.match(f.title, /Mondays are your hardest day/);
});

test('a forecast when yesterday tells you about today', () => {
  seed = 5;
  let p = 5;
  const d = diary(40, () => (p = Math.max(1, Math.min(9, 0.8 * p + 1 + noise(1.2)))));
  const f = run(d).find(x => x.kind === 'forecast');
  assert.ok(f, 'forecast');
  assert.match(f.title, /^Tomorrow looks like about \d+\/10$/);
  assert.ok(f.forecast.lo <= f.forecast.mid && f.forecast.mid <= f.forecast.hi + 0.5);
});

test('three check-ins still give something to see', () => {
  const fs = run(diary(3, i => [3, 5, 4][i]));
  assert.ok(fs.length >= 1);
  assert.equal(fs[0].kind, 'so-far');
  assert.match(fs[0].title, /ranged from 3 to 5/);
});
