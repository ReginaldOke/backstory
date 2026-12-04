// Multi-series trend chart in the style of the reference (Figma 1:372): overlapping glowing area curves,
// day names along the top with hairlines, a bright line on the selected day, and legend pills below.
import { h, s } from '../lib/ui.js';
import { dayLabel, parseDate } from '../lib/dates.js';
import { painRange, PAIN_STOPS } from '../lib/pain-colour.js';

let uid = 0;
const DASH = 18;

// Muted palettes that read well on charcoal. The line and its key are drawn in the first colour, so
// a line looks the same wherever it sits; the second only deepens the area fill underneath.
// The original palette, loosely sorted: things that go with more pain lean warm (amber, gold, pink,
// orchid), things that help lean cool (teal, blue, violet, green). Neighbours in each set are far apart
// in hue, so three stressors never read as three oranges; none comes close to pain's coral.
export const WARM = [['#f3b46e', '#e8875a'], ['#f5c94c', '#dc9f1e'], ['#ff9fcf', '#e46aa6'], ['#e3a6f5', '#c27be0']];
export const COOL = [['#74d4c0', '#4fb3a6'], ['#8fc4ff', '#5a8cf0'], ['#b9a0ff', '#8f6cf0'], ['#a3e19a', '#5fb85a']];
export const PALETTES = {
  pain: ['#f4908a', '#e2687f'],
  stressor: WARM[0],
  helper: COOL[0],
};

/** Colours for added lines, in order: warm for the bad ones, cool for the good, skipping the first of each. */
export function extraPalettes(ids, isBad) {
  let warm = 1, cool = 1;
  return new Map(ids.map(id => [id, isBad(id) ? WARM[warm++ % WARM.length] : COOL[cool++ % COOL.length]]));
}

/** Catmull-Rom spline through points, as cubic Béziers, with control points clamped to the plot. */
export function smoothPath(pts, top, bottom) {
  // A single day is drawn as a short level line, so the first check-in reads as the start of a trend
  if (pts.length === 1) return `M${pts[0].x - DASH},${pts[0].y} L${pts[0].x + DASH},${pts[0].y}`;
  const cy = y => Math.min(bottom, Math.max(top, y));
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    d += ` C${p1.x + (p2.x - p0.x) / 6},${cy(p1.y + (p2.y - p0.y) / 6)} ${p2.x - (p3.x - p1.x) / 6},${cy(p2.y - (p3.y - p1.y) / 6)} ${p2.x},${p2.y}`;
  }
  return d;
}

/**
 * days: [{ date, logged }] oldest first (logged = there's a check-in that day; future days are never logged).
 * series: [{ key, label, palette, values: [0..1 | null] per day, format: i => string }]
 * hidden: Set of series keys to hide. onToggle(key) flips one. onAdd: opens the picker for more lines.
 * focus: index of the day the key shows by default (today). fadeLeft: the data carries on before the first day.
 * marks: [{ i, texts }] days with routine changes; onMark(mark) on tap (or onMark(null) from the key).
 * routineDays: [{ i, items: [{ label, done, changed }] }] each day's routines, drawn under the baseline:
 * a dot for each one done, a faint larger halo of the same colour when it was also changed that day,
 * and a grey halo on its own when it was changed but not done. Several on a day sit close together.
 * onTap: when given, a tap on the chart calls it (and dragging picks days); otherwise a tap picks a day.
 */
