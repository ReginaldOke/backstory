// The page behind each pattern in Patterns, laid out like a factor's page: a short title, one sentence with
// the numbers that back it, then the days themselves on the Home chart. Four kinds:
//   lag: pain a day or two after something (each time it happened, its own chart, with an arc from the
//        thing to the pain it led to)
//   combo: two things worse together (the last fortnight, faded except on days with both)
//   flare: what came in the two days before flares (each flare, its own chart)
//   trend: pain since a routine started (the weeks before and since, with the routine's days)
//   change: pain since a move was added to a routine; month: the last four weeks against the four before
//   week: pain week by week against how much (or how hard) you exercised; weekday: a day that stands out
// A lag of 0 is a same-day link (more exercise, lower pain that day), shown over the last fortnight.
import { h, iconButton } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { explainLag, explainCombo, subjectById, subjectPhrase, amountsOf, LATER } from '../lib/insights.js';
import { flareRunUp, routineShifts, weeklyPatterns, changeShifts, monthTrend, weekdayPattern, sameDayPatterns } from '../lib/patterns.js';
import { markPatternSeen, WEEKDAYS, engineNow } from '../lib/pattern-list.js';
import { meaningfulChanges } from '../lib/routine-changes.js';
import { painByDate, derivedSplits } from '../lib/analysis.js';
import { addDays, localDate, daysBetween, parseDate } from '../lib/dates.js';
import { fmtAmount } from '../lib/labels.js';
import { confidenceWord } from '../lib/engine-words.js';
import { TrendChart, PALETTES, WARM, COOL } from './chart.js';

const lower = n => (/^[A-Z][a-z]/.test(n) ? n[0].toLowerCase() + n.slice(1) : n);
const pts = v => v.toFixed(1);
// A change in points: "0.6 points"
const pct = x => `${pts(Math.abs(x.delta))} points`;
const dayTitle = d => parseDate(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const longDay = d => parseDate(d).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });

export function InsightView(ctx) {
  const [kind, ...ids] = ctx.args[0].split('.');
  const data = R.snapshot(), today = localDate(), factors = R.factors.all();
  const page = kind === 'pair' ? pairPage(ids[0], ids[1], data, today)
    : kind === 'lag' ? lagPage(subjectById(ids[0], factors), Number(ids[1]), data, today)
    : kind === 'combo' ? comboPage(subjectById(ids[0], factors), subjectById(ids[1], factors), data, today)
      : kind === 'flare' ? flarePage(data, factors, today)
        : kind === 'trend' ? trendPage(ids[0], data, today)
          : kind === 'change' ? changePage(ids[0], ids[1], data, today)
            : kind === 'month' ? monthPage(data, today)
              : kind === 'week' ? weekPage(ids[0], data, today)
                : kind === 'weekday' ? weekdayPage(data, today) : null;
  // Looking at a pattern is seeing it: its banner and notification go
  if (page) markPatternSeen(ctx.args[0]);
  return h('div', { class: 'view factor-page insight-page' },
    h('header', { class: 'top-bar' }, iconButton('‹', 'Back', () => history.back()), h('span', { class: 'eyebrow' }, 'Pattern'), h('span')),
    ...(page ? [h('h1', { class: 'score-title' }, page.title), ...page.body] : [h('p', { class: 'muted' }, 'This pattern no longer shows in your data.')]));
}

// ---------- Parts ----------

/** The first card: the sentence, then average pain as bars (the pattern's own in pain's colour, teal when lower). */
function storyCard(sentence, eyebrow, rows) {
  return h('section', { class: 'card glass stack' },
    h('p', { class: 'lead story' }, sentence),
    h('div', { class: `cmp${rows.length > 2 ? ' wide' : ''}` }, h('span', { class: 'eyebrow' }, eyebrow),
      rows.map(([label, v, cls, shown]) => h('div', { class: 'cmp-row' },
        h('span', { class: 'hint cmp-label' }, label),
        h('span', { class: 'cmp-track' }, h('i', { class: cls, style: `--w:${Math.max(0, Math.min(10, v)) * 10}%` })),
        h('strong', {}, shown ?? pts(v))))));
}
/** A card with a quiet last line: how sure, and how many days it rests on. */
const withMeta = (card, text) => { card.append(h('p', { class: 'hint quiet' }, text)); return card; };
const chartCard = (title, chart) => h('section', { class: 'card glass' }, h('h2', {}, title), chart);

