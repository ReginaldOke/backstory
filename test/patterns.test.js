import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flareRunUp, routineShifts, binomialTail } from '../web/lib/patterns.js';
import { addDays } from '../web/lib/dates.js';

const T = '2026-11-24';

test('binomial tail', () => {
  assert.ok(Math.abs(binomialTail(3, 3, 0.2) - 0.008) < 1e-9);
  assert.ok(Math.abs(binomialTail(0, 5, 0.3) - 1) < 1e-9);
});

/** 90 days, pain 3 and sleep 7, with flares (pain 7) on the given days ago, poor sleep (3) on `poor` days ago. */
function diary({ flares = [], poor = [] }) {
  const dailyEntries = [];
  for (let i = 89; i >= 0; i--) {
    const date = addDays(T, -i);
    dailyEntries.push({ date, painScore: flares.includes(i) ? 7 : 3, sleepQuality: poor.includes(i) ? 3 : 7, stressScore: 4 });
  }
  return { dailyEntries, factorLogs: [], flares: [], routineCompletions: [] };
}

test('poor sleep in the two days before most flares is a pattern; before only one, it is not', () => {
  const flares = [10, 30, 50, 70];
  const before = flares.flatMap(f => [f + 1, f + 2]);
  const x = flareRunUp(diary({ flares, poor: before }), [], T);
  assert.equal(x?.subject.id, 'score-sleepQuality');
  assert.equal(x.k, 4);
  assert.equal(x.flares[0].start, addDays(T, -10));
  assert.equal(flareRunUp(diary({ flares, poor: [11, 12] }), [], T), null);
  // Too few flares to say
  assert.equal(flareRunUp(diary({ flares: [10, 30], poor: [11, 12, 31, 32] }), [], T), null);
  // Poor sleep all the time isn't a warning sign
  assert.equal(flareRunUp(diary({ flares, poor: Array.from({ length: 90 }, (_, i) => i) }), [], T), null);
});

test('pain moving after a routine starts, only when it is clear', () => {
  const r = { id: 'r1', name: 'Daily mobility' };
  const make = (beforePain, afterPain) => {
    const d = diary({});
    d.dailyEntries.forEach((e, i) => { e.painScore = i < 60 ? beforePain + (i % 3) - 1 : afterPain + (i % 3) - 1; });
    return d;
  };
  const done = Array.from({ length: 30 }, (_, i) => ({ routineId: 'r1', date: addDays(T, -29 + i) }));
  const x = routineShifts(make(5, 3), [r], done, T);
  assert.equal(x.length, 1);
  assert.ok(Math.abs(x[0].delta + 2) < 0.1);
  assert.deepEqual(routineShifts(make(4, 3.8), [r], done, T), []);
  // Hardly done since it started
  assert.deepEqual(routineShifts(make(5, 3), [r], done.slice(0, 5), T), []);
});

import { weeklyPatterns, changeShifts, monthTrend, weekdayPattern } from '../web/lib/patterns.js';

/** n days ending T with pain from fn(i, date) (i = days ago), and routine sessions on days where done(i). */
function days(n, pain, done = () => false, intensity = 2) {
  const dailyEntries = [], routineCompletions = [];
  for (let i = n - 1; i >= 0; i--) {
    const date = addDays(T, -i);
    dailyEntries.push({ date, painScore: pain(i, date) });
    if (done(i, date)) routineCompletions.push({ routineId: 'r', date, completed: true, intensity: typeof intensity === 'function' ? intensity(i) : intensity });
  }
  return { dailyEntries, factorLogs: [], flares: [], routineCompletions, healthDays: [] };
}

test('weeks with more exercise and less pain are a pattern', () => {
  // Busy weeks (every day) alternate with quiet ones (one day); pain is lower in the busy ones
  const week = i => Math.floor(i / 7);
  const d = days(84, i => (week(i) % 2 ? 6 : 3) + (i % 2), i => week(i) % 2 === 0 || i % 7 === 0);
  const x = weeklyPatterns(d, T).find(p => p.subject.id === 'derived-exercise');
  assert.ok(x && x.delta < 0 && x.r < -0.5);
  // No link: nothing
  assert.deepEqual(weeklyPatterns(days(84, i => 3 + (i % 3), i => Math.floor(i / 7) % 2 === 0), T).filter(p => p.subject.id === 'derived-exercise'), []);
});

test('pain falling after a move was added', () => {
  const change = { routineId: 'r', date: addDays(T, -20), summary: 'Added Squats' };
  const d = days(40, i => (i > 20 ? 5 : 3) + (i % 2));
  assert.equal(changeShifts(d, [change], T)[0]?.change.summary, 'Added Squats');
  assert.deepEqual(changeShifts(days(40, i => 4 + (i % 2)), [change], T), []);
});

test('a clear month-on-month change, and a hard weekday', () => {
  assert.ok(monthTrend(days(56, i => (i >= 28 ? 6 : 3) + (i % 2)), T).delta < 0);
  assert.equal(monthTrend(days(56, i => 4 + (i % 2)), T), null);
  // Mondays (T is a Tuesday, so 1 day ago and every 7th after) hurt more
  const w = weekdayPattern(days(84, (i, date) => (new Date(`${date}T12:00:00`).getDay() === 1 ? 7 : 3) + (i % 2)), T);
  assert.equal(w?.day, 1);
  assert.equal(weekdayPattern(days(84, i => 3 + (i % 2)), T), null);
});

import { sameDayPatterns } from '../web/lib/patterns.js';

test('pain on exercise days against rest days, only when the gap is clear', () => {
  const make = gap => {
    const dailyEntries = [], routineCompletions = [];
    for (let i = 27; i >= 0; i--) {
      const date = addDays(T, -i), ex = i % 2 === 0;
      dailyEntries.push({ date, painScore: 4 + (ex ? -gap : 0) + (i % 3 === 0 ? 0.5 : 0) });
      if (ex) routineCompletions.push({ routineId: 'r1', date, completed: true, intensity: i % 4 === 0 ? 3 : 1 });
    }
    return { dailyEntries, factorLogs: [], flares: [], routineCompletions };
  };
  const x = sameDayPatterns(make(2), T).find(p => p.subject.id === 'derived-exercise');
  assert.ok(x && x.delta < -1.5);
  assert.equal(sameDayPatterns(make(0.3), T).length, 0);
});
