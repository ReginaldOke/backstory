// Every pattern worth showing, in one list, for Home, the all-patterns page, the banner and the
// notification. Each opens its own page (views/insight.js) by id. Most telling first: how pain has moved
// lately, what comes before flares, changes to routines, then exercise on the day, weeks, delays, combinations, routines started
// and weekdays.
import * as R from './repos.js';
import { localDate, addDays } from './dates.js';
import { routineShifts, weeklyPatterns, changeShifts, monthTrend, weekdayPattern } from './patterns.js';
import { meaningfulChanges } from './routine-changes.js';
import { engineFor } from './engine.js';
import { findingRows, pts } from './engine-words.js';

const lower = n => (/^[A-Z][a-z]*(?![A-Za-z]*[A-Z])\b/.test(n) ? n[0].toLowerCase() + n.slice(1) : n);
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** "0.6 lower", "1.2 higher": a change in points. */
const moved = d => `${pts(Math.abs(d))} ${d < 0 ? 'lower' : 'higher'}`;

/** The pattern engine's analysis of the whole diary as it is today (worked out once per state of the diary). */
export const engineNow = (data = R.snapshot(), factors = R.factors.all(), today = localDate()) => engineFor(data, factors, today);

// The list is worked out once for each state of the diary
let cached = { key: null, list: [] };

/** [{ id, kind, title, bad, href, meta, confidence }] for the whole diary as it is today. */
const SURE = { Strong: 3, Moderate: 2, 'Worth watching': 1 };

export function allPatterns(data = R.snapshot(), factors = R.factors.all(), today = localDate()) {
  const result = engineNow(data, factors, today);
  const key = [result, (data.routineChanges ?? []).length, (data.routineCompletions ?? []).length].join('|');
  if (cached.key === key && cached.result === result) return cached.list;
  const out = [];
  const add = x => out.push({ href: `#/insight/${x.id}`, meta: null, confidence: null, ...x });
  const month = monthTrend(data, today);
  if (month) add({ id: 'month', kind: 'trend', title: `Pain is ${moved(month.delta)} than the month before`, bad: month.delta > 0 });
  for (const row of findingRows(result)) out.push(row);
  const changes = meaningfulChanges(data.routineChanges ?? [], R.routines.doneDays());
  for (const c of changeShifts(data, changes, today).slice(0, 2)) {
    const move = c.change.summary.replace(/^Added /, '');
    add({ id: `change.${c.change.routineId}.${c.change.date}`, kind: 'trend', title: `Pain is ${moved(c.delta)} since you added ${lower(move)}`, bad: c.delta > 0 });
  }
  for (const w of weeklyPatterns(data, today)) {
    const what = w.subject.id === 'derived-intensity' ? 'harder workouts' : 'more exercise';
    add({ id: `week.${w.subject.id}`, kind: 'week', title: `Pain is ${moved(w.delta)} in weeks with ${what}`, bad: w.delta > 0 });
  }
  for (const t of routineShifts(data, R.routines.all(), R.routines.doneDays(), today).slice(0, 2)) {
    add({ id: `trend.${t.routine.id}`, kind: 'trend', title: `Pain is ${moved(t.delta)} since you started ${t.routine.name}`, bad: t.delta > 0 });
  }
  const wd = weekdayPattern(data, today);
  if (wd) add({ id: 'weekday', kind: 'weekday', title: `${WEEKDAYS[wd.day]}s are your ${wd.delta > 0 ? 'hardest' : 'easiest'} day`, bad: wd.delta > 0 });
  // Surest first: High, then Moderate, then plain changes over time (which aren't rated), then Low; the
  // order otherwise as found
  const rank = x => SURE[x.confidence] ?? 1.5;
  out.sort((a, b) => rank(b) - rank(a));
  cached = { key, result, list: out };
  return out;
}

/** Patterns not yet looked at (or bannered), newest kinds first. */
export function newPatterns(list = allPatterns()) {
  // The first time the engine runs, what it finds was already there, so none of it is news
  if (!R.settings().engineSeen) {
    R.setSettings({ engineSeen: true, patternsSeen: { ...(R.settings().patternsSeen ?? {}), ...Object.fromEntries(list.map(p => [p.id, localDate()])) } }, { quiet: true });
    return [];
  }
  const seen = R.settings().patternsSeen ?? {};
  return list.filter(p => !seen[p.id]);
}
/** Marks a pattern as seen, so its banner and notification go. */
export function markPatternSeen(id) {
  const seen = R.settings().patternsSeen ?? {};
  if (!seen[id]) R.setSettings({ patternsSeen: { ...seen, [id]: localDate() } });
}

/**
 * Heads-ups: logged items the engine finds go with more pain (Moderate or Strong), above their usual on
 * each of the last two check-ins (the latest today or yesterday). Above usual: over the threshold when the
 * finding is about one, else over the typical amount; a yes or no counts only if it's done on fewer than
 * most days. Biggest gap first, as [{ factor, delta, amount }].
 */
export function engineRisks(data = R.snapshot(), factors = R.factors.all(), today = localDate()) {
  const last = [...new Set(data.dailyEntries.filter(e => e.date <= today && e.painScore != null).map(e => e.date))].sort().slice(-2);
  if (last.length < 2 || last[1] < addDays(today, -1)) return [];
  const out = [];
  for (const r of engineNow(data, factors, today).subjects) {
    const x = r.headline, factor = r.subject.factor;
    // A heads-up is something to act on, so only Moderate or Strong, never low confidence
    if (r.kind !== 'factor' || !x || x.diff < 0.5 || !factor || !['Moderate', 'Strong'].includes(x.confidence)) continue;
    const amount = r.measure === 'amount';
    if (!amount && r.n >= r.nDays * 0.6) continue;
    const over = x.type === 'threshold' ? x.cut : amount ? r.typical ?? 0 : 0;
    if (last.every(d => (r.subject.value(d) ?? 0) > over)) out.push({ factor, delta: x.diff, amount, confidence: x.confidence });
  }
  return out.sort((a, b) => b.delta - a.delta);
}

// Things logged as time spent sitting (Long sitting, or your own "Desk work", "On the sofa" and the like)
const SITTING = /\b(sit|sitting|seated|desk|sofa|couch|slouch)/i;

/**
 * How much sitting in a day has gone with more pain, learned from your own check-ins: the cut the engine
 * found for Long sitting (or something like it), or its usual amount when the finding is simply "with it".
 * Only Moderate or Strong findings, since this changes when you're nudged. Returns
 * { factor, limitMin, lag, confidence } or null.
 */
export function sittingLimit(data = R.snapshot(), factors = R.factors.all(), today = localDate()) {
  let best = null;
  for (const r of engineNow(data, factors, today).subjects) {
    const x = r.headline, factor = r.subject.factor;
    if (r.kind !== 'factor' || !factor || !x || x.diff < 0.5 || !['Moderate', 'Strong'].includes(x.confidence)) continue;
    if (factor.measureType !== 'minutes' || !SITTING.test(factor.name)) continue;
    // The cut where pain was measured to rise, if there is one; else the amount you usually log
    const cut = x.type === 'threshold' ? x : r.threshold?.diff >= 0.5 && r.threshold.against === 'less' ? r.threshold : null;
    const limitMin = cut ? cut.cut : r.typical;
    // Under an hour isn't a day's sitting to plan around
    if (!(limitMin >= 60)) continue;
    if (!best || x.diff > best.diff) best = { factor, limitMin: Math.round(limitMin), lag: x.lag, confidence: x.confidence, diff: x.diff };
  }
  return best;
}
