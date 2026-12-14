// What the pattern engine found for one thing, the same card on every page: the finding as its title, pain
// on each side as bars, the gap on the day and the two after, and how sure it is, as three steps filled up
// to its level, with a few words on why it isn't surer. Also the page for things that
// aren't logged items (stress, sleep, exercise, steps, Health).
import { h, iconButton, toast } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { addDays, localDate, daysBetween } from '../lib/dates.js';
import { pts, gapWords, sides, subjectTitle, LEVEL, confidenceReasons } from '../lib/engine-words.js';
import { engineNow } from '../lib/pattern-list.js';
import { TrendChart, PALETTES, WARM, COOL } from './chart.js';

const STRIP = ['Same day', 'Next day', '2 days later'];
const EYEBROW = ['Average pain', 'Pain the next day', 'Pain two days later'];

/** The engine's result for one subject id, or null. */
export const subjectResult = id => engineNow().subjects.find(s => s.id === id) ?? null;

/** The card. r: the engine's result for this subject; null when there's nothing logged yet. */
export function engineCard(r, { onRelabel = null } = {}) {
  const x = r?.shown;
  if (!x || x.diff == null) {
    return h('section', { class: 'card glass stack' },
      h('p', { class: 'lead story' }, r ? 'A few more days, some with it and some without, and there’s something to compare.' : 'Nothing logged in your check-ins yet.'));
  }
  const up = x.diff > 0, same = Math.abs(x.diff) < 0.3;
  const [a, b] = sides(r, x);
  const row = (label, v, cls) => h('div', { class: 'cmp-row' },
    h('span', { class: 'hint cmp-label' }, label),
    h('span', { class: 'cmp-track' }, h('i', { class: cls, style: `--w:${Math.max(0, Math.min(10, v)) * 10}%` })),
    h('strong', {}, pts(v)));

  // The gap at each delay, the one drawn above picked out
  // Each tinted by which way it goes, teal for less pain and coral for more, stronger the bigger the gap
  // Left out for a threshold, whose gap is a different comparison from the any-against-none one here
  const lagStrip = x.type === 'threshold' ? null : h('div', { class: 'lag-strip', role: 'list' }, r.lags.map(l => {
    const empty = l.diff == null || l.confidence === 'Not enough data';
    const share = empty ? 0 : Math.abs(l.diff) / Math.max(1, l.meanWithout ?? 1);
    const dir = share < 0.04 ? '' : l.diff > 0 ? ' up' : ' down';
    const t = dir ? Math.min(1, share * 2.6).toFixed(2) : null;
    return h('div', {
      class: `lag-cell${dir}${l.lag === x.lag && x.type !== 'threshold' ? ' on' : ''}${empty ? ' empty' : ''}`, role: 'listitem', style: t ? `--t:${t}` : null,
    }, h('span', { class: 'hint' }, STRIP[l.lag]), h('strong', {}, gapWords(l.diff, l.meanWithout)));
  }));

  // The finding itself, where there is one; otherwise just that there isn't one yet
  const title = r.headline ? subjectTitle(r, r.headline) : 'No clear link with pain yet';
  const level = LEVEL[r.confidence] ?? (r.confidence === 'Not enough data' ? 'Too early' : 'Unclear');
  const reasons = confidenceReasons(r, engineNow());

  return h('section', { class: 'card glass stack' },
    h('h2', { class: 'finding-lead' }, title),
    h('div', { class: 'cmp' }, h('span', { class: 'eyebrow' }, EYEBROW[x.lag]),
      row(a, x.meanWith, `with${same ? ' same' : up ? '' : ' lower'}`),
      row(b, x.meanWithout, 'without')),
    lagStrip,
    h('div', { class: 'confidence' },
      h('div', { class: 'confidence-head' }, h('h2', {}, 'Confidence'), LEVELS.includes(level) ? null : h('strong', {}, level)),
      confidenceMeter(level, up),
      reasons.length ? h('ul', { class: 'confidence-why' }, reasons.map(t => h('li', {}, t))) : null));
}

