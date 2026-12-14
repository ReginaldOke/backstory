import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextActiveTime, isRealMovement, nextReminderTime, evaluateWake, stillMinutes, learnTravel, clearOfTravel, satToday, addStill, nextSitNudge, sitLead } from '../web/lib/reminders-core.js';

const allDays = (start = '08:00', end = '22:00') => Array.from({ length: 7 }, () => ({ on: true, start, end }));
const cfg = { intervalMin: 45, minWalkMin: 2, minSteps: 150, snoozeMin: 10, activeHours: allDays() };
const at = (h, m = 0, day = 28) => new Date(2026, 9, day, h, m); // 28 Oct 2026 is a Wednesday

test('inside active hours returns the same time', () => {
  assert.deepEqual(nextActiveTime(at(10), cfg.activeHours), at(10));
});

test('before start moves to start; after end moves to next day start', () => {
  assert.deepEqual(nextActiveTime(at(6), cfg.activeHours), at(8));
  assert.deepEqual(nextActiveTime(at(22, 30), cfg.activeHours), at(8, 0, 29));
});

test('skips inactive days', () => {
  const hours = allDays();
  hours[4].on = false; // Thursday 29 Oct
  assert.deepEqual(nextActiveTime(at(23), hours), at(8, 0, 30));
});

test('returns null when no day is active', () => {
  assert.equal(nextActiveTime(at(10), allDays().map(d => ({ ...d, on: false }))), null);
});

test('real movement thresholds', () => {
  assert.equal(isRealMovement({ type: 'walking', minutes: 2, steps: 0 }, cfg), true);
  assert.equal(isRealMovement({ type: 'walking', minutes: 1, steps: 90 }, cfg), false);
  assert.equal(isRealMovement({ type: 'unknown', minutes: 1, steps: 150 }, cfg), true);
  assert.equal(isRealMovement({ type: 'automotive', minutes: 30, steps: 0 }, cfg), false);
});

test('next reminder is the interval after movement, respecting pause and active hours', () => {
  assert.deepEqual(nextReminderTime(at(10), cfg), at(10, 45));
  assert.deepEqual(nextReminderTime(at(10), cfg, at(12).toISOString()), at(12));
  assert.deepEqual(nextReminderTime(at(21, 30), cfg), at(8, 0, 29));
});

test('a walk reschedules the reminder from when the walk ended', () => {
  const d = evaluateWake({ now: at(10, 20), samples: [{ type: 'walking', minutes: 5, steps: 500, end: at(10, 15).toISOString() }], cfg, pendingAt: at(10, 30) });
  assert.equal(d.action, 'reschedule');
  assert.deepEqual(d.at, at(11, 0));
  assert.deepEqual(d.movementEndedAt, at(10, 15));
});

test('a short walk leaves the pending reminder alone', () => {
  const d = evaluateWake({ now: at(10, 20), samples: [{ type: 'walking', minutes: 1, steps: 80, end: at(10, 15).toISOString() }], cfg, pendingAt: at(10, 30) });
  assert.equal(d.action, 'keep');
});

test('a due reminder is pushed back while driving', () => {
  const d = evaluateWake({ now: at(10, 31), samples: [], cfg, pendingAt: at(10, 30), drivingNow: true });
  assert.equal(d.action, 'pushBack');
  assert.deepEqual(d.at, at(10, 41));
});

test('still time starts at the start of the day, so the night is not counted', () => {
  const lastNight = at(21, 0, 27).toISOString();
  assert.equal(stillMinutes(lastNight, at(9, 30), cfg.activeHours), 90);
  assert.equal(stillMinutes(at(9).toISOString(), at(9, 50), cfg.activeHours), 50);
  assert.equal(stillMinutes(null, at(8, 45), cfg.activeHours), 45);
  const off = allDays().map(d => ({ ...d, on: false }));
  assert.equal(stillMinutes(null, at(8, 45), off), null);
});

// A train each weekday morning, 8:10 to 8:40, on 26, 27 and 28 Oct (Monday to Wednesday)
const train = d => ({ type: 'automotive', start: at(8, 10, d).toISOString(), end: at(8, 40, d).toISOString() });

