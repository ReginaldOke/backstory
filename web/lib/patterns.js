// Two more kinds of pattern for Home, alongside the delays and combinations in insights.js: what comes
// before flares, and how pain has moved since a routine started. Pure, unit-tested in test/patterns.test.js.
//
// Both are held to a clear bar before they're offered, as the diary is small and has been asked many things:
//   Flares: at least 3 flares, the same two-day run-up before at least 3 of them and three quarters of all,
//     far rarer at other times, and unlikely by chance even after counting every item tried (Bonferroni).
//   Routines: enough days before and since, done on most days since, a gap of nearly a point or more, and
//     a shuffle test that chance alone rarely matches. Pain moving after a start isn't proof the routine did it.
import { addDays, daysBetween, localDate } from './dates.js';
import { flareEpisodes, painByDate, daysSinceLogged } from './analysis.js';
import { SCORES, DAILY_DERIVED, presence, seeded, shuffled } from './insights.js';

const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const FLARE_DAYS = 120; // how far back flares are looked at
const STILL_LOGGED = 21; // days since an item was last logged, at most, for it to be looked at
const MIN_FLARES = 3, RUNUP_SHARE = 0.75, BASE_MAX = 0.4, FLARE_ALPHA = 0.05;
const TREND_BEFORE = 28, TREND_MAX_SINCE = 56, NEED_BEFORE = 10, NEED_SINCE = 14, DONE_SHARE = 0.4, TREND_GAP = 0.8, TREND_ALPHA = 0.01, SHUFFLES = 1999;

/** P(X ≥ k) for X ~ Binomial(n, q). */
export function binomialTail(k, n, q) {
  let total = 0;
  for (let i = k; i <= n; i++) {
    let c = 1;
    for (let j = 0; j < i; j++) c = (c * (n - j)) / (j + 1);
    total += c * q ** i * (1 - q) ** (n - i);
  }
  return Math.min(1, total);
}

/**
 * What tends to come in the two days before a flare: the item (or stress, or sleep) that was on the bad
 * side on both of the two days before most flares, and rarely otherwise. Null when nothing clears the bar.
 * { subject, flares: [{ start, peakPain, runUp }], k, n, base, p }, the flares newest first.
 */
export function flareRunUp(data, factors, today = localDate()) {
  const since = addDays(today, -(FLARE_DAYS - 1));
  const entries = data.dailyEntries.filter(e => e.date >= since && e.date <= today);
  const flares = flareEpisodes(entries, (data.flares ?? []).filter(f => f.timestamp.slice(0, 10) >= since)).filter(f => f.start <= today);
  if (flares.length < MIN_FLARES) return null;
  const dates = entries.filter(e => e.painScore != null).map(e => e.date).sort();
  const logged = new Set(dates);
  const flareDays = new Set(flares.flatMap(f => Array.from({ length: f.days }, (_, i) => addDays(f.start, i))));
  // Only what's still being logged, as for delays and combinations
  const subjects = [...factors.filter(f => daysSinceLogged(f.id, data, today) <= STILL_LOGGED), ...SCORES, ...DAILY_DERIVED];
  let best = null;
  for (const subject of subjects) {
    const p = presence(subject, data, dates);
    const runUp = d => logged.has(addDays(d, -1)) && logged.has(addDays(d, -2)) ? p.on(addDays(d, -1)) && p.on(addDays(d, -2)) : null;
    const seen = flares.map(f => ({ ...f, runUp: runUp(f.start) })).filter(f => f.runUp != null);
    const k = seen.filter(f => f.runUp).length, n = seen.length;
    // Other days: any day with its two days before logged, away from flares and the days just before them
    const others = dates.filter(d => !flareDays.has(d) && !flares.some(f => d === f.start || (d < f.start && daysBetween(d, f.start) <= 2))).map(runUp).filter(v => v != null);
    if (n < MIN_FLARES || k < MIN_FLARES || k / n < RUNUP_SHARE || others.length < 10) continue;
    const base = others.filter(Boolean).length / others.length;
    if (base > BASE_MAX) continue;
    const pv = binomialTail(k, n, Math.max(base, 1 / others.length));
    if (pv > FLARE_ALPHA / subjects.length) continue;
    if (!best || pv < best.p) best = { subject, flares: seen.reverse(), k, n, base, p: pv, cut: p.cut };
  }
  return best;
}

/**
 * How pain has moved since a routine was first done: [{ routine, start, before, since, delta, nBefore,
 * nSince, done, p }], only those that clear the bar, biggest change first.
 */
