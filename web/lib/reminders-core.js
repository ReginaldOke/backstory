// Movement reminder rules. Pure, unit-tested in test/reminders.test.js.
//
// "Dead man's switch": exactly one reminder is always scheduled `intervalMin` ahead, and every wake
// pushes it back if the user has moved since the last check.
import { localDate } from './dates.js';

export function parseHM(hm) {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
}

function atMinutes(day, mins) {
  const d = new Date(day);
  d.setHours(0, 0, 0, 0);
  d.setMinutes(mins);
  return d;
}

/** Earliest time at or after `date` inside the active hours (indexed by getDay()), or null if no day is active. */
export function nextActiveTime(date, activeHours) {
  for (let i = 0; i < 8; i++) {
    const day = new Date(date.getFullYear(), date.getMonth(), date.getDate() + i);
    const ah = activeHours[day.getDay()];
    if (!ah?.on) continue;
    const start = atMinutes(day, parseHM(ah.start)), end = atMinutes(day, parseHM(ah.end));
    if (i === 0) {
      if (date < start) return start;
      if (date < end) return new Date(date);
      continue;
    }
    return start;
  }
  return null;
}

/**
 * Minutes still before a reminder, counted from the later of the last real movement and the start of
 * today's active hours, so a night's sleep never counts as sitting still.
 */
export function stillMinutes(lastMovementAt, now, activeHours) {
  const ah = activeHours?.[now.getDay()];
  const dayStart = ah?.on ? atMinutes(now, parseHM(ah.start)) : null;
  const from = Math.max(lastMovementAt ? +new Date(lastMovementAt) : -Infinity, dayStart && dayStart <= now ? +dayStart : -Infinity);
  return Number.isFinite(from) ? Math.max(0, Math.round((now - from) / 60_000)) : null;
}

/** Real movement: at least `minWalkMin` of walking/running, or at least `minSteps` steps. */
export function isRealMovement(sample, cfg) {
  const moving = sample.type === 'walking' || sample.type === 'running' || sample.type === 'cycling';
  return (moving && sample.minutes >= cfg.minWalkMin) || (sample.steps ?? 0) >= cfg.minSteps;
}

/**
 * From iPhone's motion record: when real movement last ended, or null, and whether a drive is under way.
 * periods: { type, start, end } as ISO strings; steps: taken in the last few minutes (so counts as now).
 */
export function readMotion({ periods = [], steps = 0 }, cfg, now = new Date()) {
  const samples = periods.map(p => ({ type: p.type, end: p.end, minutes: (new Date(p.end) - new Date(p.start)) / 60_000 }));
  const ends = samples.filter(s => isRealMovement(s, cfg)).map(s => +new Date(s.end));
  if (steps >= cfg.minSteps) ends.push(+now);
  const last = samples.at(-1);
  return {
    movedAt: ends.length ? new Date(Math.max(...ends)) : null,
    driving: last?.type === 'automotive' && now - new Date(last.end) < 120_000,
  };
}

const dayKind = d => (d.getDay() % 6 === 0 ? 'weekend' : 'weekday');

/**
 * When you usually travel, learned from a week of iPhone's motion record: the times of day a drive, bus
 * or train ride came up on at least two days of the same kind (weekdays, or the weekend). Each ride is
 * padded by 10 minutes either side, for the walk to the stop and a train that runs late.
 * Returns { weekday, weekend }: lists of [start, end] in minutes of the day.
 */
export function learnTravel(periods, now = new Date()) {
  const PAD = 10, days = { weekday: new Map(), weekend: new Map() };
  for (const p of periods) {
    const a = new Date(p.start), b = new Date(p.end);
    if (p.type !== 'automotive' || b - a < 5 * 60_000 || now - a > 8 * 86_400_000) continue;
    for (let d = new Date(a.getFullYear(), a.getMonth(), a.getDate()); d < b; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      const map = days[dayKind(d)], key = d.toDateString();
      if (!map.has(key)) map.set(key, new Uint8Array(1440));
      map.get(key).fill(1, Math.max(0, Math.floor((a - d) / 60_000) - PAD), Math.min(1440, Math.ceil((b - d) / 60_000) + PAD));
    }
  }
  const out = {};
  for (const [kind, map] of Object.entries(days)) {
    const count = new Uint8Array(1440);
    for (const mins of map.values()) mins.forEach((v, i) => { count[i] += v; });
    const slots = [];
    let start = -1;
    for (let i = 0; i <= 1440; i++) {
      const on = i < 1440 && count[i] >= 2;
      if (on && start < 0) start = i;
      // A whole day on the move is a trip, not a commute to plan around
      if (!on && start >= 0) { if (i - start <= 180) slots.push([start, i]); start = -1; }
    }
    out[kind] = slots;
  }
  return out;
}