test('a journey seen on two or more weekdays is learned, padded either side', () => {
  const travel = learnTravel([train(26), train(27)], at(12, 0, 28));
  assert.deepEqual(travel.weekday, [[8 * 60, 8 * 60 + 50]]);
  assert.deepEqual(travel.weekend, []);
});

test('a journey seen once, or a short hop, is not learned', () => {
  assert.deepEqual(learnTravel([train(26)], at(12, 0, 28)).weekday, []);
  const hop = d => ({ type: 'automotive', start: at(8, 10, d).toISOString(), end: at(8, 13, d).toISOString() });
  assert.deepEqual(learnTravel([hop(26), hop(27)], at(12, 0, 28)).weekday, []);
});

test('a nudge that lands on the usual train moves to just after it', () => {
  const travel = learnTravel([train(26), train(27)], at(12, 0, 28));
  assert.deepEqual(clearOfTravel(at(8, 20, 29), travel), at(8, 55, 29));
  assert.deepEqual(clearOfTravel(at(10, 0, 29), travel), at(10, 0, 29));
  // The weekend has its own times
  assert.deepEqual(clearOfTravel(at(8, 20, 31), travel), at(8, 20, 31));
  assert.deepEqual(nextReminderTime(at(7, 30, 29), { ...cfg, activeHours: allDays('07:00') }, null, travel), at(8, 55, 29));
});

// ---------- Learned sitting limit ----------
const iso = d => d.toISOString();

test('a day of sitting counts the stretches so far plus the one under way, from the start of the hours', () => {
  // Still since 8:00 (nudge hours start), moved at 11:00 for a while: 3 h counted
  let sit = addStill(null, null, at(11), cfg.activeHours);
  assert.deepEqual(sit, { date: '2026-10-28', min: 180 });
  // Sat again from 11:30: by 13:00 that's 4 h 30 min
  assert.equal(satToday(sit, iso(at(11, 30)), at(13), cfg.activeHours), 270);
  // A new day starts again
  assert.equal(satToday(sit, iso(at(11, 30)), at(9, 0, 29), cfg.activeHours), 60);
  // Before the hours start, only what's been counted
  assert.equal(satToday(sit, iso(at(11, 30)), at(7), cfg.activeHours), 180);
});

test('the stronger nudges start an hour before the limit, then come ten minutes apart, three in all', () => {
  assert.equal(sitLead(360), 60);
  assert.equal(sitLead(120), 30);
  // 4 h sat at 13:00 with a 6 h limit: the first is due at 14:00 if you keep sitting
  assert.deepEqual(nextSitNudge({ now: at(13), sat: 240, limitMin: 360, sent: null, cfg }), at(14));
  // Already past it: straight away
  assert.deepEqual(nextSitNudge({ now: at(15), sat: 330, limitMin: 360, sent: null, cfg }), at(15));
  const sent = { date: '2026-10-28', n: 1, at: iso(at(14)) };
  assert.deepEqual(nextSitNudge({ now: at(14, 2), sat: 302, limitMin: 360, sent, cfg }), at(14, 10));
  assert.equal(nextSitNudge({ now: at(14, 30), sat: 330, limitMin: 360, sent: { ...sent, n: 3 }, cfg }), null);
  // Yesterday's run doesn't count today
  assert.deepEqual(nextSitNudge({ now: at(13, 0, 29), sat: 300, limitMin: 360, sent: { ...sent, n: 3 }, cfg }), at(13, 0, 29));
});

test('stronger nudges keep to today\'s hours and wait out a pause', () => {
  const hours = { ...cfg, activeHours: allDays('08:00', '17:00') };
  // Would land at 18:00, after the hours: none today
  assert.equal(nextSitNudge({ now: at(16), sat: 240, limitMin: 360, sent: null, cfg: hours }), null);
  assert.deepEqual(nextSitNudge({ now: at(13), sat: 330, limitMin: 360, sent: null, cfg, pausedUntil: iso(at(14)) }), at(14));
});
