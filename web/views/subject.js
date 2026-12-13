// What the pattern engine found for one thing, the same card on every page: the finding as its title, pain
// on each side as bars, the gap on the day and the two after, and how sure it is: where the real gap falls
// on the spread chance alone gives, with a few words on why it isn't surer. Also the page for things that
// aren't logged items (stress, sleep, exercise, steps, Health).
import { h, s as svgEl, iconButton, toast } from '../lib/ui.js';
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
  // How far from chance, once everything tracked is counted: the item's q-value (else its own p) as the
  // distance out on the curve it would take to be that rare
  const q = r.q ?? r.p;

  return h('section', { class: 'card glass stack' },
    h('h2', { class: 'finding-lead' }, title),
    h('div', { class: 'cmp' }, h('span', { class: 'eyebrow' }, EYEBROW[x.lag]),
      row(a, x.meanWith, `with${same ? ' same' : up ? '' : ' lower'}`),
      row(b, x.meanWithout, 'without')),
    lagStrip,
    h('div', { class: `confidence lv-${level.toLowerCase().replace(/\s+/g, '-')}` },
      h('div', { class: 'confidence-head' }, h('h2', {}, 'Confidence'), h('strong', {}, level)),
      q != null ? chanceCurve(zOfP(q), up, gapWords(x.diff, x.meanWithout)) : null,
      reasons.length ? h('ul', { class: 'confidence-why' }, reasons.map(t => h('li', {}, t))) : null));
}

/**
 * How far the finding sits from chance: half a bell curve, chance's own spread peaking on the left, with
 * the finding marked as far out as its corrected p-value puts it, lit from the left up to it like a gauge.
 * Near the peak, chance alone does as well often (low confidence); far out on the right, rarely (high).
 */
function chanceCurve(z, up, label) {
  const W = 300, H = 86, base = 66, top = 18, span = 3.4, pad = 6;
  const X = v => pad + (v / span) * (W - 2 * pad);
  const Y = v => base - Math.exp(-(v * v) / 2) * (base - top);
  const at = Math.max(0, Math.min(3.2, z));
  const line = (from, to) => { const p = []; for (let v = from; v <= to + 1e-9; v += 0.05) p.push(`${X(v).toFixed(1)},${Y(v).toFixed(1)}`); return p; };
  const all = line(0, span), lit = line(0, Math.max(at, 0.06));
  const svg = svgEl('svg', { class: `chance ${up ? 'up' : 'down'}`, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `The gap, ${label}, against what chance alone gives` });
  // The area shades from white where chance sits to the finding's colour; the line is that colour all
  // along, drawn heavier up to the marker
  const id = `ch${++curveIds}`;
  // The word sits in the big area, clear of the marker
  const inAt = at >= 1 ? Math.min(0.62, at - 0.55) : at <= 0.15 ? 0.75 : at + 0.65;
  svg.innerHTML = `
    <defs>
      <linearGradient id="${id}f" gradientUnits="userSpaceOnUse" x1="${X(0)}" x2="${X(span)}" y1="0" y2="0"><stop offset="0" class="g-white"/><stop offset="1" class="g-c-soft"/></linearGradient>
    </defs>
    <path fill="url(#${id}f)" d="M${X(0)},${base}L${all.join('L')}L${X(span)},${base}Z"/>
    <path class="chance-line" d="M${all.join('L')}"/>
    <path class="chance-edge" d="M${lit.join('L')}"/>
    <text class="chance-in" x="${X(inAt)}" y="${base - 9}" text-anchor="middle">chance</text>
    <line class="chance-base" x1="0" x2="${W}" y1="${base}" y2="${base}"/>
    <text class="chance-word" x="${X(0) + 4}" y="${base + 14}">Low confidence</text>
    <text class="chance-word" x="${X(span)}" y="${base + 14}" text-anchor="end">High confidence</text>
    <line class="chance-mark" x1="${X(at)}" x2="${X(at)}" y1="${Y(at) - 8}" y2="${base}"/>
    <circle class="chance-dot" cx="${X(at)}" cy="${base}" r="3.5"/>
    <text class="chance-label" x="${Math.max(22, Math.min(W - 22, X(at)))}" y="${Math.max(10, Y(at) - 12)}" text-anchor="middle">${label}</text>`;
  return svg;
}

let curveIds = 0;

/** The distance out on a bell curve where a two-sided p-value sits: 0.05 is 1.96. */
function zOfP(p) {
  const t = Math.min(1, Math.max(1e-6, p)) / 2;
  if (t >= 0.5) return 0;
  // Abramowitz and Stegun 26.2.23, good to 4.5e-4
  const u = Math.sqrt(-2 * Math.log(t));
  return u - (2.515517 + 0.802853 * u + 0.010328 * u * u) / (1 + 1.432788 * u + 0.189269 * u * u + 0.001308 * u * u * u);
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
