import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sumByDay, averageByDay, standHoursByDay, workoutsByDay, workoutName, workoutTicks, daysWith, EXTRA_FIELDS, HEALTH_LINES, nightsFromSleep } from '../web/lib/health-days.js';

const at = (d, h, m = 0) => new Date(2026, 10, d, h, m).toISOString();

test('workouts group by day, with a copy saved by a second app dropped', () => {
  const surf = { workoutType: 'surfing', duration: 3600, totalDistance: 2400, startDate: at(10, 7), endDate: at(10, 8) };
  const again = { ...surf, startDate: at(10, 7, 5), endDate: at(10, 7, 55), sourceName: 'Surf app' };
  const run = { workoutType: 'running', duration: 1500, startDate: at(11, 18), endDate: at(11, 18, 25) };
  const days = workoutsByDay([run, again, surf]);
  assert.deepEqual(days.get('2026-11-10'), [{ type: 'surfing', name: 'Surfing', minutes: 60, km: 2.4, start: surf.startDate }]);
  assert.equal(days.get('2026-11-11')[0].minutes, 25);
  assert.equal(workoutName('highIntensityIntervalTraining'), 'High intensity interval training');
});

test('stand hours, totals and averages per day', () => {
  const stand = [{ standState: 'stood', startDate: at(10, 9) }, { standState: 'idle', startDate: at(10, 10) }, { standState: 'stood', startDate: at(10, 11) }];
  assert.equal(standHoursByDay(stand).get('2026-11-10'), 2);
  assert.equal(sumByDay([{ value: 12, startDate: at(10, 9) }, { value: 8, startDate: at(10, 17) }]).get('2026-11-10'), 20);
  assert.equal(averageByDay([{ value: 40, startDate: at(10, 2) }, { value: 60, startDate: at(10, 4) }]).get('2026-11-10'), 50);
});

test('workouts tick the check-in items they fit', () => {
  const workouts = [{ type: 'surfing', minutes: 50 }, { type: 'surfing', minutes: 30 }, { type: 'swimmingOpenWater', minutes: 20 }, { type: 'bikingStationary', minutes: 15 }];
  const items = [
    { id: 'surf', name: 'Surf', measureType: 'minutes' }, { id: 'swim', name: 'Ocean swim', measureType: 'yesno' },
    { id: 'bike', name: 'Bike ride', measureType: 'count' }, { id: 'run', name: 'Run', measureType: 'minutes' },
    { id: 'sit', name: 'Desk sitting', measureType: 'minutes' },
  ];
  assert.deepEqual([...workoutTicks(workouts, items)], [['surf', 80], ['swim', 1], ['bike', 1]]);
  assert.equal(workoutTicks(undefined, items).size, 0);
});

test('each Health switch counts the days its data came in, and chart lines read clearly', () => {
  const days = [{ date: 'a', walkingKm: 3.2, workouts: [] }, { date: 'b', walkingKm: 1, restingHeartRate: 58 }, { date: 'c', hrvMs: 40, workouts: [{ name: 'Surfing', minutes: 60 }] }];
  assert.equal(daysWith(days, EXTRA_FIELDS.distance), 2);
  assert.equal(daysWith(days, EXTRA_FIELDS.heart), 2);
  assert.equal(daysWith(days, EXTRA_FIELDS.workouts), 1);
  assert.equal(daysWith(days, EXTRA_FIELDS.stand), 0);
  const workouts = HEALTH_LINES.find(l => l.key === 'workouts');
  assert.equal(workouts.fmt(workouts.value(days[2]), days[2]), 'Surfing · 60 min');
});

// Sleep samples as HealthKit hands them back: one per stage, from each app or device
const sl = (state, src, [d1, h1, m1 = 0], [d2, h2, m2 = 0]) => ({ sleepState: state, sourceName: src, startDate: at(d1, h1, m1), endDate: at(d2, h2, m2) });