export function TrendChart({ days, series, hidden = new Set(), onToggle = () => {}, onAdd = null, focus: home = days.length - 1, fadeLeft = true, marks = [], routineDays = [], onMark = () => {}, animate = true, onTap = null }) {
  const id = ++uid;
  // Even side padding, just enough to keep the first and last day labels whole
  // The plot runs nearly edge to edge, so it lines up with the card's text; the end labels hang inward
  // Wider on an iPad, so the chart stretches across the card instead of growing tall (drawn about 1.4× there)
  const W = Math.round(Math.min(720, Math.max(340, (innerWidth - 100) / 1.4))), H = 196, top = 46, bottom = 176, left = 4, right = W - 4;
  const n = days.length;
  const x = i => left + (n === 1 ? (right - left) / 2 : (i / (n - 1)) * (right - left));
  const y = v => bottom - v * (bottom - top);
  const labelEvery = n <= 14 ? 1 : n <= 31 ? 7 : n <= 92 ? 14 : 61; // about six labels at most past a fortnight
  const showLabel = i => (n - 1 - i) % labelEvery === 0;
  // With room between days, a label at either edge sits inside the plot, flush with it; when days are
  // close together it stays centred (hanging a little past the edge) so it can't run into its neighbour
  const roomy = n > 1 && n <= 8 && labelEvery === 1;
  const anchor = i => (roomy && i === 0 ? 'start' : roomy && i === n - 1 ? 'end' : 'middle');
  const labelX = i => x(i) + (anchor(i) === 'start' ? -left : anchor(i) === 'end' ? W - right : 0);
  const visible = series.filter(sr => !hidden.has(sr.key));
  // Pain is coloured by how bad it is, on the diary's own scale: green at its lowest, red at its highest
  const { lo, hi } = painRange();
  const painStops = () => PAIN_STOPS.map((c, k) => s('stop', { offset: `${(k / (PAIN_STOPS.length - 1)) * 100}%`, 'stop-color': c }));

  const defs = s('defs', {},
    // Curves soften into the left and right edges; day labels sit outside the mask and stay crisp
    s('linearGradient', { id: `edge-${id}`, x1: 0, y1: 0, x2: 1, y2: 0 },
      s('stop', { offset: '0%', 'stop-color': '#fff', 'stop-opacity': fadeLeft ? 0 : 1 }),
      s('stop', { offset: '7%', 'stop-color': '#fff', 'stop-opacity': 1 }),
      s('stop', { offset: '93%', 'stop-color': '#fff', 'stop-opacity': 1 }),
      s('stop', { offset: '100%', 'stop-color': '#fff', 'stop-opacity': 0 })),
    s('mask', { id: `fade-${id}`, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: W, height: H },
      s('rect', { x: 0, y: 0, width: W, height: H, fill: `url(#edge-${id})` })),
    // User-space regions: a level line has a zero-height bounding box, which would hide it under
    // bounding-box filters and gradients
    s('filter', { id: `glow-${id}`, filterUnits: 'userSpaceOnUse', x: 0, y: 0, width: W, height: H },
      s('feGaussianBlur', { stdDeviation: 3.5, result: 'b' }), s('feMerge', {}, s('feMergeNode', { in: 'b' }), s('feMergeNode', { in: 'SourceGraphic' }))),
    s('linearGradient', { id: `pain-${id}`, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: y(lo / 10), y2: y(hi / 10) }, painStops()),
    // The area under it fades out downwards in the same colours
    s('linearGradient', { id: `pain-fade-${id}`, x1: 0, y1: 0, x2: 0, y2: 1 },
      s('stop', { offset: '0%', 'stop-color': '#fff', 'stop-opacity': 0.6 }),
      s('stop', { offset: '55%', 'stop-color': '#fff', 'stop-opacity': 0.22 }),
      s('stop', { offset: '100%', 'stop-color': '#fff', 'stop-opacity': 0 })),
    s('mask', { id: `pain-mask-${id}`, maskContentUnits: 'objectBoundingBox' },
      s('rect', { x: 0, y: 0, width: 1, height: 1, fill: `url(#pain-fade-${id})` })),
    series.map(sr => [
      s('linearGradient', { id: `fill-${sr.key}-${id}`, x1: 0, y1: 0, x2: 0, y2: 1 },
        s('stop', { offset: '0%', 'stop-color': sr.palette[0], 'stop-opacity': 0.6 }),
        s('stop', { offset: '55%', 'stop-color': sr.palette[1], 'stop-opacity': 0.22 }),
        s('stop', { offset: '100%', 'stop-color': sr.palette[1], 'stop-opacity': 0 })),
    ]));

  // Each series joins its logged days with one continuous curve; days without a check-in are bridged
  // (and dimmed in the day ruler) rather than leaving a hole in the chart
  // A lone day is a flat dash, so two lines with the same value would draw exactly on top of each
  // other; dashes that would touch are spread a few pixels apart so every colour shows
  const taken = [];
  const apart = yy => {
    const free = c => c >= top && c <= bottom && !taken.some(t => Math.abs(t - c) < 5);
    const out = [0, -5, 5, -10, 10, -15, 15, -20, 20].map(d => yy + d).find(free) ?? yy;
    taken.push(out);
    return out;
  };
  // Every area first, then every line on top of them, pain's last so it sits in front of the rest
  const shapes = visible.map(sr => {
    let pts = sr.values.flatMap((v, i) => (v == null || !days[i].logged ? [] : [{ x: x(i), y: y(v) }]));
    if (pts.length === 1) pts = [{ ...pts[0], y: apart(pts[0].y) }];
    const line = pts.length ? smoothPath(pts, top, bottom) : null;
    return {
      key: sr.key,
      // A lone first day is just its level line; the area starts once there's a curve
      area: pts.length > 1 ? s('path', { class: `area${sr.key === 'pain' ? ' pain' : ''}`, d: `${line} L${pts.at(-1).x},${bottom} L${pts[0].x},${bottom} Z`,
        ...(sr.key === 'pain' ? { fill: `url(#pain-${id})`, mask: `url(#pain-mask-${id})` } : { fill: `url(#fill-${sr.key}-${id})` }) }) : null,
      line: line ? s('path', { class: `line${sr.key === 'pain' ? ' pain' : ''}`, stroke: sr.key === 'pain' ? `url(#pain-${id})` : sr.palette[0], filter: `url(#glow-${id})`, d: line }) : null,
    };
  });
  const front = [...shapes.filter(sh => sh.key !== 'pain'), ...shapes.filter(sh => sh.key === 'pain')];
  const areas = [s('g', { class: 'areas' }, shapes.map(sh => sh.area)), s('g', { class: 'lines' }, front.map(sh => sh.line))];

  // Routines under the baseline. The spacing between days sets how many dots fit side by side; past that,
  // a day keeps its first few (done and changed first)
  function routineRow() {
    const dy = bottom + 11, room = n > 1 ? (right - left) / (n - 1) : 40;
    const r = room >= 14 ? 2.8 : 2.2, gap = Math.min(4.6, room * 0.42), fit = Math.max(1, Math.floor((room - 2) / gap));
    const rank = it => (it.done && it.changed ? 0 : it.done ? 1 : 2);
    return s('g', { class: 'routines' }, routineDays.map(d => {
      const items = [...d.items].sort((a, b) => rank(a) - rank(b)).slice(0, fit);
      const cx = j => x(d.i) + (j - (items.length - 1) / 2) * gap;
      const mark = marks.find(m => m.i === d.i);
      const g = s('g', mark ? { class: 'rday', 'data-i': d.i, role: 'button', tabindex: 0, 'aria-label': `Routines: ${describe(d)}. Show changes` } : { class: 'rday', 'data-i': d.i },
        mark ? s('circle', { class: 'rd-hit', cx: x(d.i), cy: dy, r: 13 }) : null,
        // Halos first, so every dot sits on top
        items.map((it, j) => (it.changed ? s('circle', { class: `rd-halo${it.done ? '' : ' alone'}`, cx: cx(j), cy: dy, r: r * 2.1 }) : null)),
        items.map((it, j) => (it.done ? s('circle', { class: 'rd-dot', cx: cx(j), cy: dy, r }) : null)));
      if (mark) {
        g.addEventListener('click', e => { e.stopPropagation(); onMark(mark); });
        g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onMark(mark); } });
      }
      return g;
    }));
  }

  const hair = s('line', { class: 'hair', y1: 30, y2: bottom + 6 });
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: `trend${animate ? ' animate' : ''}`, role: 'img', 'aria-label': summaryLabel(days, series) },
    defs,
    days.map((d, i) => (showLabel(i) ? s('line', { class: 'day-line', x1: x(i), x2: x(i), y1: 34, y2: bottom }) : null)),
    days.map((d, i) => (showLabel(i) ? s('g', { class: `day-label${d.logged ? '' : ' missing'}`, 'data-i': i },
      s('text', { x: labelX(i), y: 10, 'text-anchor': anchor(i), class: 'dow' }, parseDate(d.date).toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 3).toUpperCase()),
      s('text', { x: labelX(i), y: 24, 'text-anchor': anchor(i), class: 'dom' }, String(parseDate(d.date).getDate()))) : null)),
    s('line', { class: 'baseline', x1: left, x2: right, y1: bottom, y2: bottom }),
    s('g', { class: 'plot', mask: `url(#fade-${id})` }, areas),
    hair,
    routineRow());

  // One key: each line's name and its value on the focused day (today unless the finger is on the chart)
  const when = h('span', { class: 'when' });
  // The focused day's routines, in words, beside its date
  const routineNote = h('span', { class: 'routine-note' });
  const keys = series.map(sr => {
    const val = h('strong');
    const btn = h('button', {
      type: 'button', class: `key${hidden.has(sr.key) ? '' : ' on'}`, 'aria-pressed': String(!hidden.has(sr.key)),
      style: sr.key === 'pain' ? `--c:${PAIN_STOPS.at(-1)};--key:linear-gradient(90deg,${PAIN_STOPS.join(',')})` : `--c:${sr.palette[0]}`, onclick: () => onToggle(sr.key),
    }, h('i', { 'aria-hidden': 'true' }), h('span', { class: 'key-name' }, sr.label), val);
    return { sr, btn, val };
  });
  const add = onAdd ? h('button', { type: 'button', class: 'key-add', 'aria-label': 'Choose what the chart shows', title: 'Chart data', onclick: onAdd }, '•••') : null;
  // The routine marks get key entries, only when there's one in view: done, and changed (which opens the changes)
  const anyDone = routineDays.some(d => d.items.some(it => it.done));
  const doneKey = anyDone ? h('span', { class: 'key routine-key done' }, h('i', { 'aria-hidden': 'true' }), h('span', { class: 'key-name' }, 'Routine')) : null;
  const changeKey = marks.length ? h('button', { type: 'button', class: 'key routine-key changed', onclick: () => onMark(null) }, h('i', { 'aria-hidden': 'true' }), h('span', { class: 'key-name' }, 'Changed')) : null;
  const legend = h('div', { class: 'legend', role: 'group', 'aria-label': 'Lines on the chart' }, keys.map(k => k.btn), doneKey, changeKey, add);

  let current = home;
  function focus(i) {
    current = i;
    hair.setAttribute('x1', x(i));
    hair.setAttribute('x2', x(i));
    for (const g of svg.querySelectorAll('.day-label')) g.classList.toggle('on', Number(g.dataset.i) === i);
    const d = days[i];
    when.textContent = d.logged ? dayLabel(d.date) : `${dayLabel(d.date)} · no check-in`;
    // Days without a value just show the name; no placeholder dashes
    for (const k of keys) { const v = d.logged ? k.sr.format(i) : ''; k.val.textContent = /^–/.test(v) ? '' : v; }
    const rd = routineDays.find(x => x.i === i);
    routineNote.textContent = rd ? describe(rd) : '';
  }
  const dayAt = e => {
    const r = svg.getBoundingClientRect();
    const fx = ((e.clientX - r.left) / r.width) * W;
    return Math.max(0, Math.min(n - 1, Math.round(((fx - left) / (right - left)) * (n - 1))));
  };
  // With a mouse the key follows the pointer and goes back to today when it leaves. On a phone there's
  // no hover: a tap picks a day and it stays picked; tapping that day again goes back to today.
  let press = null;
  svg.addEventListener('pointermove', e => {
    // With a tap to open, a finger has to travel a little before it's picking days rather than tapping
    if (press && !press.moved) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8) return;
      press.moved = true;
      svg.classList.remove('pressing');
    }
    if (e.pointerType === 'mouse' || e.buttons) focus(dayAt(e));
  });
  svg.addEventListener('pointerdown', e => {
    if (onTap && !e.target.closest('.rday[role="button"]')) {
      press = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
      svg.classList.add('pressing');
      return;
    }
    const i = dayAt(e);
    focus(e.pointerType !== 'mouse' && i === current && i !== home ? home : i);
  });
  const lift = e => {
    svg.classList.remove('pressing');
    const p = press;
    press = null;
    if (e.type === 'pointerup' && p && !p.moved && performance.now() - p.t < 600) onTap();
  };
  svg.addEventListener('pointerup', lift);
  svg.addEventListener('pointercancel', lift);
  svg.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') focus(home); });
  focus(home);

  return h('div', { class: 'trend-wrap' }, svg, h('div', { class: 'trend-readout', 'aria-live': 'polite' }, when, routineNote), legend);
}

/** "Daily mobility and Gym · Push done · Gym · Legs changed" */
function describe(d) {
  const list = xs => (xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
  const done = d.items.filter(it => it.done).map(it => it.label);
  const changed = d.items.filter(it => it.changed).map(it => it.label);
  return [done.length ? `${list(done)} done` : '', changed.length ? `${list(changed)} changed` : ''].filter(Boolean).join(' · ');
}

function summaryLabel(days, series) {
  const logged = days.filter(d => d.logged).length;
  if (!logged) return 'Trend chart: no check-ins in this period yet.';
  return `Trend over ${days.length} days with ${logged} check-ins, showing ${series.map(sr => sr.label).join(', ')}.`;
}