/** A line for a logged item or a check-in score: its colour, its values (0 to 1) by date, and how it reads. */
function lineFor(subject, data, dates, k = 0) {
  if (subject.measureType === 'score') {
    const by = new Map(data.dailyEntries.filter(e => e[subject.key] != null).map(e => [e.date, e[subject.key]]));
    const isSleep = subject.key === 'sleepQuality';
    return { key: subject.id, label: isSleep ? 'Sleep' : 'Stress', palette: isSleep ? COOL[0] : WARM[k % WARM.length],
      values: dates.map(d => (by.has(d) ? by.get(d) / 10 : null)), format: i => (by.has(dates[i]) ? `${by.get(dates[i])}/10` : '–') };
  }
  const amounts = amountsOf(subject, data);
  const max = Math.max(1, ...[...amounts.values()]);
  const at = i => amounts.get(dates[i]) || 0;
  const fmt = v => (subject.fmt ? subject.fmt(v) : fmtAmount(subject, v));
  return { key: subject.id, label: subject.name, palette: subject.role === 'helper' || subject.sparse ? COOL[(k + 1) % COOL.length] : WARM[(k + 3) % WARM.length],
    values: dates.map((_, i) => (subject.measureType === 'yesno' ? (at(i) ? 0.6 : 0.05) : 0.05 + (at(i) / max) * 0.85)), format: i => (at(i) ? fmt(at(i)) : 'none') };
}

/**
 * The Home chart over some days, with tapping a key turning its line off and on. Extras drawn on top (an
 * arc, a spotlight) are put back whenever the chart redraws, as it does while a finger moves along it.
 */
function chart(data, dates, lines, focus, { arc = null, spot = null, routineDays = [], marks = [] } = {}) {
  const pain = painByDate(data.dailyEntries);
  const series = [{ key: 'pain', label: 'Pain', palette: PALETTES.pain, values: dates.map(d => (pain.get(d) == null ? null : pain.get(d) / 10)), format: i => `${pain.get(dates[i]) ?? '–'}/10` }, ...lines];
  const days = dates.map(d => ({ date: d, logged: pain.has(d) }));
  const hidden = new Set(), wrap = h('div', {});
  const decorate = () => {
    const svg = wrap.querySelector('svg.trend');
    if (!svg) return;
    if (spot && !svg.querySelector('.spot')) spotlight(svg, dates.length, spot);
    if (arc && !svg.querySelector('.spike-arc') && !hidden.has('pain') && !hidden.has(arc.from.key)) {
      const v = arc.from.values[arc.i];
      const p = series[0].values[arc.i + arc.lag];
      if (v != null && p != null) arcTo(svg, dates.length, [arc.i, v], [arc.i + arc.lag, p], arc.from.palette[0]);
    }
  };
  const draw = animate => {
    wrap.replaceChildren(TrendChart({ days, series, hidden, focus, fadeLeft: true, animate, routineDays, marks,
      onToggle: k => { if (hidden.has(k)) hidden.delete(k); else hidden.add(k); draw(false); } }));
    decorate();
  };
  if (arc || spot) new MutationObserver(decorate).observe(wrap, { childList: true, subtree: true });
  draw(true);
  return wrap;
}

// The Home chart's plot runs from y 46 to 176, 4 in from each side (see chart.js)
const plotX = (svg, n) => { const W = svg.viewBox.baseVal.width; return i => 4 + (n === 1 ? (W - 8) / 2 : (i / (n - 1)) * (W - 8)); };
const plotY = v => 176 - v * 130;
const NS = 'http://www.w3.org/2000/svg';