export function routineShifts(data, routines, doneDays, today = localDate()) {
  const pain = painByDate(data.dailyEntries);
  const out = [];
  for (const r of routines) {
    const days = [...new Set(doneDays.filter(d => d.routineId === r.id).map(d => d.date))].sort();
    if (!days.length) continue;
    const start = days[0];
    if (start > today || daysBetween(start, today) + 1 > TREND_MAX_SINCE + 30) continue;
    const before = [], sinceVals = [];
    for (let i = 1; i <= TREND_BEFORE; i++) { const v = pain.get(addDays(start, -i)); if (v != null) before.push(v); }
    for (let d = start; d <= today; d = addDays(d, 1)) { const v = pain.get(d); if (v != null) sinceVals.push(v); }
    const sinceDays = daysBetween(start, today) + 1;
    const done = days.filter(d => d <= today).length / sinceDays;
    if (before.length < NEED_BEFORE || sinceVals.length < NEED_SINCE || done < DONE_SHARE) continue;
    const delta = mean(sinceVals) - mean(before);
    if (Math.abs(delta) < TREND_GAP) continue;
    // Shuffle which days were before and since: how often does chance give a gap this big?
    const all = [...before, ...sinceVals], rand = seeded(`trend|${r.id}|${start}|${all.length}`);
    let as = 0;
    for (let i = 0; i < SHUFFLES; i++) {
      const sh = shuffled(all, rand);
      if (Math.abs(mean(sh.slice(before.length)) - mean(sh.slice(0, before.length))) >= Math.abs(delta) - 1e-9) as++;
    }
    const p = (as + 1) / (SHUFFLES + 1);
    if (p <= TREND_ALPHA) out.push({ routine: r, start, before: mean(before), since: mean(sinceVals), delta, nBefore: before.length, nSince: sinceVals.length, done, p });
  }
  return out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

// ---------- Weeks, changes, months and weekdays ----------

/** A shuffle test: how often relabelling the values gives a gap at least this big. */
function shuffleP(a, b, key, stat = (x, y) => mean(y) - mean(x)) {
  const all = [...a, ...b], rand = seeded(key), real = Math.abs(stat(a, b));
  let as = 0;
  for (let i = 0; i < SHUFFLES; i++) { const sh = shuffled(all, rand); if (Math.abs(stat(sh.slice(0, a.length), sh.slice(a.length))) >= real - 1e-9) as++; }
  return (as + 1) / (SHUFFLES + 1);
}
const corr = (xs, ys) => {
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; syy += (ys[i] - my) ** 2; });
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
};
const mondayOf = d => { const day = new Date(`${d}T12:00:00`).getDay(); return addDays(d, -((day + 6) % 7)); };

const WEEKS = 12, MIN_WEEKS = 6, MIN_WEEK_CHECKINS = 4, WEEK_R = 0.5, WEEK_ALPHA = 0.05;
/**
 * Week by week: average pain against how much (or how hard) you exercised that week, over the last 12
 * weeks. [{ subject, weeks: [{ start, pain, amount }], r, delta, p }], each a clear link across at least
 * six weeks with four or more check-ins. delta: pain in the busier half of weeks minus the quieter half.
 */
export function weeklyPatterns(data, today = localDate()) {
  const pain = painByDate(data.dailyEntries);
  const thisWeek = mondayOf(today);
  const out = [];
  for (const subject of DAILY_DERIVED) {
    const values = subject.values(data);
    const weeks = [];
    for (let w = WEEKS; w >= 1; w--) {
      const start = addDays(thisWeek, -7 * w);
      const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
      const ps = days.map(d => pain.get(d)).filter(v => v != null);
      if (ps.length < MIN_WEEK_CHECKINS) continue;
      const amounts = days.map(d => values.get(d) ?? 0);
      // Effort: the average of the days it was set; exercise: the week's total
      const set = amounts.filter(v => v > 0);
      const amount = subject.id === 'derived-intensity' ? (set.length ? mean(set) : 0) : amounts.reduce((a, b) => a + b, 0);
      weeks.push({ start, pain: mean(ps), amount });
    }
    if (weeks.length < MIN_WEEKS || new Set(weeks.map(w => w.amount)).size < 3) continue;
    const r = corr(weeks.map(w => w.amount), weeks.map(w => w.pain));
    if (Math.abs(r) < WEEK_R) continue;
    const sorted = [...weeks].sort((a, b) => a.amount - b.amount), half = Math.floor(sorted.length / 2);
    const low = sorted.slice(0, half).map(w => w.pain), high = sorted.slice(-half).map(w => w.pain);
    const p = shuffleP(low, high, `week|${subject.id}|${weeks.length}`);
    if (p > WEEK_ALPHA) continue;
    out.push({ subject, weeks, r, delta: mean(high) - mean(low), before: mean(low), p });
  }
  return out;
}

const CHANGE_BEFORE = 14, CHANGE_MAX_AFTER = 28, CHANGE_NEED = 8, CHANGE_GAP = 0.8, CHANGE_ALPHA = 0.01, CHANGE_RECENT = 60;
/**
 * Pain before and after a change to a routine ("Added squats"): the two weeks before against up to four
 * weeks after, for changes in the last two months. [{ change, before, after, delta, nBefore, nAfter, p }].
 */
