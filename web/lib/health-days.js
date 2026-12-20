// Turns what HealthKit hands back into one row per day. Pure, unit-tested in test/health-days.test.js.
import { localDate } from './dates.js';

const dayOf = iso => localDate(new Date(iso));
const round = (v, dp = 0) => Math.round(v * 10 ** dp) / 10 ** dp;

/** Totals per day: { date → sum of value }, by each sample's start. */
export function sumByDay(samples) {
  const m = new Map();
  for (const x of samples) if (Number.isFinite(x.value)) m.set(dayOf(x.startDate), (m.get(dayOf(x.startDate)) ?? 0) + x.value);
  return m;
}

/** Averages per day: { date → mean value }. */
export function averageByDay(samples) {
  const m = new Map();
  for (const x of samples) {
    if (!Number.isFinite(x.value)) continue;
    const d = dayOf(x.startDate), [sum, n] = m.get(d) ?? [0, 0];
    m.set(d, [sum + x.value, n + 1]);
  }
  return new Map([...m].map(([d, [sum, n]]) => [d, sum / n]));
}

/** Hours with a stand logged by Apple Watch, per day. */
export function standHoursByDay(samples) {
  const m = new Map();
  for (const x of samples) if (x.standState === 'stood' || (x.standState == null && x.value === 1)) m.set(dayOf(x.startDate), (m.get(dayOf(x.startDate)) ?? 0) + 1);
  return m;
}

/** "highIntensityIntervalTraining" → "High intensity interval training" */
export const workoutName = type => {
  const words = String(type ?? 'other').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words[0].toUpperCase() + words.slice(1);
};

/**
 * Workouts per day, as { type, name, minutes, km?, start }. A workout recorded by both the Watch and
 * an app (Strava, a surf app) shows up twice; any that overlaps an earlier one of the same type is dropped.
 */
export function workoutsByDay(workouts) {
  const m = new Map(), kept = [];
  for (const w of [...workouts].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    const start = +new Date(w.startDate), end = +new Date(w.endDate);
    if (!(end > start)) continue;
    if (kept.some(k => k.type === w.workoutType && start < k.end && end > k.start)) continue;
    kept.push({ type: w.workoutType, start, end });
    const d = dayOf(w.startDate);
    const row = { type: w.workoutType, name: workoutName(w.workoutType), minutes: round((w.duration ?? (end - start) / 1000) / 60), start: w.startDate };
    if (w.totalDistance > 0) row.km = round(w.totalDistance / 1000, 1);
    m.set(d, [...(m.get(d) ?? []), row]);
  }
  return m;
}

// Which check-in items a workout type fits: [workout type, words in the item's name]
const WORKOUT_ITEMS = [
  [/^surf/, /surf/], [/^swim/, /swim/], [/^running|^track/, /\brun|jog/], [/cycl|biking|handcycling/, /cycl|bike|biking|\bride|riding/],
  [/^walking$/, /walk/], [/^hiking/, /hike|hiking|bushwalk|trek/], [/^yoga/, /yoga/], [/^pilates/, /pilates/],
  [/strength|weightlifting|crosstraining/, /gym|weight|strength|lift/], [/^rowing/, /\brow/], [/climbing/, /climb|boulder/],
  [/^tennis/, /tennis/], [/boxing/, /box/], [/danc/, /danc/], [/^soccer/, /soccer|football/], [/^golf/, /golf/],
  [/skiing|snowboard/, /\bski|snowboard/], [/martialarts/, /martial|jiu|bjj|karate|judo/],
];

/**
 * Check-in items a day's workouts already answer, as Map factorId → amount: minutes for a timed item,
 * how many workouts for a counted one, and done for a yes/no one. Each item matches at most once.
 */
export function workoutTicks(workouts, factors) {
  const out = new Map();
  for (const f of factors) {
    if (!['minutes', 'count', 'yesno'].includes(f.measureType)) continue;
    const name = String(f.name ?? '').toLowerCase();
    const fits = (workouts ?? []).filter(w => WORKOUT_ITEMS.some(([type, words]) => type.test(String(w.type).toLowerCase()) && words.test(name)));
    if (!fits.length) continue;
    const minutes = Math.round(fits.reduce((n, w) => n + (w.minutes ?? 0), 0));
    out.set(f.id, f.measureType === 'minutes' ? minutes : f.measureType === 'count' ? fits.length : 1);
  }
  for (const [id, v] of out) if (!(v > 0)) out.delete(id);
  return out;
}

const workoutMinutes = d => (d?.workouts ? d.workouts.reduce((n, w) => n + (w.minutes ?? 0), 0) : null);

/**
 * The other things Apple Health brings in, as optional lines on Home's chart: what each day's value is,
 * how it's scaled (0 to 1) and how it reads. warm: more is worse (drawn in warm colours).
 */