/** The dotted arc from the thing to the pain it led to, a dot at each end. */
function arcTo(svg, n, [i0, v0], [i1, v1], colour) {
  const x = plotX(svg, n), a = [x(i0), plotY(v0)], b = [x(i1), plotY(v1)];
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('class', 'spike-arc');
  g.innerHTML = `<path d="M${a[0]} ${a[1]} Q${a[0] + (b[0] - a[0]) * 0.35} ${Math.min(a[1], b[1]) - 34} ${b[0]} ${b[1]}" style="stroke:${colour}"/>
    <circle cx="${a[0]}" cy="${a[1]}" r="4.5" style="fill:${colour}"/><circle cx="${b[0]}" cy="${b[1]}" r="4.5" style="fill:${PALETTES.pain[0]}"/>`;
  svg.append(g);
}

/**
 * The days a pattern is about stay bright; the rest fades back, with a glow and a label on each of those
 * days. Each bright day is its own day's width, days side by side join into one block, and the edges are
 * softened, so the dark between them is a clean band.
 */
function spotlight(svg, n, { days, label }) {
  const W = svg.viewBox.baseVal.width, x = plotX(svg, n), step = (W - 8) / Math.max(1, n - 1);
  const id = `spot-${Math.random().toString(36).slice(2, 8)}`;
  const runs = [];
  for (const i of [...new Set(days)].sort((p, q) => p - q)) { const last = runs.at(-1); if (last && i === last[1] + 1) last[1] = i; else runs.push([i, i]); }
  const box = ([a, b]) => { const l = Math.max(0, x(a) - step / 2), r = Math.min(W, x(b) + step / 2); return `x="${l}" width="${r - l}"`; };
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('class', 'spot');
  g.innerHTML = `<defs>
      <filter id="${id}-f" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="3"/></filter>
      <mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="196"><rect width="${W}" height="196" fill="#fff"/><g filter="url(#${id}-f)">${runs.map(r => `<rect ${box(r)} y="20" height="180" fill="#000"/>`).join('')}</g></mask>
      <linearGradient id="${id}-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#f4908a" stop-opacity="0"/><stop offset=".5" stop-color="#f4908a" stop-opacity=".14"/><stop offset="1" stop-color="#f4908a" stop-opacity="0"/></linearGradient>
    </defs>
    <rect class="spot-veil" x="0" y="40" width="${W}" height="140" mask="url(#${id})"/>
    ${runs.map(r => `<rect ${box(r)} y="40" height="140" fill="url(#${id}-g)"/>`).join('')}
    ${[...new Set(days)].map(i => `<text class="spot-tag" x="${x(i)}" y="194" text-anchor="middle">${label}</text>`).join('')}`;
  const hair = svg.querySelector('.hair');
  if (hair) hair.before(g); else svg.append(g);
}

// The last day with a check-in, so a chart of recent days doesn't end on empty ones
const lastCheckin = (data, today) => data.dailyEntries.reduce((m, e) => (e.painScore != null && e.date <= today && e.date > m ? e.date : m), '') || today;
const cap = t => t[0].toUpperCase() + t.slice(1);
const daysFrom = (start, n) => Array.from({ length: n }, (_, i) => addDays(start, i));

// ---------- The four kinds ----------

