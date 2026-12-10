// Every pattern worth showing, in one list, for Home, the all-patterns page, the banner and the
// notification. Each opens its own page (views/insight.js) by id. Most telling first: how pain has moved
// lately, what comes before flares, changes to routines, then exercise on the day, weeks, delays, combinations, routines started
// and weekdays.
import * as R from './repos.js';
import { localDate, parseDate } from './dates.js';
import { findInsights, subjectPhrase } from './insights.js';
import { flareRunUp, routineShifts, weeklyPatterns, changeShifts, monthTrend, weekdayPattern, sameDayPatterns } from './patterns.js';
import { meaningfulChanges } from './routine-changes.js';

/** "30%": a change as a share of the pain before it. */
export const pct = (delta, before) => `${Math.round((Math.abs(delta) / Math.max(before, 0.1)) * 100)}%`;
const lower = n => (/^[A-Z][a-z]*(?![A-Za-z]*[A-Z])\b/.test(n) ? n[0].toLowerCase() + n.slice(1) : n);
const cap = s => s[0].toUpperCase() + s.slice(1);
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// The shuffle tests take a moment, so the list is worked out once for each state of the diary
let cached = { key: null, list: [] };

/** [{ id, kind, title, bad }] for the whole diary as it is today. */
export function allPatterns(data = R.snapshot(), factors = R.factors.all(), today = localDate()) {
  const key = [today, data.dailyEntries.length, data.dailyEntries.reduce((n, e) => n + (e.painScore ?? 0), 0), data.factorLogs.length,
    (data.routineCompletions ?? []).length, (data.healthDays ?? []).length, (data.routineChanges ?? []).length, factors.length].join('|');
  if (cached.key === key) return cached.list;
  const out = [];
  const month = monthTrend(data, today);
  if (month) out.push({ id: 'month', kind: 'trend', title: `Pain is ${month.delta < 0 ? 'down' : 'up'} ${pct(month.delta, month.before)} on the month before`, bad: month.delta > 0 });
  const flare = flareRunUp(data, factors, today);
  if (flare) out.push({ id: 'flare', kind: 'flare', title: flare.k === flare.n ? `Last ${flare.n} flares followed ${subjectPhrase(flare.subject)}` : `${cap(subjectPhrase(flare.subject))} before most flares`, bad: true });
  const changes = meaningfulChanges(data.routineChanges ?? [], R.routines.doneDays());
  for (const c of changeShifts(data, changes, today).slice(0, 2)) {
    const move = c.change.summary.replace(/^Added /, '');
    out.push({ id: `change.${c.change.routineId}.${c.change.date}`, kind: 'trend', title: `Pain is ${c.delta < 0 ? 'down' : 'up'} ${pct(c.delta, c.before)} since you added ${lower(move)}`, bad: c.delta > 0 });
  }
  for (const d of sameDayPatterns(data, today)) {
    const when = d.subject.id === 'derived-intensity' ? 'on days with a hard workout' : 'on days you exercise';
    out.push({ id: `lag.${d.subject.id}.0`, kind: 'lag', title: `Pain is ${pct(d.delta, d.before)} ${d.delta < 0 ? 'lower' : 'higher'} ${when}`, bad: d.delta > 0 });
  }
  for (const w of weeklyPatterns(data, today)) {
    const what = w.subject.id === 'derived-intensity' ? 'harder workouts' : 'more exercise';
    out.push({ id: `week.${w.subject.id}`, kind: 'week', title: `Pain is ${pct(w.delta, w.before)} ${w.delta < 0 ? 'lower' : 'higher'} in weeks with ${what}`, bad: w.delta > 0 });
  }
  for (const x of findInsights(data, factors, today, 6)) out.push({ id: x.id, kind: x.kind, title: x.title, bad: x.delta > 0 });
  for (const t of routineShifts(data, R.routines.all(), R.routines.doneDays(), today).slice(0, 2)) {
    out.push({ id: `trend.${t.routine.id}`, kind: 'trend', title: `Pain is ${t.delta < 0 ? 'down' : 'up'} ${pct(t.delta, t.before)} since ${t.routine.name}`, bad: t.delta > 0 });
  }
  const wd = weekdayPattern(data, today);
  if (wd) out.push({ id: 'weekday', kind: 'weekday', title: `${WEEKDAYS[wd.day]}s are your ${wd.delta > 0 ? 'hardest' : 'easiest'} day`, bad: wd.delta > 0 });
  cached = { key, list: out };
  return out;
}

/** Patterns not yet looked at (or bannered), newest kinds first. */
export function newPatterns(list = allPatterns()) {
  const seen = R.settings().patternsSeen ?? {};
  return list.filter(p => !seen[p.id]);
}
/** Marks a pattern as seen, so its banner and notification go. */
export function markPatternSeen(id) {
  const seen = R.settings().patternsSeen ?? {};
  if (!seen[id]) R.setSettings({ patternsSeen: { ...seen, [id]: localDate() } });
}