/** Apple Watch's stage-by-stage night, 23:10 to 06:40, with two short awake spells. */
const watchNight = d => [
  sl('inBed', 'Apple Watch', [d - 1, 22, 50], [d, 6, 50]),
  sl('light', 'Apple Watch', [d - 1, 23, 10], [d - 1, 23, 55]),
  sl('deep', 'Apple Watch', [d - 1, 23, 55], [d, 0, 40]),
  sl('light', 'Apple Watch', [d, 0, 40], [d, 2, 0]),
  sl('awake', 'Apple Watch', [d, 2, 0], [d, 2, 10]),
  sl('rem', 'Apple Watch', [d, 2, 10], [d, 3, 30]),
  sl('light', 'Apple Watch', [d, 3, 30], [d, 5, 0]),
  sl('awake', 'Apple Watch', [d, 5, 0], [d, 5, 10]),
  sl('rem', 'Apple Watch', [d, 5, 10], [d, 6, 40]),
];

test('an Apple Watch night counts toward the morning you woke, stages before midnight included', () => {
  const n = nightsFromSleep(watchNight(12));
  assert.deepEqual([...n.keys()], ['2026-11-12']);
  // 23:10–06:40 is 7.5 h, less two 10-minute awake spells
  assert.deepEqual(n.get('2026-11-12'), { hours: 7.2, inBed: false, source: 'Apple Watch' });
});

test('Apple Watch and an Oura ring on the same night: the one that saw more sleep, not both added', () => {
  const oura = [
    sl('inBed', 'Oura', [11, 22, 45], [12, 7, 0]),
    sl('light', 'Oura', [11, 23, 0], [12, 1, 30]),
    sl('deep', 'Oura', [12, 1, 30], [12, 2, 30]),
    sl('rem', 'Oura', [12, 2, 30], [12, 4, 0]),
    sl('awake', 'Oura', [12, 4, 0], [12, 4, 30]),
    sl('light', 'Oura', [12, 4, 30], [12, 6, 50]),
  ];
  const n = nightsFromSleep([...watchNight(12), ...oura]);
  // Oura: 23:00–06:50 is 7 h 50, less 30 minutes awake = 7 h 20, more than the Watch's 7 h 10
  assert.deepEqual(n.get('2026-11-12'), { hours: 7.3, inBed: false, source: 'Oura' });
});

test('a ring only, several nights, and a nap left out', () => {
  const n = nightsFromSleep([
    sl('asleep', 'Oura', [10, 23, 30], [11, 6, 30]),
    sl('asleep', 'Oura', [11, 14, 0], [11, 15, 0]),
    sl('asleep', 'Oura', [12, 0, 15], [12, 7, 45]),
  ]);
  assert.deepEqual([...n].map(([d, x]) => [d, x.hours]), [['2026-11-11', 7], ['2026-11-12', 7.5]]);
});

test('waking in the night for a while still counts as one night', () => {
  const n = nightsFromSleep([
    sl('asleep', 'Apple Watch', [10, 23, 0], [11, 2, 30]),
    sl('asleep', 'Apple Watch', [11, 4, 0], [11, 7, 0]),
  ]);
  assert.equal(n.get('2026-11-11').hours, 6.5);
});

test('an iPhone on its own gives time in bed, but anything that measured sleep wins', () => {
  const phone = sl('inBed', 'iPhone', [10, 22, 30], [11, 7, 0]);
  assert.deepEqual(nightsFromSleep([phone]).get('2026-11-11'), { hours: 8.5, inBed: true, source: 'iPhone' });
  const both = nightsFromSleep([phone, sl('asleep', 'Oura', [10, 23, 0], [11, 6, 0])]);
  assert.deepEqual(both.get('2026-11-11'), { hours: 7, inBed: false, source: 'Oura' });
});

test('someone sleeping in the day after a night shift still gets their sleep', () => {
  const n = nightsFromSleep([sl('asleep', 'Apple Watch', [11, 8, 0], [11, 14, 30])]);
  assert.equal(n.get('2026-11-11').hours, 6.5);
});

test('a blip under an hour is not a night', () => {
  assert.equal(nightsFromSleep([sl('asleep', 'Apple Watch', [11, 3, 0], [11, 3, 40])]).size, 0);
});