/** Pain a day or two after something: the averages, then each of the last three times on its own chart. */
function lagPage(f, lag, data, today) {
  if (lag === 0 && f?.measureType === 'derived') {
    // Exercise on the day: the same numbers as the pattern in the list
    const d = sameDayPatterns(data, today).find(p => p.subject.id === f.id);
    const hard = f.id === 'derived-intensity';
    if (d) return sameDayPage(f, { delta: d.delta, meanWith: d.more, meanWithout: d.less, cut: hard ? 2 : 0, days: 28,
      phrase: hard ? 'a hard workout' : 'exercise', label: hard ? 'Hard workouts' : 'Days you exercise', other: hard ? 'Easier workouts' : 'Rest days' }, data, today);
    // Steps and hours of sleep from Apple Health: the same split as their row in Patterns, days with more
    // against days with less, over the last four weeks
    const split = derivedSplits(data, today).find(x => x.subject.id === f.id)?.split;
    if (f.sparse && split) {
      const more = f.id === 'derived-steps' ? ['More steps', 'Fewer steps'] : ['More sleep', 'Less sleep'];
      return sameDayPage(f, { delta: split.delta, meanWith: split.meanMore, meanWithout: split.meanLess, cut: split.cut, days: 28,
        phrase: f.phrase, label: more[0], other: more[1] }, data, today);
    }
  }
  const x = f && explainLag(f, data, lag, today);
  if (!x) return null;
  const up = x.delta > 0;
  if (lag === 0) return sameDayPage(f, x, data, today);
  const when = LATER[lag];
  const pain = painByDate(data.dailyEntries);
  // The times it happened: days with it, newest first, where the pain came the way the pattern goes
  const p = amountsOf(f, data);
  const on = d => (f.measureType === 'yesno' ? (p.get(d) || 0) > 0 : (p.get(d) || 0) > x.cut);
  const times = [];
  for (let d = addDays(today, -lag); times.length < 3 && d >= addDays(today, -56); d = addDays(d, -1)) {
    const later = pain.get(addDays(d, lag));
    if (on(d) && later != null && (up ? later > x.meanWithout : later < x.meanWithout)) times.push(d);
  }
  const sentence = `Your pain is ${pts(Math.abs(x.delta))} points ${up ? 'higher' : 'lower'} ${when} ${subjectPhrase(f)}.`;
  return {
    title: f.name,
    body: [
      storyCard(sentence, lag === 1 ? 'Pain the next day' : 'Pain two days later',
        [[`After ${lower(f.name)}`, x.meanWith, `with${up ? '' : ' lower'}`], ['Other days', x.meanWithout, 'without']]),
      ...times.map(d => {
        const dates = daysFrom(addDays(d, -2), 4 + lag + 1).filter(x => x <= today);
        const line = lineFor(f, data, dates);
        return chartCard(dayTitle(d), chart(data, dates, [line], dates.indexOf(addDays(d, lag)), { arc: { from: line, i: 2, lag } }));
      }),
    ],
  };
}

/** Two things together: the four averages, then the last fortnight, bright only on days with both. */
function comboPage(a, b, data, today) {
  const x = a && b && explainCombo(a, b, data, today);
  if (!x) return null;
  const up = x.delta > 0;
  const last = x.bothDays.at(-1);
  // The last fortnight, unless it has fewer than two days with both: then the fortnight around the latest
  const recent = x.bothDays.filter(d => daysBetween(d, today) < 14).length;
  const end = recent >= 2 || !last ? today : [addDays(last, 3), today].sort()[0];
  const dates = daysFrom(addDays(end, -13), 14);
  const both = x.bothDays.map(d => dates.indexOf(d)).filter(i => i >= 0);
  return {
    title: `${a.name} and ${lower(b.name)}`,
    body: [
      storyCard(`${a.name} and ${lower(b.name)} ${up ? 'hurt more' : 'help more'} together than either does alone.`, 'Average pain', [
        ['Both', x.means.both, `with${up ? '' : ' lower'}`],
        [`${a.name} only`, x.means.aOnly, 'without'],
        [`${b.name} only`, x.means.bOnly, 'without'],
        ['Neither', x.means.neither, 'without'],
      ]),
      chartCard('Last two weeks', chart(data, dates, [lineFor(a, data, dates, 0), lineFor(b, data, dates, 1)], both.at(-1) ?? dates.length - 1, { spot: both.length ? { days: both, label: 'Both' } : null })),
    ],
  };
}

