import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storyOf, liveSignal, weekTrend } from '../web/lib/story.js';
import { addDays } from '../web/lib/dates.js';

const START = '2026-09-01';
const TODAY = addDays(START, 39);

/** Forty days: sitting on every third day pushes pain up, walking on even days pulls it down; one flare. */
function diary() {
  const dailyEntries = [], factorLogs = [];
  for (let i = 0; i < 40; i++) {
    const date = addDays(START, i), sit = i % 3 === 0, walk = i % 2 === 0;
    let pain = 4 + (sit ? 2 : 0) - (walk ? 2 : 0);
    if (i === 20) pain = 9;
    dailyEntries.push({ date, painScore: pain });
    if (sit) factorLogs.push({ factorId: 'sit', date, value: 240 });
    if (walk) factorLogs.push({ factorId: 'walk', date, value: 30 });
  }
  const factors = [{ id: 'sit', name: 'Long sitting', role: 'stressor', measureType: 'minutes' }, { id: 'walk', name: 'Walking', role: 'helper', measureType: 'minutes' }];
  return { data: { dailyEntries, factorLogs, flares: [], healthDays: [], routineCompletions: [] }, factors };
}

test('lines are the things that move with pain, the stronger first, warm for worse', () => {
  const { data, factors } = diary();
  const s = storyOf(data, factors, TODAY);
  assert.equal(s.days.length, 40);
  assert.deepEqual(s.lines.map(l => l.id), ['sit', 'walk']);
  assert.equal(s.lines[0].bad, true);
  assert.equal(s.lines[1].bad, false);
  assert.equal(s.lines[0].title, 'More pain with long sitting');
  assert.match(s.lines[1].body, /Pain averages [\d.]+ on days with walking and [\d.]+ without/);
});

test('stops include the flare, oldest first', () => {
  const { data, factors } = diary();
  const s = storyOf(data, factors, TODAY);
  const flare = s.stops.find(x => x.kind === 'flare' && x.i === 20);
  assert.ok(flare);
  assert.match(`${flare.title} ${flare.body}`, /9\/10/);
  assert.equal(flare.callout.to.i, 20);
  assert.deepEqual(s.stops.map(x => x.i), [...s.stops.map(x => x.i)].sort((a, b) => a - b));
});

test('a long sit when sitting goes with pain is worth a nudge; a short one is not', () => {
  const { data, factors } = diary();
  const story = storyOf(data, factors, TODAY);
  const live = liveSignal({ story, stillMin: 95, movedAt: 'x', today: TODAY });
  assert.equal(live.kind, 'still');
  assert.equal(live.title, 'Your pain tends to rise as you sit longer');
  assert.match(live.body, /still for 1\u00a0h\u00a035\u00a0min/);
  assert.equal(liveSignal({ story, stillMin: 20, today: TODAY }), null);
});

test('pain climbing three check-ins running', () => {
  const days = [{ date: 'a', pain: 2 }, { date: addDays(TODAY, -2), pain: 3 }, { date: addDays(TODAY, -1), pain: 4 }, { date: TODAY, pain: 6 }];
  const live = liveSignal({ story: { days, lines: [] }, today: TODAY });
  assert.equal(live.kind, 'climb');
});

test('week trend needs three check-ins in the week', () => {
  const t = weekTrend([{ pain: 2 }, { pain: null }, { pain: 4 }, { pain: 6 }]);
  assert.deepEqual(t, [null, null, null, 4]);
});