export function changeShifts(data, changes, today = localDate()) {
  const pain = painByDate(data.dailyEntries);
  const out = [];
  for (const c of changes) {
    if (!/^Added /.test(c.summary) || c.date > today || daysBetween(c.date, today) > CHANGE_RECENT) continue;
    const before = [], after = [];
    for (let i = 1; i <= CHANGE_BEFORE; i++) { const v = pain.get(addDays(c.date, -i)); if (v != null) before.push(v); }
    for (let i = 0; i < CHANGE_MAX_AFTER && addDays(c.date, i) <= today; i++) { const v = pain.get(addDays(c.date, i)); if (v != null) after.push(v); }
    if (before.length < CHANGE_NEED || after.length < CHANGE_NEED) continue;
    const delta = mean(after) - mean(before);
    if (Math.abs(delta) < CHANGE_GAP) continue;
    const p = shuffleP(before, after, `change|${c.routineId}|${c.date}`);
    if (p <= CHANGE_ALPHA) out.push({ change: c, before: mean(before), after: mean(after), delta, nBefore: before.length, nAfter: after.length, p });
  }
  return out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

const MONTH = 28, MONTH_NEED = 10, MONTH_GAP = 0.6, MONTH_ALPHA = 0.01;
/** The last four weeks against the four before: { before, recent, delta, p } when pain has clearly moved, else null. */
export function monthTrend(data, today = localDate()) {
  const pain = painByDate(data.dailyEntries);
  const recent = [], before = [];
  for (let i = 0; i < MONTH; i++) { const a = pain.get(addDays(today, -i)), b = pain.get(addDays(today, -MONTH - i)); if (a != null) recent.push(a); if (b != null) before.push(b); }
  if (recent.length < MONTH_NEED || before.length < MONTH_NEED) return null;
  const delta = mean(recent) - mean(before);
  if (Math.abs(delta) < MONTH_GAP) return null;
  const p = shuffleP(before, recent, `month|${today}|${recent.length}|${before.length}`);
  return p <= MONTH_ALPHA ? { before: mean(before), recent: mean(recent), delta, nBefore: before.length, nRecent: recent.length, p } : null;
}

const SAME_DAYS = 28, SAME_NEED = 5, SAME_GAP = 0.8, SAME_ALPHA = 0.01;
/**
 * Pain on the days you exercise against the days you don't, and on hard sessions against easier ones, over
 * the last four weeks: [{ subject, more, less, before, delta, p }] where the gap is clear and chance rarely
 * matches it. "before" is the other side's average, for a percentage.
 */
export function sameDayPatterns(data, today = localDate()) {
  const pain = painByDate(data.dailyEntries);
  const dates = Array.from({ length: SAME_DAYS }, (_, i) => addDays(today, -i)).filter(d => pain.has(d));
  const out = [];
  for (const subject of DAILY_DERIVED) {
    const values = subject.values(data);
    const hard = subject.id === 'derived-intensity';
    // Effort only means something on days there was a session: hard sessions against easier ones
    const days = hard ? dates.filter(d => values.get(d) > 0) : dates;
    const more = days.filter(d => (values.get(d) ?? 0) >= (hard ? 3 : 1)).map(d => pain.get(d));
    const less = days.filter(d => (values.get(d) ?? 0) < (hard ? 3 : 1)).map(d => pain.get(d));
    if (more.length < SAME_NEED || less.length < SAME_NEED) continue;
    const delta = mean(more) - mean(less);
    if (Math.abs(delta) < SAME_GAP) continue;
    const p = shuffleP(less, more, `same|${subject.id}|${days.length}`);
    if (p > SAME_ALPHA) continue;
    out.push({ subject, more: mean(more), less: mean(less), before: mean(less), delta, nMore: more.length, nLess: less.length, p });
  }
  return out;
}

const WEEKDAY_DAYS = 84, WEEKDAY_NEED = 4, WEEKDAY_GAP = 1, WEEKDAY_ALPHA = 0.05 / 7;
/** A weekday that stands out from the rest over the last 12 weeks: { day (0 Sunday), mean, others, delta, byDay, p } or null. */
export function weekdayPattern(data, today = localDate()) {
  const byDay = Array.from({ length: 7 }, () => []);
  for (const e of data.dailyEntries) {
    if (e.painScore == null || e.date > today || daysBetween(e.date, today) >= WEEKDAY_DAYS) continue;
    byDay[new Date(`${e.date}T12:00:00`).getDay()].push(e.painScore);
  }
  if (byDay.some(d => d.length < WEEKDAY_NEED)) return null;
  let best = null;
  for (let day = 0; day < 7; day++) {
    const others = byDay.filter((_, i) => i !== day).flat(), delta = mean(byDay[day]) - mean(others);
    if (Math.abs(delta) < WEEKDAY_GAP || (best && Math.abs(delta) <= Math.abs(best.delta))) continue;
    best = { day, mean: mean(byDay[day]), others: mean(others), delta, byDay: byDay.map(d => mean(d)), p: shuffleP(others, byDay[day], `weekday|${day}|${others.length}`) };
  }
  return best && best.p <= WEEKDAY_ALPHA ? best : null;
}