/** Two things together, as the pattern engine found them: the four averages, then the days with both. */
function pairPage(aId, bId, data, today) {
  const result = engineNow(data, R.factors.all(), today);
  const c = result.combos.find(x => x.a.id === aId && x.b.id === bId);
  const a = result.subjects.find(x => x.id === aId), b = result.subjects.find(x => x.id === bId);
  if (!c || !a || !b) return null;
  const up = c.extra > 0;
  const on = r => d => (r.measure === 'score' ? r.subject.value(d) > r.split : r.subject.value(d) > 0);
  const both = result.dates.filter(d => on(a)(d) && on(b)(d));
  const last = both.at(-1);
  const recent = both.filter(d => daysBetween(d, today) < 14).length;
  const end = recent >= 2 || !last ? today : [addDays(last, 3), today].sort()[0];
  const dates = daysFrom(addDays(end, -13), 14);
  const line = (r, k) => {
    const vals = dates.map(d => r.subject.value(d)), max = r.unit === 'score' ? 10 : Math.max(1, ...vals.filter(v => v != null));
    return { key: r.id, label: r.name, palette: r.role === 'helper' ? COOL[(k + 1) % COOL.length] : WARM[(k + 3) % WARM.length],
      values: vals.map(v => (v == null ? null : r.measure === 'yesno' ? (v ? 0.6 : 0.05) : 0.05 + (v / max) * 0.85)), format: i => (vals[i] == null ? '–' : r.subject.fmt(vals[i])) };
  };
  const spots = both.map(d => dates.indexOf(d)).filter(i => i >= 0);
  const nameOf = r => (r.kind === 'factor' && r.measure !== 'score' ? r.name : r.up);
  const A = nameOf(a), B = nameOf(b);
  return {
    title: `${A} and ${lower(B)}`,
    body: [
      withMeta(storyCard(`Pain averaged ${pts(c.means.both)} on days with both, against ${pts(c.means.aOnly)} with ${lower(A)} alone and ${pts(c.means.bOnly)} with ${lower(B)} alone.`, 'Average pain', [
        ['Both', c.means.both, `with${up ? '' : ' lower'}`],
        [`${A} only`, c.means.aOnly, 'without'],
        [`${B} only`, c.means.bOnly, 'without'],
        ['Neither', c.means.neither, 'without'],
      ]), `${confidenceWord(c.confidence)} · ${c.cells.both} ${c.cells.both === 1 ? 'day' : 'days'} with both`),
      chartCard('Last two weeks', chart(data, dates, [line(a, 0), line(b, 1)], spots.at(-1) ?? dates.length - 1, { spot: spots.length ? { days: spots, label: 'Both' } : null })),
    ],
  };
}

/** What came before flares: how often, then each of the last three flares on its own chart. */
function flarePage(data, factors, today) {
  const x = flareRunUp(data, factors, today);
  if (!x) return null;
  const s = x.subject, phrase = s.measureType === 'minutes' || s.measureType === 'count' ? `${subjectPhrase(s)} than usual` : subjectPhrase(s);
  const sentence = x.k === x.n ? `Your last ${x.n} flares each came after two days of ${phrase}.` : `${x.k} of your last ${x.n} flares came after two days of ${phrase}.`;
  const base = x.base > 0 ? `1 in ${Math.max(2, Math.round(1 / x.base))}` : 'Rarely';
  return {
    title: `${s.name} before flares`,
    body: [
      storyCard(sentence, 'The two days before', [['Before a flare', (x.k / x.n) * 10, 'with', `${x.k} of ${x.n}`], ['Other times', x.base * 10, 'without', base]]),
      ...x.flares.filter(f => f.runUp).slice(0, 3).map(f => {
        const dates = daysFrom(addDays(f.start, -3), 6).filter(d => d <= today);
        const line = lineFor(s, data, dates);
        return chartCard(dayTitle(f.start), chart(data, dates, [line], 3, { arc: { from: line, i: 2, lag: 1 } }));
      }),
    ],
  };
}