export const HEALTH_LINES = [
  { key: 'workouts', title: 'Workouts', value: workoutMinutes, top: vals => Math.max(60, ...vals), fmt: (v, d) => (v ? `${d.workouts.map(w => w.name).join(', ')} · ${v} min` : 'None') },
  { key: 'walkingKm', title: 'Walking distance', value: d => d?.walkingKm ?? null, top: vals => Math.max(5, ...vals), fmt: v => `${v} km` },
  { key: 'standHours', title: 'Stand hours', value: d => d?.standHours ?? null, top: () => 16, fmt: v => `${v} h` },
  { key: 'exerciseMinutes', title: 'Exercise minutes', value: d => d?.exerciseMinutes ?? null, top: vals => Math.max(60, ...vals), fmt: v => `${v} min` },
  { key: 'restingHeartRate', title: 'Resting heart rate', warm: true, value: d => d?.restingHeartRate ?? null, bottom: 40, top: vals => Math.max(90, ...vals), fmt: v => `${v} bpm` },
  { key: 'hrvMs', title: 'Heart rate variability', value: d => d?.hrvMs ?? null, top: vals => Math.max(100, ...vals), fmt: v => `${v} ms` },
];

/** How many days have a value for each of an extra's fields, by the Apple Health screen's switch key. */
export const EXTRA_FIELDS = { workouts: ['workouts'], stand: ['standHours'], exercise: ['exerciseMinutes'], distance: ['walkingKm'], heart: ['restingHeartRate', 'hrvMs'] };
export const daysWith = (days, fields) => days.filter(d => fields.some(f => (Array.isArray(d[f]) ? d[f].length : d[f] != null))).length;

/** Minutes covered by a set of [start, end] ms spans, overlaps counted once. */
export function covered(spans) {
  let total = 0, end = -Infinity;
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total / 60_000;
}

const SESSION_GAP = 2 * 3600_000;

/**
 * Nightly sleep from HealthKit sleep samples: { date → { hours, inBed, source } }.
 *
 * Each app or device's samples are grouped into sleeps (pieces less than two hours apart), and a whole
 * sleep counts toward the morning you woke up, so Apple Watch's stages from before midnight don't land
 * on the day before. A daytime nap (under three hours, ending between 11am and 9pm) is left out.
 *
 * When more than one thing recorded the night (Apple Watch and an Oura ring, say), the one that saw the
 * most sleep is used, rather than adding them up. Time asleep wins over time in bed, which is all an
 * iPhone on its own records; time in bed is used only when nothing recorded an hour asleep.
 */
export function nightsFromSleep(samples) {
  const bySource = new Map();
  for (const x of samples) {
    if (x.sleepState === 'awake') continue;
    const a = +new Date(x.startDate), b = +new Date(x.endDate);
    if (!(b > a)) continue;
    const src = x.sourceName ?? '';
    if (!bySource.has(src)) bySource.set(src, []);
    bySource.get(src).push({ a, b, inBed: x.sleepState === 'inBed' });
  }
  const totals = new Map(); // date → source → { asleep, inBed } minutes
  for (const [src, list] of bySource) {
    list.sort((x, y) => x.a - y.a);
    const sessions = [];
    for (const s of list) {
      const cur = sessions.at(-1);
      if (cur && s.a <= cur.end + SESSION_GAP) { cur.parts.push(s); cur.end = Math.max(cur.end, s.b); } else sessions.push({ start: s.a, end: s.b, parts: [s] });
    }
    for (const { start, end, parts } of sessions) {
      const hour = new Date(end).getHours();
      if (end - start < 3 * 3600_000 && hour >= 11 && hour < 21) continue;
      const date = localDate(new Date(end));
      const asleep = covered(parts.filter(p => !p.inBed).map(p => [p.a, p.b]));
      const inBed = covered(parts.filter(p => p.inBed).map(p => [p.a, p.b]));
      if (!totals.has(date)) totals.set(date, new Map());
      const t = totals.get(date).get(src) ?? { asleep: 0, inBed: 0 };
      totals.get(date).set(src, { asleep: t.asleep + asleep, inBed: t.inBed + inBed });
    }
  }
  const nights = new Map();
  for (const [date, srcs] of totals) {
    const list = [...srcs];
    const [aSrc, a] = list.reduce((best, x) => (x[1].asleep > best[1].asleep ? x : best));
    const [bSrc, b] = list.reduce((best, x) => (x[1].inBed > best[1].inBed ? x : best));
    if (a.asleep >= 60) nights.set(date, { hours: round(a.asleep / 60, 1), inBed: false, source: aSrc });
    else if (b.inBed >= 60) nights.set(date, { hours: round(b.inBed / 60, 1), inBed: true, source: bSrc });
  }
  return nights;
}