/** A time that falls in one of your usual journeys moves to five minutes after it ends. */
export function clearOfTravel(at, travel) {
  const m = at.getHours() * 60 + at.getMinutes();
  const slot = travel?.[dayKind(at)]?.find(([a, b]) => m >= a && m < b);
  if (!slot) return at;
  const t = new Date(at);
  t.setHours(0, slot[1] + 5, 0, 0);
  return t;
}

/**
 * When the next reminder should fire, counting from `from` (usually the end of the last movement),
 * kept out of the times you usually travel (travel, from learnTravel).
 */
export function nextReminderTime(from, cfg, pausedUntil = null, travel = null) {
  let t = new Date(from.getTime() + cfg.intervalMin * 60_000);
  if (pausedUntil && t < new Date(pausedUntil)) t = new Date(pausedUntil);
  const at = nextActiveTime(t, cfg.activeHours);
  return at && nextActiveTime(clearOfTravel(at, travel), cfg.activeHours);
}

/**
 * The rescheduling rule that runs on every wake.
 * samples: motion since the last wake, as { type, end, minutes, steps }.
 * Returns { action: 'reschedule' | 'pushBack' | 'keep', at?, movementEndedAt? }.
 */
export function evaluateWake({ now, samples, cfg, pausedUntil = null, pendingAt = null, drivingNow = false, travel = null }) {
  const moves = samples.filter(s => isRealMovement(s, cfg));
  if (moves.length) {
    const end = new Date(Math.max(...moves.map(s => +new Date(s.end))));
    return { action: 'reschedule', at: nextReminderTime(end, cfg, pausedUntil, travel), movementEndedAt: end };
  }
  // Don't fire mid-journey (a drive, a bus, a train): push back and check again shortly
  if (pendingAt && pendingAt <= now && drivingNow) {
    return { action: 'pushBack', at: nextActiveTime(new Date(+now + cfg.snoozeMin * 60_000), cfg.activeHours) };
  }
  return { action: 'keep' };
}

// ---------- Learned sitting limit ----------
// When check-ins show that past so many hours of sitting your pain tends to be higher, the nudges come
// sooner as a day's sitting nears that: three, ten minutes apart, starting a while before the limit,
// and they stop once you move.
export const SIT_BURST = 3, SIT_GAP = 10;

/** How long before the limit they start: an hour, or less for a short limit (at least half an hour). */
export const sitLead = limitMin => Math.max(30, Math.min(60, Math.round(limitMin * 0.2 / 15) * 15));

/** Whether `at` falls inside that day's nudge hours. */
const inHours = (at, activeHours) => { const n = nextActiveTime(at, activeHours); return !!n && +n === +at; };

/**
 * Minutes still so far today: the stretches already counted (sit: { date, min }) and the one under way.
 * Outside the nudge hours only what's been counted.
 */
export function satToday(sit, lastMovementAt, now, activeHours) {
  const done = sit?.date === localDate(now) ? sit.min : 0;
  return done + (inHours(now, activeHours) ? stillMinutes(lastMovementAt, now, activeHours) ?? 0 : 0);
}

/** Adds a still stretch that ended at `to` (when movement began) to the day's count, which starts again each day. */
export function addStill(sit, lastMovementAt, to, activeHours) {
  const date = localDate(to), base = sit?.date === date ? sit.min : 0;
  const add = inHours(to, activeHours) ? stillMinutes(lastMovementAt, to, activeHours) ?? 0 : 0;
  return { date, min: base + add };
}

/**
 * When the next of the stronger nudges is due, or null: as today's sitting reaches the limit less the
 * lead, then every ten minutes after the last one until three have gone (sent: { date, n, at }).
 * Kept to today's nudge hours, out of a pause and the times you usually travel.
 */
export function nextSitNudge({ now, sat, limitMin, sent, cfg, pausedUntil = null, travel = null }) {
  const n = sent?.date === localDate(now) ? sent.n : 0;
  if (n >= SIT_BURST) return null;
  let t = n > 0
    ? new Date(Math.max(+now, +new Date(sent.at) + SIT_GAP * 60_000))
    : new Date(+now + Math.max(0, limitMin - sitLead(limitMin) - sat) * 60_000);
  if (pausedUntil && t < new Date(pausedUntil)) t = new Date(pausedUntil);
  t = clearOfTravel(t, travel);
  // A day's sitting starts again tomorrow, so only today counts
  return inHours(t, cfg.activeHours) && localDate(t) === localDate(now) ? t : null;
}
