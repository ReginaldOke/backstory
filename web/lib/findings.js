// What the Patterns view shows: findings about timing, change, amount, rhythm and what's likely next,
// each tested against chance and labelled by how sure it is (Strong, Clear, Early sign). Descriptive ones
// (the range so far, this week against last) need no test and keep the view from ever being empty.
// Associations only, never causes. Pure: story from story.js, tested in test/findings.test.js.
import { parseDate, daysBetween } from './dates.js';
import { flareEpisodes } from './analysis.js';
import { adjustMany, mean, sd, median, welch, ols, rankCorrelate, varianceRatio, signTest, sureness, seeded, shuffle, blockShuffle, permutationP } from './stats.js';

const round1 = v => Math.round(v * 10) / 10;
const short = d => parseDate(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const lower = n => (/^[A-Z][a-z]/.test(n) ? n[0].toLowerCase() + n.slice(1) : n);
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MORE = { sleep: 'better sleep', stress: 'higher stress', 'derived-exercise': 'more exercise', 'derived-steps': 'more steps', 'derived-sleephours': 'more sleep' };
const kick = (what, p) => (p == null ? what : `${what} · ${sureness(p)}`);

/**
 * All the findings worth showing, best first, as stops for the view:
 * { id, kind, kicker, title, body, tone, span: [a, b], lineId?, mark?, weekday?, flares?, trend?, forecast?, callout?, routineId? }.
 * changes: meaningful routine changes [{ routineId, date, summary, name }]. firsts: Map factorId → first logged date.
 */
export function findingsOf(story, { changes = [], firsts = new Map(), names = new Map(), flares = [] } = {}) {
  const n = story.days.length, pain = story.days.map(d => d.pain);
  const logged = pain.flatMap((p, k) => (p == null ? [] : [k]));
  if (!logged.length) return [];
  const usual = median(logged.map(k => pain[k]));
  const out = [];
  const add = f => f && out.push(f);
  const span = (a, b) => [Math.max(0, a), Math.min(n - 1, b)];

  add(forecast(story, pain, logged, usual, span));
  const shift = recentShift(story, pain, logged, changes, firsts, names, span);
  add(shift);
  if (!shift) add(trend(pain, logged, n, span));
  add(sinceStart(story, pain, logged, n, span));
  for (const l of story.lines) add(amount(l, pain, span, n));
  add(commonDays(story, pain, logged, span, true));
  add(commonDays(story, pain, logged, span, false));
  add(flareFrequency(story, pain, flares, n, span));
  add(flareRecovery(story, pain, flares, usual, span));
  const wd = weekday(story, pain, logged, span);
  add(wd);
  if (!wd || (wd.weekday !== 0 && wd.weekday !== 6)) add(weekend(story, pain, logged, span));
  add(steadiness(pain, logged, n, span));
  add(bestWeek(pain, logged, n, span));
  // Nothing tested has shown yet (early days, or a quiet diary): say what the days themselves show
  if (out.length < 2) add(thisWeek(pain, n, span));
  if (out.length < 2) add(soFar(story, pain, logged, span));
  if (!out.length) add(lately(pain, logged, n, span));
  return out;
}

/**
 * Tomorrow's pain (or today's, before today's check-in), from the last check-in's pain and, where it
 * helps, the thing that most foretells the next day. Least squares on each pair of days in a row; shown
 * only when it explains at least a tenth of the day-to-day swing, with an 80% range from what it missed.
 */
function forecast(story, pain, logged, usual, span) {
  const n = pain.length, L = logged.at(-1);
  if (L < n - 2) return null;
  const pairs = logged.filter(k => k + 1 < n && pain[k + 1] != null);
  if (pairs.length < 10) return null;
  const y = pairs.map(k => pain[k + 1]);
  let model = ols(pairs.map(k => [pain[k]]), y), line = null;
  // A thing logged that day, if knowing it makes the next day clearer
  for (const l of story.lines.filter(x => x.lag === 1)) {
    const ok = pairs.filter(k => l.raw[k] != null);
    if (ok.length < 12 || l.raw[L] == null) continue;
    const m = ols(ok.map(k => [pain[k], l.raw[k]]), ok.map(k => pain[k + 1]));
    if (m && m.p[2] < 0.1 && m.r2 > (model?.r2 ?? 0) + 0.03) { model = m; line = l; }
  }
  if (!model || model.r2 < 0.1) return null;
  const mid = Math.max(0, Math.min(10, model.predict(line ? [pain[L], line.raw[L]] : [pain[L]])));
  const half = 1.28 * model.residSd;
  const lo = Math.max(0, Math.round(mid - half)), hi = Math.min(10, Math.round(mid + half));
  const when = L === n - 1 ? 'Tomorrow' : 'Today';
  const tone = mid > usual + 0.75 ? 'bad' : mid < usual - 0.75 ? 'good' : 'now';
  return {
    id: 'forecast', kind: 'forecast', tone, kicker: 'What’s likely next', span: [Math.max(0, L - 9), L + 3], lineId: line?.id,
    title: `${when} looks like about ${Math.round(mid)}/10`,
    body: `Likely ${lo === hi ? `around ${lo}` : `between ${lo} and ${hi}`}, going by ${L === n - 1 ? 'today' : 'yesterday'}’s pain${line ? ` and ${lower(line.name)}` : ''}.`,
    forecast: { from: L, i: L + 1, mid, lo, hi }, routine: tone === 'bad',
  };
}

/**
 * A step change lately: the split where the check-ins after it (up to the last 40) differ most from the
 * ones before (up to 24), by Welch's t. Its p-value comes from shuffling the check-ins in runs of four and
 * finding the biggest split again each time, so searching many splits and days that run together are both
 * allowed for. Something that changed in your routines, or a new thing logged, within five days is named.
 */
function recentShift(story, pain, logged, changes, firsts, names, span) {
  const n = pain.length;
  const ks = logged.filter(k => k >= n - 75);
  if (ks.length < 14) return null;
  const vals = ks.map(k => pain[k]);
  const scan = v => {
    let best = { t: 0, j: -1, diff: 0 };
    for (let j = Math.max(6, v.length - 40); j <= v.length - 5; j++) {
      const w = welch(v.slice(j), v.slice(Math.max(0, j - 24), j));
      if (w && Number.isFinite(w.t) && Math.abs(w.t) > Math.abs(best.t)) best = { t: w.t, j, diff: w.diff };
    }
    return best;
  };
  const seen = scan(vals);
  if (seen.j < 0 || Math.abs(seen.diff) < 0.8) return null;
  const rand = seeded(vals.length * 31 + vals.reduce((a, b) => a + b, 0));
  const { p } = permutationP(vals, v => Math.abs(scan(v).t), v => blockShuffle(v, 4, rand), 400);
  if (!sureness(p)) return null;
  const split = ks[seen.j], at = story.days[split].date;
  const before = vals.slice(Math.max(0, seen.j - 24), seen.j), after = vals.slice(seen.j);
  const near = d => Math.abs(daysBetween(d, at)) <= 5;
  const change = changes.find(c => near(c.date));
  const started = [...firsts].find(([, d]) => near(d) && d > story.days[0].date);
  const why = change ? ` That’s around when you ${lower(change.summary)}${change.name && !change.summary.includes(change.name) ? ` in ${change.name}` : ''}.`
    : started ? ` That’s around when you started logging ${lower(names.get(started[0]) ?? 'something new')}.` : '';
  const down = seen.diff < 0;
  return {
    id: `shift.${at}`, kind: 'shift', tone: down ? 'good' : 'bad', kicker: kick('Recent change', p), span: span(split - 14, n - 1), mark: split,
    title: `Your pain has ${down ? 'eased' : 'risen'} since ${short(at)}`,
    body: `From about ${round1(mean(before))} to ${round1(mean(after))}.${why}`, routineId: change?.routineId, trend: true,
  };
}

/**
 * The slope of pain over the last three months, when it's clearly not flat: least squares for the size,
 * and a p-value from shuffling the days in runs of five (so a streak of bad days isn't mistaken for a trend).
 */
function trend(pain, logged, n, span) {
  const ks = logged.filter(k => k >= n - 90);
  if (ks.length < 14) return null;
  const mx = mean(ks), sxx = ks.reduce((a, x) => a + (x - mx) ** 2, 0);
  const slope = v => { const my = mean(v); return v.reduce((a, y, i) => a + (ks[i] - mx) * (y - my), 0) / sxx; };
  const vals = ks.map(k => pain[k]), month = slope(vals) * 30;
  if (Math.abs(month) < 0.4) return null;
  const rand = seeded(vals.length * 17 + vals.reduce((a, b) => a + b, 0));
  const { p } = permutationP(vals, v => Math.abs(slope(v)), v => blockShuffle(v, 5, rand), 500);
  if (!sureness(p)) return null;
  return {
    id: 'trend', kind: 'trend', tone: month < 0 ? 'good' : 'bad', kicker: kick('Trend', p), span: span(ks[0], n - 1), trend: true,
    title: `Your pain is ${month < 0 ? 'easing' : 'creeping up'} by about ${round1(Math.abs(month))} a month`,
    body: `Over the last ${Math.round((n - ks[0]) / 7)} weeks.`,
  };
}

/**
 * The first four weeks of the diary against the last four, once there are eight or more between them.
 * Tested by shuffling the two months' check-ins in runs of four; said as it is (no label) when unclear.
 */
function sinceStart(story, pain, logged, n, span) {
  if (n < 70) return null;
  const a = logged.filter(k => k < 28).map(k => pain[k]), b = logged.filter(k => k >= n - 28).map(k => pain[k]);
  if (a.length < 10 || b.length < 10) return null;
  const d = mean(b) - mean(a);
  const both = [...a, ...b], gap = v => mean(v.slice(a.length)) - mean(v.slice(0, a.length));
  const rand = seeded(both.length * 11 + 1);
  const { p } = permutationP(both, v => Math.abs(gap(v)), v => blockShuffle(v, 4, rand), 500);
  const months = Math.round(n / 30);
  const sure = sureness(p) && Math.abs(d) >= 0.5;
  return {
    id: 'since-start', kind: 'since', tone: !sure ? 'now' : d < 0 ? 'good' : 'bad', kicker: sure ? kick('Since you started', p) : 'Since you started', span: span(0, n - 1), trend: true,
    title: !sure ? `Your pain is much where it was ${months} months ago` : `Your pain is ${d < 0 ? 'lower' : 'higher'} than when you started`,
    body: `Your first four weeks averaged ${round1(mean(a))}; the last four, ${round1(mean(b))}.`,
  };
}

/**
 * How much matters: for something measured in time or counts, pain across the lightest, middle and
 * heaviest thirds of the days it happened, when the rank correlation says more goes with more (or less).
 */
function amount(l, pain, span, n) {
  if (l.measure !== 'minutes' && l.measure !== 'count') return null;
  const pairs = l.raw.flatMap((v, k) => (v > 0 && pain[k + l.lag] != null ? [[v, pain[k + l.lag]]] : []));
  if (pairs.length < 9) return null;
  const rc = rankCorrelate(pairs);
  if (!rc || !sureness(rc.p) || Math.abs(rc.r) < 0.25) return null;
  const sorted = pairs.map(p => p[0]).sort((a, b) => a - b), q1 = sorted[Math.floor(sorted.length / 3)], q2 = sorted[Math.floor((2 * sorted.length) / 3)];
  if (q1 === q2) return null;
  const group = (lo, hi) => pairs.filter(([v]) => v >= lo && v < hi).map(p => p[1]);
  const g = [group(-Infinity, q1), group(q1, q2), group(q2, Infinity)];
  if (g.some(x => !x.length)) return null;
  const m = g.map(mean);
  // Only when the steps all go the same way
  if (!(Math.sign(m[1] - m[0]) === Math.sign(rc.r) && Math.sign(m[2] - m[1]) === Math.sign(rc.r))) return null;
  const what = l.more ?? MORE[l.id] ?? lower(l.name);
  const later = ['', ' the day after', ' two days after'][l.lag];
  return {
    id: `amount.${l.id}`, kind: 'amount', tone: rc.r > 0 ? 'bad' : 'good', kicker: kick('How much', rc.p), lineId: l.id, span: span(n - 28, n - 1),
    title: `The more ${what}, the ${rc.r > 0 ? 'more' : 'less'} pain${later}`,
    body: `Under ${l.fmt(q1)}: ${round1(m[0])}. ${l.fmt(q1)} to ${l.fmt(q2)}: ${round1(m[1])}. Over ${l.fmt(q2)}: ${round1(m[2])}.`,
  };
}

/**
 * What your easiest (or hardest) quarter of days have in common: each thing recorded, compared on those
 * days against the rest by Welch's t-test, adjusted for testing them all at once (Benjamini–Hochberg).
 * The two clearest differences are named, in the direction they went.
 */
function commonDays(story, pain, logged, span, best) {
  const n = pain.length;
  if (logged.length < 20) return null;
  const sorted = logged.map(k => pain[k]).sort((a, b) => a - b);
  const cut = best ? sorted[Math.floor(sorted.length / 4)] : sorted[Math.floor((3 * sorted.length) / 4)];
  const isIn = k => (best ? pain[k] <= cut : pain[k] >= cut);
  const inDays = logged.filter(isIn), outDays = logged.filter(k => !isIn(k));
  if (inDays.length < 5 || outDays.length < 8 || inDays.length > logged.length * 0.45) return null;
  const tests = [...story.lines, ...(story.context ?? [])].flatMap(l => {
    const a = inDays.map(k => l.raw[k]).filter(v => v != null), b = outDays.map(k => l.raw[k]).filter(v => v != null);
    if (a.length < 4 || b.length < 6) return [];
    const w = welch(a, b);
    return w && Number.isFinite(w.t) ? [{ l, w, a: mean(a), b: mean(b), share: [a.filter(v => v > 0).length / a.length, b.filter(v => v > 0).length / b.length] }] : [];
  });
  if (!tests.length) return null;
  adjustMany(tests.map(t => t.w.p)).forEach((p, i) => { tests[i].p = p; });
  const top = tests.filter(t => t.p < 0.1).sort((x, y) => x.p - y.p).slice(0, 2);
  if (!top.length) return null;
  const tenths = x => Math.round(x * 10);
  const phrase = t => {
    const up = t.w.diff > 0, logged = !(t.l.measure === 'score' || t.l.measure === 'derived');
    return logged ? (up ? lower(t.l.name) : `no ${lower(t.l.name)}`) : up ? t.l.more : `less ${lower(t.l.name)}`;
  };
  const detail = t => {
    const logged = !(t.l.measure === 'score' || t.l.measure === 'derived');
    return logged ? `${t.l.name} on ${tenths(t.share[0])} in 10 of them, against ${tenths(t.share[1])} in 10 otherwise.`
      : `${t.l.name} ${t.l.fmt(round1(t.a))}, against ${t.l.fmt(round1(t.b))} otherwise.`;
  };
  const names = top.map(phrase);
  return {
    id: best ? 'best-days' : 'hard-days', kind: 'common', tone: best ? 'good' : 'bad', kicker: kick(best ? 'Your best days' : 'Your hardest days', top[0].p),
    span: span(n - 28, n - 1), lineId: top[0].l.id,
    title: `Your ${best ? 'easiest' : 'hardest'} days usually come with ${names.join(' and ')}`,
    body: top.map(detail).join(' '),
  };
}

/** Flare-ups in the last month against the month before, by a sign test on how they split. */
function flareFrequency(story, pain, flareLogs, n, span) {
  if (n < 60) return null;
  const eps = flareEpisodes(story.days.flatMap(d => (d.pain == null ? [] : [{ date: d.date, painScore: d.pain }])), flareLogs);
  const cut1 = story.days[n - 30].date, cut2 = story.days[n - 60].date;
  const k1 = eps.filter(f => f.start >= cut1).length, k2 = eps.filter(f => f.start >= cut2 && f.start < cut1).length;
  if (k1 + k2 < 3 || Math.abs(k1 - k2) < 2) return null;
  const p = signTest(k1, k1 + k2);
  if (!sureness(p)) return null;
  return {
    id: 'flare-count', kind: 'flares', tone: k1 < k2 ? 'good' : 'bad', kicker: kick('Flare-ups', p), span: span(n - 60, n - 1), flares: true,
    title: k1 < k2 ? 'Fewer flare-ups this month' : 'More flare-ups this month',
    body: `${k1} in the last 30 days, against ${k2} the 30 before.`,
  };
}

/** How long flares take to settle: days from the start until pain is back to your usual (the median). */
function flareRecovery(story, pain, flareLogs, usual, span) {
  const n = pain.length;
  const eps = flareEpisodes(story.days.flatMap(d => (d.pain == null ? [] : [{ date: d.date, painScore: d.pain }])), flareLogs);
  const lengths = [];
  // Only flares that stand well above your usual: on a diary that hovers near 5, a 5 is just a day
  for (const f of eps.filter(e => e.peakPain >= usual + 2)) {
    const s = daysBetween(story.days[0].date, f.start);
    if (s < 0) continue;
    for (let k = s + 1; k < Math.min(n, s + 15); k++) if (pain[k] != null && pain[k] <= usual) { lengths.push(k - s); break; }
  }
  if (lengths.length < 2 || usual >= 5) return null;
  const d = Math.round(median(lengths)), lo = Math.min(...lengths), hi = Math.max(...lengths);
  return {
    id: 'recovery', kind: 'recovery', tone: 'now', kicker: 'After a flare-up', span: span(n - 60, n - 1), flares: true,
    title: `Your flare-ups usually settle within ${d} day${d === 1 ? '' : 's'}`,
    body: `Across ${lengths.length} flare-ups, pain was back to your usual ${round1(usual)} after ${lo === hi ? lo : `${lo} to ${hi}`} days.`,
  };
}

/**
 * A weekday that runs harder or easier than the rest. The p-value shuffles the scores across days and
 * finds the biggest weekday gap again each time, so trying all seven is allowed for.
 */
function weekday(story, pain, logged, span) {
  const n = pain.length, days = logged.map(k => parseDate(story.days[k].date).getDay()), vals = logged.map(k => pain[k]);
  if (logged.length < 21) return null;
  const scan = v => {
    let best = { t: 0, wd: -1, diff: 0 };
    for (let wd = 0; wd < 7; wd++) {
      const a = v.filter((_, i) => days[i] === wd), b = v.filter((_, i) => days[i] !== wd);
      if (a.length < 3) continue;
      const w = welch(a, b);
      if (w && Number.isFinite(w.t) && Math.abs(w.t) > Math.abs(best.t)) best = { t: w.t, wd, diff: w.diff, a: mean(a), b: mean(b) };
    }
    return best;
  };
  const seen = scan(vals);
  if (seen.wd < 0 || Math.abs(seen.diff) < 0.7) return null;
  const rand = seeded(vals.length * 13 + 7);
  const { p } = permutationP(vals, v => Math.abs(scan(v).t), v => shuffle(v, rand), 500);
  if (!sureness(p)) return null;
  return {
    id: `weekday.${seen.wd}`, kind: 'weekday', tone: seen.diff > 0 ? 'bad' : 'good', kicker: kick('Weekly rhythm', p), span: span(n - 35, n - 1), weekday: seen.wd,
    title: `${DAY_NAMES[seen.wd]}s are your ${seen.diff > 0 ? 'hardest' : 'easiest'} day`,
    body: `Pain averages ${round1(seen.a)} on ${DAY_NAMES[seen.wd]}s and ${round1(seen.b)} on other days.`,
  };
}

/** Weekends against weekdays, by shuffling which days are which. */
function weekend(story, pain, logged, span) {
  const n = pain.length, we = logged.map(k => [0, 6].includes(parseDate(story.days[k].date).getDay())), vals = logged.map(k => pain[k]);
  if (we.filter(Boolean).length < 6 || we.filter(x => !x).length < 10) return null;
  const gap = v => mean(v.filter((_, i) => we[i])) - mean(v.filter((_, i) => !we[i]));
  const d = gap(vals);
  if (Math.abs(d) < 0.6) return null;
  const rand = seeded(vals.length * 5 + 3);
  const { p } = permutationP(vals, v => Math.abs(gap(v)), v => shuffle(v, rand), 500);
  if (!sureness(p)) return null;
  return {
    id: 'weekend', kind: 'weekend', tone: d < 0 ? 'good' : 'bad', kicker: kick('Weekly rhythm', p), span: span(n - 28, n - 1),
    title: `Weekends are ${d < 0 ? 'easier' : 'harder'} on your back`,
    body: `Pain averages ${round1(mean(vals.filter((_, i) => we[i])))} at weekends and ${round1(mean(vals.filter((_, i) => !we[i])))} on weekdays.`,
  };
}

/** Steadier or more up and down: the spread of the last three weeks against the three before (F test). */
function steadiness(pain, logged, n, span) {
  const a = logged.filter(k => k >= n - 21).map(k => pain[k]), b = logged.filter(k => k >= n - 42 && k < n - 21).map(k => pain[k]);
  const v = varianceRatio(a, b);
  if (!v || a.length < 10 || b.length < 10 || (v.ratio > 0.5 && v.ratio < 2) || !sureness(v.p)) return null;
  const calmer = v.ratio < 1;
  return {
    id: 'steady', kind: 'steady', tone: calmer ? 'good' : 'bad', kicker: kick('Ups and downs', v.p), span: span(n - 42, n - 1),
    title: calmer ? 'Your pain has been steadier lately' : 'Your pain has been more up and down lately',
    body: `Between ${Math.min(...a)} and ${Math.max(...a)} over the last three weeks, against ${Math.min(...b)} to ${Math.max(...b)} before.`,
  };
}

/** The last seven days against every earlier week: your easiest or hardest yet (descriptive, no test). */
function bestWeek(pain, logged, n, span) {
  const avg = end => { const ps = pain.slice(Math.max(0, end - 6), end + 1).filter(p => p != null); return ps.length >= 4 ? mean(ps) : null; };
  const now = avg(n - 1);
  if (now == null) return null;
  const earlier = [];
  for (let e = n - 8; e >= 6; e -= 7) { const a = avg(e); if (a != null) earlier.push(a); }
  if (earlier.length < 4) return null;
  const easiest = now < Math.min(...earlier), hardest = now > Math.max(...earlier);
  if (!easiest && !hardest) return null;
  return {
    id: 'week-best', kind: 'week', tone: easiest ? 'good' : 'bad', kicker: 'This week', span: span(n - 7, n - 1), trend: true,
    title: easiest ? 'Your easiest week since you started' : 'Your hardest week since you started',
    body: `Pain averaged ${round1(now)}, against ${round1(mean(earlier))} in a typical week.`,
  };
}

/** This week against last, as it is: no claim it's more than chance. */
function thisWeek(pain, n, span) {
  const a = pain.slice(n - 7).filter(p => p != null), b = pain.slice(Math.max(0, n - 14), n - 7).filter(p => p != null);
  if (a.length < 3 || b.length < 3) return null;
  const d = mean(a) - mean(b);
  return {
    id: 'this-week', kind: 'week', tone: Math.abs(d) < 0.5 ? 'now' : d < 0 ? 'good' : 'bad', kicker: 'This week', span: span(n - 14, n - 1), trend: true,
    title: Math.abs(d) < 0.5 ? 'This week is much like last week' : `This week is ${d < 0 ? 'easier' : 'harder'} than last`,
    body: `Pain averaged ${round1(mean(a))}, against ${round1(mean(b))} the week before.`,
  };
}

/** Early on: the range so far and the most common score. */
function soFar(story, pain, logged, span) {
  const ps = logged.map(k => pain[k]), n = pain.length;
  const counts = new Map();
  for (const p of ps) counts.set(p, (counts.get(p) ?? 0) + 1);
  const mode = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  const lo = Math.min(...ps), hi = Math.max(...ps);
  return {
    id: 'so-far', kind: 'so-far', tone: 'now', kicker: `${ps.length} check-in${ps.length === 1 ? '' : 's'}`, span: span(logged[0], n - 1),
    title: lo === hi ? `So far your pain has been ${lo}/10 each time` : `So far your pain has ranged from ${lo} to ${hi}`,
    body: `Averaging ${round1(mean(ps))}${ps.length >= 3 ? `, most often ${mode}/10` : ''}.`,
  };
}

/** A last resort: the last four weeks' average and spread. */
function lately(pain, logged, n, span) {
  const ps = logged.filter(k => k >= n - 28).map(k => pain[k]);
  if (!ps.length) return null;
  return {
    id: 'lately', kind: 'lately', tone: 'now', kicker: 'Lately', span: span(n - 28, n - 1), trend: true,
    title: sd(ps) < 1.2 ? `Your pain has held around ${Math.round(median(ps))}` : 'Your pain has been up and down lately',
    body: `Between ${Math.min(...ps)} and ${Math.max(...ps)} over the last four weeks.`,
  };
}