/** Pain since a routine started: before and since, then the weeks either side with the routine's days. */
function trendPage(id, data, today) {
  const x = routineShifts(data, R.routines.all().filter(r => r.id === id), R.routines.doneDays(), today)[0];
  if (!x) return null;
  const up = x.delta > 0, name = x.routine.name;
  const startI = Math.min(28, daysBetween(addDays(x.start, -28), x.start));
  const dates = daysFrom(addDays(x.start, -startI), Math.min(56, startI + daysBetween(x.start, today) + 1));
  const done = new Set(R.routines.doneDays().filter(d => d.routineId === id).map(d => d.date));
  const routineDays = dates.map((d, i) => ({ i, items: [{ label: name, done: done.has(d), changed: d === x.start }] })).filter(d => d.items[0].done || d.items[0].changed);
  return {
    title: name,
    body: [
      storyCard(`Your pain has been ${pct(x)} ${up ? 'higher' : 'lower'} since you started ${name} on ${longDay(x.start)}.`, 'Average pain',
        [['Since you started', x.since, up ? 'with' : 'with lower'], ['Before', x.before, 'without']]),
      chartCard(dates.length > 35 ? 'Before and since' : 'Since you started', chart(data, dates, [], startI, { routineDays, marks: [{ i: startI, texts: [`Started ${name}`] }] })),
    ],
  };
}

/** A same-day link (pain on days with more exercise): the averages, then the last fortnight, bright on those days. */
function sameDayPage(f, x, data, today) {
  const up = x.delta > 0;
  const p = amountsOf(f, data);
  const end = lastCheckin(data, today);
  const dates = daysFrom(addDays(end, -13), 14);
  const days = dates.map((d, i) => ((p.get(d) || 0) > x.cut ? i : -1)).filter(i => i >= 0);
  return {
    title: f.name,
    body: [
      storyCard(`Your pain is ${pct({ delta: x.delta, before: x.meanWithout })} ${up ? 'higher' : 'lower'} on days with ${x.phrase ?? subjectPhrase(f)}${x.days ? ' over the last four weeks' : ''}.`, 'Average pain',
        [[x.label ?? cap(subjectPhrase(f)), x.meanWith, `with${up ? '' : ' lower'}`], [x.other ?? 'Other days', x.meanWithout, 'without']]),
      chartCard(end === today ? 'Last two weeks' : 'Two weeks to your last check-in', chart(data, dates, [lineFor(f, data, dates)], dates.length - 1, { spot: days.length ? { days, label: '' } : null })),
    ],
  };
}

/** Pain since a move was added to a routine: before and since, then the weeks either side. */
function changePage(routineId, date, data, today) {
  const changes = meaningfulChanges(data.routineChanges ?? [], R.routines.doneDays()).filter(c => c.routineId === routineId && c.date === date);
  const x = changeShifts(data, changes, today)[0];
  if (!x) return null;
  const up = x.delta > 0, move = x.change.summary.replace(/^Added /, '');
  const dates = daysFrom(addDays(date, -14), Math.min(42, 15 + daysBetween(date, today)));
  return {
    title: cap(move),
    body: [
      storyCard(`Your pain has been ${pct({ delta: x.delta, before: x.before })} ${up ? 'higher' : 'lower'} since you added ${lower(move)} on ${longDay(date)}.`, 'Average pain',
        [['Since', x.after, up ? 'with' : 'with lower'], ['Before', x.before, 'without']]),
      chartCard('Before and since', chart(data, dates, [], 14, { marks: [{ i: 14, texts: [`Added ${lower(move)}`] }] })),
    ],
  };
}