const LEVELS = ['Low', 'Moderate', 'High'];

/**
 * How sure: three steps, Low, Moderate and High, filled up to where this finding is in its own colour
 * (coral for more pain, teal for less), each step brighter than the last, with its word lit underneath.
 * Unclear or too early: all three empty, and the heading says which.
 */
export function confidenceMeter(level, up) {
  const at = LEVELS.indexOf(level);
  return h('div', { class: `conf-meter ${up ? 'up' : 'down'}`, role: 'img', 'aria-label': at < 0 ? `Confidence: ${level}` : `${level} confidence` },
    LEVELS.map((w, i) => h('div', { class: `conf-step${i <= at ? ' lit' : ''}${i === at ? ' at' : ''}`, style: `--i:${i}` },
      h('i', {}), h('span', {}, w))));
}

/** The relabel note's button: moves a logged item to stressors, helpers or unsure. */
export const relabel = (id, redraw) => to => { R.factors.save(id, { role: to }); toast('Moved'); redraw?.(); };

const EYEBROWS = { score: 'From your check-ins', derived: 'Exercise', health: 'Apple Health' };
const SCORE_IDS = { stressScore: 'stress', sleepQuality: 'sleep', dietScore: 'food' };

/** #/subject/:id, for stress, sleep, eating, your own sliders, exercise, steps and Health. */
export function SubjectView(ctx) {
  const id = SCORE_IDS[ctx.args[0]] ?? decodeURIComponent(ctx.args[0]);
  if (R.factors.get(id)) { location.replace(`#/factor/${id}`); return h('div', { class: 'view' }); }
  const r = subjectResult(id);
  const back = h('header', { class: 'top-bar' }, iconButton('‹', 'Back', () => history.back()), h('span', { class: 'eyebrow' }, EYEBROWS[r?.kind] ?? 'Pattern'), h('span'));
  if (!r) return h('div', { class: 'view factor-page' }, back, h('p', { class: 'muted' }, 'Nothing to show here yet.'));
  return h('div', { class: 'view factor-page' }, back,
    h('h1', { class: 'score-title' }, r.name),
    engineCard(r),
    h('section', { class: 'card glass' }, h('h2', {}, 'Last two weeks'), subjectChart(r)));
}

/** Pain and the subject over the last fortnight (or since the first check-in), on Home's chart. */
export function subjectChart(r, today = localDate()) {
  const data = R.snapshot();
  const first = data.dailyEntries.reduce((m, e) => (e.date < m ? e.date : m), today);
  const len = Math.min(14, Math.max(7, daysBetween(first, today) + 1));
  const dates = Array.from({ length: len }, (_, i) => addDays(today, i - (len - 1)));
  const pain = new Map(data.dailyEntries.filter(e => e.painScore != null).map(e => [e.date, e.painScore]));
  const vals = dates.map(d => r.subject.value(d));
  const score = r.unit === 'score';
  const max = score ? 10 : Math.max(1, ...vals.filter(v => v != null));
  const series = [
    { key: 'pain', label: 'Pain', palette: PALETTES.pain, values: dates.map(d => (pain.has(d) ? pain.get(d) / 10 : null)), format: i => `${pain.get(dates[i]) ?? '–'}/10` },
    { key: r.id, label: r.name, palette: r.role === 'helper' ? COOL[1] : WARM[1],
      values: vals.map(v => (v == null ? null : r.measure === 'yesno' ? (v ? 0.6 : 0.04) : 0.04 + (v / max) * 0.86)),
      format: i => (vals[i] == null ? '–' : r.subject.fmt(vals[i])) },
  ];
  const hidden = new Set(), wrap = h('div', {});
  const draw = animate => wrap.replaceChildren(TrendChart({
    days: dates.map(d => ({ date: d, logged: pain.has(d) })), series, hidden, animate, fadeLeft: false,
    onToggle: k => { if (hidden.has(k)) hidden.delete(k); else hidden.add(k); draw(false); },
  }));
  draw(true);
  return wrap;
}
