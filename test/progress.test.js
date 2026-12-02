import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveValue, moveText, progressRows, numberLines, stripNumber, lineStats, progressGroups, sameExercise, exerciseKey } from '../web/lib/progress.js';

test('the number charted for a move: weight, then time, then reps', () => {
  assert.deepEqual(moveValue({ did: '3 × 8', extra: '75 kg' }), { value: 75, unit: 'kg' });
  assert.deepEqual(moveValue({ did: '3 × 8' }), { value: 24, unit: 'reps' });
  assert.deepEqual(moveValue({ did: '× 6 each side' }), { value: 6, unit: 'reps' });
  assert.deepEqual(moveValue({ did: '0:45' }), { value: 45, unit: 's' });
  assert.deepEqual(moveValue({ did: '1:02:10' }), { value: 3730, unit: 's' });
  assert.deepEqual(moveValue({ did: '30 s each side' }), { value: 30, unit: 's' });
  assert.deepEqual(moveValue({ did: '2 min' }), { value: 120, unit: 's' });
  assert.deepEqual(moveValue({ did: '12', extra: '22.5 lbs' }), { value: 22.5, unit: 'lb' });
  assert.equal(moveValue({ did: '✓' }), null);
});

test('rows keep the routine’s order, then add anything else that was logged', () => {
  const sessions = [
    { date: '2026-11-01', log: [{ name: 'Bench press', did: '3 × 8', extra: '70 kg' }] },
    { date: '2026-11-04', log: [{ name: 'Bench press', did: '3 × 8', extra: '72.5 kg' }, { name: 'Dead hang', did: '0:40', timed: true }] },
  ];
  const rows = progressRows(['Bench press', 'Squats'], sessions);
  assert.deepEqual(rows.map(r => r.name), ['Bench press', 'Squats', 'Dead hang']);
  assert.deepEqual(rows[0].values.map(v => v.value), [70, 72.5]);
  assert.deepEqual(rows[1].entries, [null, null]);
  assert.deepEqual(rows[2].values.map(v => v?.value ?? null), [null, 40]);
  assert.equal(moveText(sessions[1].log[0]), '3 × 8 · 72.5 kg');
  assert.equal(moveText({ did: '✓' }), 'Done');
});

test('a move dropped from the routine without ever being done gets no row', () => {
  const sessions = [
    { date: '2026-11-01', log: [{ name: 'Bench press', did: '3 × 8' }, { name: 'Cable fly', did: '' }] },
    { date: '2026-11-03', log: [{ name: 'Bench press', did: '3 × 8' }, { name: 'Dead hang', did: '0:40' }] },
  ];
  const names = progressRows(['Bench press', 'Push-ups'], sessions).map(r => r.name);
  // Cable fly was removed and never had a value; Push-ups is new but still in the routine; the hang was done
  assert.deepEqual(names, ['Bench press', 'Push-ups', 'Dead hang']);
});

test('a move done in sets reads set by set, and charts the heaviest weight or all the reps', () => {
  const weighted = { did: '8, 6', sets: [{ did: '8', extra: '60 kg' }, { did: '6', extra: '65 kg' }] };
  assert.equal(moveText(weighted), '8 · 60 kg, 6 · 65 kg');
  assert.deepEqual(moveValue(weighted), { value: 65, unit: 'kg' });
  assert.deepEqual(moveValue({ did: '10, 10, 8', sets: [{ did: '10' }, { did: '10' }, { did: '8' }] }), { value: 28, unit: 'reps' });
});

test('a move’s lines are numbered by their wording, not their place', () => {
  assert.deepEqual(numberLines(['Plank', 'Side plank', 'Plank', 'Side plank', 'Plank']), ['Plank', 'Side plank', 'Plank (2)', 'Side plank (2)', 'Plank (3)']);
  assert.equal(stripNumber('Plank (2)'), 'Plank');
});

test('reps, time and weight are read apart', () => {
  assert.deepEqual(lineStats({ did: '3 × 8', extra: '60 kg' }), { reps: 24, secs: null, weight: 60, unit: 'kg' });
  assert.deepEqual(lineStats({ did: '0:45' }), { reps: null, secs: 45, weight: null, unit: null });
  assert.deepEqual(lineStats({ did: '3 × 20 s each side' }), { reps: null, secs: 60, weight: null, unit: null });
  assert.deepEqual(lineStats({ did: '20 kg' }), { reps: null, secs: null, weight: 20, unit: 'kg' });
  assert.deepEqual(lineStats({ did: '✓' }), { reps: null, secs: null, weight: null, unit: null });
});

test('groups add up their sets, and only different exercises get lines of their own', () => {
  const sessions = [
    { date: '2026-11-01', log: [{ name: 'Push-ups', did: '10, 8', sets: [{ did: '10' }, { did: '8' }] }] },
    { date: '2026-11-08', log: [{ name: 'Push-ups', did: '12' }] },
    { date: '2026-11-15', log: [{ name: 'Push-ups', did: '12, 10, 6', sets: [{ did: '12', extra: '5 kg' }, { did: '10', label: 'Wide push-ups' }, { did: '6' }] }] },
  ];
  const [g] = progressGroups(['Push-ups'], sessions);
  assert.deepEqual(g.totals.map(t => t.reps), [18, 12, 28]);
  assert.deepEqual(g.totals.map(t => t.sets), [2, 1, 3]);
  assert.deepEqual(g.totals.map(t => t.weight), [null, null, 5]);
  assert.deepEqual(g.lines.map(l => l.name), ['Push-ups', 'Wide push-ups']);
  assert.deepEqual(g.lines[0].at.map(x => x?.stats.reps ?? null), [18, 12, 18]);
  assert.deepEqual(g.lines[1].at.map(x => x?.stats.reps ?? null), [null, null, 10]);
});

test('moves named alike are one exercise, their reps added up', () => {
  const sessions = [
    { date: '2026-11-01', log: [{ name: 'Squat', did: '10' }, { name: 'Squat (2)', did: '8' }] },
    { date: '2026-11-08', log: [{ name: 'Squats', did: '12' }, { name: 'Sqaut', did: '10' }, { name: 'Bench press', did: '8' }] },
  ];
  const groups = progressGroups(['Squat', 'Squat (2)', 'Bench press'], sessions);
  assert.deepEqual(groups.map(g => g.name), ['Squat', 'Bench press']);
  assert.deepEqual(groups[0].totals.map(t => t.reps), [18, 22]);
  assert.deepEqual(groups[0].lines.map(l => l.name), ['Squat']);
});

test('exercise names match past numbers, plurals, punctuation and one slip', () => {
  assert.ok(sameExercise('Squat (2)', 'squats'));
  assert.ok(sameExercise('Push-ups', 'Push up'));
  assert.ok(sameExercise('Deadlift', 'Deadlfit'));
  assert.ok(sameExercise('Rows', 'Row (2)'));
  assert.ok(!sameExercise('Plank', 'Side plank'));
  assert.ok(!sameExercise('Curl', 'Hurl'));
  assert.equal(exerciseKey('Squats (3)'), 'squat');
});