/** The last four weeks against the four before. */
function monthPage(data, today) {
  const x = monthTrend(data, today);
  if (!x) return null;
  const up = x.delta > 0;
  const dates = daysFrom(addDays(today, -55), 56);
  return {
    title: 'This month',
    body: [
      storyCard(`Your pain has been ${pct({ delta: x.delta, before: x.before })} ${up ? 'higher' : 'lower'} over the last four weeks than the four before.`, 'Average pain',
        [['Last four weeks', x.recent, up ? 'with' : 'with lower'], ['The four before', x.before, 'without']]),
      chartCard('Last eight weeks', chart(data, dates, [], 55, { marks: [{ i: 28, texts: ['Four weeks ago'] }] })),
    ],
  };
}

/** Week by week: average pain and how much (or how hard) you exercised, on the Home chart, one point a week. */
function weekPage(id, data, today) {
  const x = weeklyPatterns(data, today).find(w => w.subject.id === id);
  if (!x) return null;
  const up = x.delta > 0, hard = id === 'derived-intensity';
  const what = hard ? 'harder workouts' : 'more exercise';
  const sorted = [...x.weeks].sort((a, b) => a.amount - b.amount), half = Math.floor(sorted.length / 2);
  const avg = ws => ws.reduce((a, w) => a + w.pain, 0) / ws.length;
  const max = Math.max(...x.weeks.map(w => w.amount)) || 1;
  const days = x.weeks.map(w => ({ date: w.start, logged: true }));
  const series = [
    { key: 'pain', label: 'Pain', palette: PALETTES.pain, values: x.weeks.map(w => w.pain / 10), format: i => `${pts(x.weeks[i].pain)}/10` },
    { key: id, label: hard ? 'Effort' : 'Exercise', palette: COOL[0], values: x.weeks.map(w => 0.05 + (w.amount / max) * 0.85),
      format: i => (hard ? x.subject.fmt(x.weeks[i].amount) : x.subject.fmt(x.weeks[i].amount)) },
  ];
  const hidden = new Set(), wrap = h('div', {});
  const draw = animate => wrap.replaceChildren(TrendChart({ days, series, hidden, focus: days.length - 1, fadeLeft: false, animate,
    onToggle: k => { if (hidden.has(k)) hidden.delete(k); else hidden.add(k); draw(false); } }));
  draw(true);
  return {
    title: hard ? 'Harder workouts' : 'Exercise',
    body: [
      storyCard(`Your pain is ${pct({ delta: x.delta, before: avg(sorted.slice(0, half)) })} ${up ? 'higher' : 'lower'} in weeks with ${what}.`, 'Average pain, week by week',
        [[hard ? 'Harder weeks' : 'More exercise', avg(sorted.slice(-half)), up ? 'with' : 'with lower'], [hard ? 'Easier weeks' : 'Less exercise', avg(sorted.slice(0, half)), 'without']]),
      chartCard(`The last ${x.weeks.length} weeks`, wrap),
    ],
  };
}

/** A day of the week that stands out: pain by day, then the last four weeks with that day picked out. */
function weekdayPage(data, today) {
  const x = weekdayPattern(data, today);
  if (!x) return null;
  const up = x.delta > 0, name = WEEKDAYS[x.day];
  const order = [1, 2, 3, 4, 5, 6, 0];
  const dates = daysFrom(addDays(today, -27), 28);
  const days = dates.map((d, i) => (new Date(`${d}T12:00:00`).getDay() === x.day ? i : -1)).filter(i => i >= 0);
  return {
    title: `${name}s`,
    body: [
      storyCard(`Your pain is ${pct({ delta: x.delta, before: x.others })} ${up ? 'higher' : 'lower'} on ${name}s than other days.`, 'Average pain by day',
        order.map(d => [WEEKDAYS[d].slice(0, 3), x.byDay[d], d === x.day ? `with${up ? '' : ' lower'}` : 'without'])),
      chartCard('Last four weeks', chart(data, dates, [], days.at(-1) ?? 27, { spot: { days, label: name.slice(0, 3) } })),
    ],
  };
}

