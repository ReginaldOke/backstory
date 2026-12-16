// The chart, opened up. It grows out of the Trends chart on Home, keeping the same days in the same place,
// then zooms into the moments worth seeing, one at a time: a headline for each, the two lines that tell it
// bright and the rest stepped back, and a dashed arch from what happened to the pain that followed. The
// layers sit apart in depth, so the chart tilts and peels like a stack of glass. Drag the days to move
// through them; let go and it settles on the next moment. Three ways to look: Moments (flares, unusual days,
// the calmest stretch, now) and Patterns (each thing that moves with pain, on a day it shows, then what's
// emerging).
import { h, s, toast, vibrate, sheet } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { localDate, parseDate, daysBetween, dayLabel } from '../lib/dates.js';
import { painRange, painColour, PAIN_STOPS } from '../lib/pain-colour.js';
import { storyOf, liveSignal, weekTrend, standout } from '../lib/story.js';
import { findingsOf } from '../lib/findings.js';
import { meaningfulChanges } from '../lib/routine-changes.js';
import { flareEpisodes } from '../lib/analysis.js';
import { allPatterns, engineNow, engineRisks } from '../lib/pattern-list.js';
import { LEVEL, confidenceWord } from '../lib/engine-words.js';
// The engine's tiers as confidence levels; the older correlation words as they are
const sureWord = c => (LEVEL[c] ? confidenceWord(c) : c);
import { stillMinutes, sitLead } from '../lib/reminders-core.js';
import { sitting } from '../lib/sitting.js';
import { smoothPath } from './chart.js';
import { dayContent } from './lens-day.js';
import { Body3D, webglAvailable } from './body3d.js';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Lines beside pain take hues pain never uses (it runs green to red): pinks and violets for things that go
// with more pain, blues for things that go with less
const BAD_HUES = ['#ff86bd', '#b98cff', '#ffa3dc', '#9d8cff'];
const GOOD_HUES = ['#6cbcff', '#7fe6ff', '#94a3ff', '#5fd8e8'];
const SITTING = /\b(sit|sitting|sat|desk|chair|driv|commut|couch|sofa)\w*/i;

// ---------- What it shows ----------

let cache = { key: null, story: null };
/** The story for the diary as it is, worked out again only when the diary changes. */
export function currentStory() {
  const data = R.snapshot(), today = localDate();
  const key = [today, data.dailyEntries.length, data.dailyEntries.reduce((n, e) => n + (e.painScore ?? 0), 0), data.factorLogs.length, (data.healthDays ?? []).length].join('|');
  const engine = engineNow(data, R.factors.all(), today);
  if (cache.key !== key || cache.engine !== engine) cache = { key, engine, story: storyOf(data, R.factors.all(), today, engine) };
  return cache.story;
}

let riskCache = { key: null, risks: [] };
/** One thing worth doing now, or null (see liveSignal). Stillness counts only where the phone tracks motion. */
export function liveNow() {
  const story = currentStory();
  if (!story) return null;
  const s = R.settings(), now = new Date(), today = localDate();
  const hours = s.reminder?.activeHours?.[now.getDay()];
  const mins = now.getHours() * 60 + now.getMinutes(), hm = t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; };
  const inHours = hours?.on && mins >= hm(hours.start) && mins < hm(hours.end);
  const stillMin = s.motionOk && s.reminder?.enabled && s.lastMovementAt && inHours ? stillMinutes(s.lastMovementAt, now, s.reminder.activeHours) : null;
  if (riskCache.key !== cache.key) riskCache = { key: cache.key, risks: engineRisks(R.snapshot(), R.factors.all(), today) };
  // Near the sitting limit your check-ins point to: that comes first (lib/sitting.js), once you've sat
  // a little since you last moved
  const sit = inHours && stillMin >= 15 ? sitting(now) : null;
  return liveSignal({ story, risks: riskCache.risks, stillMin, movedAt: s.lastMovementAt, today, sit: sit && sit.sat >= sit.limitMin - sitLead(sit.limitMin) ? sit : null });
}

const short = d => parseDate(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const lower = n => (/^[A-Z][a-z]/.test(n) ? n[0].toLowerCase() + n.slice(1) : n);

/**
 * The day in the last five weeks that shows a line's link with pain best: both high, or (for a helper) it
 * high and pain low. taken: days already showing another link (by the day of the pain), passed over.
 */
function showcase(story, l, taken = new Set()) {
  const n = story.days.length;
  let best = null;
  for (let k = Math.max(0, n - 35); k < n - l.lag; k++) {
    const u = l.values[k], p = story.days[k + l.lag]?.pain;
    if (u == null || p == null || taken.has(k + l.lag)) continue;
    const score = l.bad ? u * p : u * (10 - p);
    if (!best || score > best.score) best = { k, score };
  }
  return best?.k ?? null;
}

/** What to do about a moment, where there's something useful: a routine, or the page behind it. */
function actionFor(stop, story) {
  const routine = R.routines.onHome();
  const line = [...story.lines, ...story.context].find(l => l.id === stop.lineId);
  if (line && line.bad && SITTING.test(line.name) && routine) return { label: 'Start routine', href: `#/routine/${routine.id}/run` };
  if (line) return { label: `About ${lower(line.name)}`, href: line.href };
  return null;
}

/** Stops for each way of looking, each with how to frame it. */
function stopsFor(story) {
  const n = story.days.length;
  const data = R.snapshot();
  const changes = meaningfulChanges(data.routineChanges ?? [], R.routines.doneDays()).map(c => ({ ...c, name: R.routines.get(c.routineId)?.name }));
  // Days since the last flare-up ended, for the moment that's now
  const lastFlare = flareEpisodes(data.dailyEntries.filter(e => e.painScore != null), data.flares ?? []).at(-1);
  const flareFree = lastFlare ? daysBetween(lastFlare.end, story.today) : 0;
  const at = i => story.days[i]?.pain;
  const live = liveNow();
  const routine = R.routines.onHome();
  const lastI = story.days.map(d => d.pain).findLastIndex(p => p != null);
  const todayPain = at(n - 1);
  const usual = (() => {
    const ps = story.days.slice(-8, -1).map(d => d.pain).filter(p => p != null);
    return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null;
  })();
  const nowStop = {
    id: 'now', i: todayPain != null ? n - 1 : lastI, kind: 'now', tone: live ? 'bad' : 'now', lineId: live?.lineId, frame: 'stop',
    title: live ? live.title : todayPain != null ? (usual == null || Math.abs(todayPain - usual) < 0.75 ? 'Today is about your usual' : `Today is ${todayPain > usual ? 'harder' : 'easier'} than usual`) : 'No check-in yet today',
    // Live, the headline and the button say it all; how long you've been still sits on the chart
    body: live ? '' : `${todayPain != null ? `Pain ${todayPain}/10${usual != null ? `, against ${Math.round(usual * 10) / 10} over the past week` : ''}.` : lastI >= 0 ? `Your last check-in was ${short(story.days[lastI].date)}.` : ''}${flareFree >= 3 ? ` ${flareFree} days since your last flare-up.` : ''}`,
    action: live && routine ? { label: 'Start routine', href: `#/routine/${routine.id}/run` } : todayPain == null ? { label: 'Check in', href: '#/checkin' } : null,
    callout: lastI >= 0 ? { to: { i: lastI }, text: live?.note ?? `${at(lastI)}/10` } : null,
  };
  // Routine changes are moments too: what pain did in the week after, against the week before
  const avg = (a, b) => { const ps = story.days.slice(Math.max(0, a), Math.max(0, b + 1)).map(d => d.pain).filter(p => p != null); return ps.length >= 3 ? Math.round((ps.reduce((x, y) => x + y, 0) / ps.length) * 10) / 10 : null; };
  const changeStops = changes.filter(c => c.date >= story.first && c.date <= story.today).slice(-3).map(c => {
    const k = daysBetween(story.first, c.date), was = avg(k - 7, k - 1), now = avg(k, k + 6);
    const d = was != null && now != null ? now - was : null;
    return {
      id: `change.${c.routineId}.${c.date}`, i: k, kind: 'change', frame: 'stop', mark: k,
      tone: d == null || Math.abs(d) < 0.5 ? 'now' : d < 0 ? 'good' : 'bad', kicker: 'Routine change',
      title: `${c.summary}${c.name && !c.summary.includes(c.name) ? ` in ${c.name}` : ''}`,
      body: `${d == null ? 'Too soon to compare the weeks either side.' : `Pain averaged ${was} the week before and ${now} the week after.`}`,
      callout: story.days[k]?.pain != null ? { to: { i: k }, text: `${story.days[k].pain}/10` } : null,
      action: R.routines.get(c.routineId) ? { label: 'See the routine', href: `#/routine/${c.routineId}` } : null,
    };
  });
  const moments = [...story.stops.map(st => ({ ...st, frame: st.span ? 'span' : 'stop', action: actionFor(st, story) })), ...changeStops]
    .sort((a, b) => a.i - b.i).slice(-10).concat(nowStop); // the ten latest, then now

  // One link to a day: the surest picks its day first (lines come surest first), the rest take others
  const taken = new Set();
  const links = story.lines.flatMap(l => {
    const k = showcase(story, l, taken);
    if (k == null) return [];
    taken.add(k + l.lag);
    return [{
      id: `link.${l.id}`, kind: 'link', tone: l.bad ? 'bad' : 'good', lineId: l.id, frame: 'link', i: k,
      kicker: `${['Same day', 'A day later', 'Two days later'][l.lag]} · ${sureWord(l.sure)}`, title: l.title, body: l.body,
      callout: { from: { line: l.id, i: k }, to: { i: k + l.lag }, text: `${l.name} ${l.fmt(l.raw[k])}, then pain ${story.days[k + l.lag].pain}/10` },
      action: actionFor({ lineId: l.id }, story),
    }];
  });

  // Patterns: the tested findings (findings.js), then the diary's own patterns that those don't cover
  // (what comes before flares, pairs of things, routines started or changed, weeks of exercise)
  const firsts = new Map();
  for (const l of data.factorLogs) if (Number(l.value) > 0 && (!firsts.has(l.factorId) || l.date < firsts.get(l.factorId))) firsts.set(l.factorId, l.date);
  const findings = findingsOf(story, { changes, firsts, names: new Map(R.factors.all().map(f => [f.id, f.name])), flares: data.flares ?? [] }).map(f => ({
    ...f, frame: 'span',
    action: f.routineId && R.routines.get(f.routineId) ? { label: 'See the routine', href: `#/routine/${f.routineId}` }
      : f.routine && routine ? { label: 'Start routine', href: `#/routine/${routine.id}/run` }
        : f.lineId ? actionFor({ lineId: f.lineId }, story) : null,
  }));
  const lineIn = id => story.lines.find(l => id.includes(l.id));
  const covered = /^(lag\.|subject\.|month$|weekday$)/;
  const patterns = [...findings, ...allPatterns().filter(p => !covered.test(p.id)).slice(0, 4).map(p => {
    const date = p.id.match(/\d{4}-\d{2}-\d{2}/)?.[0];
    const line = lineIn(p.id);
    const from = date && date >= story.first ? daysBetween(story.first, date) : null;
    return {
      id: `pattern.${p.id}`, kind: 'pattern', tone: p.bad ? 'bad' : 'good', kicker: 'Pattern', title: p.title, body: '',
      lineId: line?.id, flares: p.kind === 'flare', trend: p.kind === 'trend' || p.kind === 'week',
      frame: 'span', span: from != null ? [Math.max(0, from - 7), n - 1] : [Math.max(0, n - 28), n - 1], mark: from,
      action: { label: 'See the details', href: p.href ?? `#/insight/${p.id}` },
    };
  })];
  // One list: each thing that moves with pain shown on a day, surest first, then the rest of the patterns,
  // leaving out any that's about a line a link already shows
  const linked = new Set(links.map(l => l.lineId));
  return { moments, patterns: [...links, ...patterns.filter(p => !p.lineId || !linked.has(p.lineId))] };
}

// ---------- The view ----------

const CLOSE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const CHEV = d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${d ? 'M9.5 5.5 16 12l-6.5 6.5' : 'M14.5 5.5 8 12l6.5 6.5'}"/></svg>`;
// What tells you most comes first: patterns, then the moments themselves
const LENSES = [['patterns', 'Patterns'], ['moments', 'Moments']];
// Bad leans coral, good sea-glass, and neutral a periwinkle that sits with the sky's navy and blue
const TONE = { bad: '#ff6b6b', good: '#4fd1a5', now: '#8b96c8' };

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const easeInOut = t => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2);
const easeOut = t => 1 - (1 - t) ** 5;
const wait = ms => new Promise(r => setTimeout(r, ms));

let open = null;

/**
 * Opens the chart full screen. from: the Trends chart (an svg) it grows out of, or any element (a banner).
 * home: { start, length } the days the chart on Home showed, so it starts as that chart did.
 * focus: 'now', a stop's id or a line's id to start on.
 */
export function openLens({ from = null, home = null, focus = null, lens: startLens = null } = {}) {
  if (open) return;
  const story = currentStory();
  if (!story) return toast('Check in at least once first');
  const stops = stopsFor(story);
  const n = story.days.length;
  const { lo, hi } = painRange();
  const pc = painColour();
  const hue = new Map();
  let bi = 0, gi = 0;
  // Every line on the chart: the tested links first, then the rest of what's recorded, for context
  const drawn = [...story.lines, ...story.context];
  for (const l of drawn) hue.set(l.id, l.bad ? BAD_HUES[bi++ % BAD_HUES.length] : GOOD_HUES[gi++ % GOOD_HUES.length]);
  // Lines read as trends, not spikes: a light smoothing over neighbouring days with a value
  const smoothed = new Map(drawn.map(l => [l.id, l.values.map((u, i) => {
    if (u == null) return null;
    const near = [[i - 1, 0.25], [i, 0.5], [i + 1, 0.25]].filter(([j]) => l.values[j] != null);
    return near.reduce((t, [j, k]) => t + l.values[j] * k, 0) / near.reduce((t, [, k]) => t + k, 0);
  })]));
  const trend = weekTrend(story.days);
  const usualPain = (() => { const ps = story.days.map(d => d.pain).filter(p => p != null).sort((a, b) => a - b); return ps.length ? ps[ps.length >> 1] : 0; })();

  // ----- State -----
  // It opens on Patterns when there are any, or on now for a live notice
  let lens = stops[startLens]?.length ? startLens : focus === 'now' ? 'moments' : LENSES.map(([k]) => k).find(k => stops[k].length) ?? 'moments';
  const index = { moments: stops.moments.length - 1, patterns: 0 };
  if (focus && focus !== 'now') {
    for (const [k, list] of Object.entries(stops)) { const j = list.findIndex(x => x.id === focus || x.lineId === focus); if (j >= 0) { lens = k; index[k] = j; break; } }
  }
  // Pinched out (or a double tap): as much of the diary as fits, every moment marked on it
  let overview = false;
  const overviewStop = (() => {
    const len = Math.min(n, 120), a = n - len, ps = story.days.slice(a).map(d => d.pain).filter(p => p != null);
    const avg = ps.length ? Math.round((ps.reduce((x, y) => x + y, 0) / ps.length) * 10) / 10 : null;
    const flares = stops.moments.filter(m => m.kind === 'flare' && m.i >= a).length;
    return {
      id: 'overview', kind: 'overview', tone: 'now', frame: 'span', span: [a, n - 1],
      title: a === 0 ? 'All your data' : `Your last ${len} days`,
      body: `${avg != null ? `Pain averaged ${avg}` : ''}${flares ? `, with ${flares} flare-up${flares === 1 ? '' : 's'}` : ''}.`,
    };
  })();
  // Scrolled freely to a day that isn't one of the moments: it says what that day was
  let free = null;
  const stop = () => (overview ? overviewStop : free ?? stops[lens][index[lens]]);
  // Everything that moves is a number eased toward a target: where the middle of the screen is (in days),
  // how wide a day is, the tilt and the gap between layers, how far the chart has come in, and each line's brightness
  const v = { center: n - 1, dayW: 40, tilt: 0, peel: 0, ui: 0, lead: new Map(), drag: 0, morph: 1 };
  const tweens = new Map();
  // After a swipe, the days ride a spring that starts at the finger's own speed, so letting go never
  // lurches; it settles critically damped (no bounce). Other moves (buttons, keys, the tour) use tweens.
  const springs = new Map();
  const tween = (key, to, ms, ease = easeInOut, delay = 0) => new Promise(res => {
    springs.delete(key);
    tweens.set(key, { from: v[key], to, t0: performance.now() + delay, ms: REDUCED ? Math.min(ms, 260) : ms, ease, res });
  });
  // A glide: slows like an iOS scroll (an exponential decay) from the finger's own speed, and comes to
  // rest exactly on its target. With no speed to match, it simply eases there.
  const DECAY = 5, decay = t => (1 - Math.exp(-DECAY * t)) / (1 - Math.exp(-DECAY)), SLOPE = DECAY / (1 - Math.exp(-DECAY));
  function glide(to, vel = 0) {
    const far = to - v.center;
    const ms = Math.abs(vel) > 2e-4 && Math.sign(vel) === Math.sign(far) ? clamp((far * SLOPE) / vel, 280, 1500) : clamp(420 + Math.abs(far) * v.dayW * 0.9, 420, 900);
    tween('center', to, ms, decay);
    return ms;
  }
  let closing = false;
  // Lines switched on or off from the key while looking: they stay that way from stop to stop
  const keyOn = new Set(), keyOff = new Set();
  let targets = new Map(); // how bright each line is heading to

  // ----- DOM -----
  // The sky opens already tinted for the day it lands on, rather than drifting into it
  const opening = stop(), landing = opening.callout?.to?.i ?? opening.i;
  const sky = h('div', { class: 'lens-sky', 'aria-hidden': 'true', style: `--glow-a:${landing != null && story.days[landing]?.pain != null ? pc(story.days[landing].pain).deep : TONE.now}` });
  const closeBtn = h('button', { type: 'button', class: 'lens-btn', 'aria-label': 'Close', onclick: () => close() });
  closeBtn.innerHTML = CLOSE_ICON;
  const pills = new Map();
  const shown = LENSES.filter(([k]) => stops[k].length);
  const pillBar = h('div', { class: 'lens-pills', role: 'tablist' }, shown.map(([k, label]) => {
    const b = h('button', { type: 'button', role: 'tab', onclick: () => { setLens(k); } }, label);
    pills.set(k, b);
    return b;
  }));
  const head = h('div', { class: 'lens-head', 'aria-live': 'polite' });
  // The chart: a stack of layers in a tilting frame
  const layer = (cls, z) => {
    const svg = s('svg', { class: 'lens-svg', 'aria-hidden': 'true' });
    const el = h('div', { class: `lens-layer ${cls}`, style: `--z:${z}` }, svg);
    return { el, svg };
  };
  const grid = layer('grid', -70);
  const lineLayers = drawn.map(l => {
    const L = layer('line', -36);
    const c = hue.get(l.id);
    L.svg.innerHTML = `<defs><linearGradient id="lf-${l.id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".26"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>
      <path class="area" fill="url(#lf-${l.id})"/><path class="glow" stroke="${c}"/><path class="stroke" stroke="${c}"/>`;
    return { l, ...L, area: L.svg.querySelector('.area'), glow: L.svg.querySelector('.glow'), stroke: L.svg.querySelector('.stroke') };
  });
  const trendLayer = layer('trend', 12);
  trendLayer.svg.innerHTML = '<path class="trend-line"/>';
  const trendPath = trendLayer.svg.querySelector('path');
  const painLayer = layer('pain', 26);
  const stopsCss = PAIN_STOPS.map((c, k) => `<stop offset="${(k / (PAIN_STOPS.length - 1)) * 100}%" stop-color="${c}"/>`).join('');
  painLayer.svg.innerHTML = `<defs><linearGradient id="lens-pain" gradientUnits="userSpaceOnUse" x1="0" x2="0">${stopsCss}</linearGradient>
      <linearGradient id="lens-pain-fade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".42"/><stop offset=".6" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <mask id="lens-pain-mask" maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill="url(#lens-pain-fade)"/></mask></defs>
      <path class="area" fill="url(#lens-pain)" mask="url(#lens-pain-mask)"/><path class="glow" stroke="url(#lens-pain)"/><path class="stroke" stroke="url(#lens-pain)"/><path class="core"/><g class="rings"></g>
      <g class="fc"><rect class="fc-band" rx="7"/><path class="fc-line"/><circle class="fc-dot" r="6" filter="url(#lens-bead)"/></g>`;
  const painGrad = painLayer.svg.querySelector('#lens-pain');
  const [painArea, painGlow, painStroke, painCore] = ['.area', '.glow', '.stroke', '.core'].map(q => painLayer.svg.querySelector(q));
  const rings = painLayer.svg.querySelector('.rings');
  const [fcGroup, fcBand, fcLine, fcDot] = ['.fc', '.fc-band', '.fc-line', '.fc-dot'].map(q => painLayer.svg.querySelector(q));
  const callLayer = layer('call', 34);
  // Points are glowing beads in the line's colour with a bright core, like the lines' own glow; no outline
  callLayer.svg.innerHTML = `<defs><filter id="lens-bead" x="-150%" y="-150%" width="400%" height="400%"><feGaussianBlur stdDeviation="3.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
    <line class="cursor"/><path class="arch"/><circle class="pulse" r="7"/><circle class="dot a" r="5.5" filter="url(#lens-bead)"/><circle class="dot b" r="7" filter="url(#lens-bead)"/><circle class="core a" r="2"/><circle class="core b" r="2.6"/>`;
  const [arch, dotA, dotB, pulse, cursorLine, coreA, coreB] = ['.arch', '.dot.a', '.dot.b', '.pulse', '.cursor', '.core.a', '.core.b'].map(q => callLayer.svg.querySelector(q));
  const tag = h('div', { class: 'lens-note' });
  callLayer.el.append(tag);
  const tilt = h('div', { class: 'lens-tilt' }, grid.el, ...lineLayers.map(x => x.el), trendLayer.el, painLayer.el, callLayer.el);
  const stage = h('div', { class: 'lens-stage' }, tilt);
  const legend = h('div', { class: 'lens-legend', role: 'group', 'aria-label': 'Lines on the chart' });
  const prev = h('button', { type: 'button', class: 'lens-step', 'aria-label': 'Previous', onclick: () => { step(-1); } });
  prev.innerHTML = CHEV(0);
  const next = h('button', { type: 'button', class: 'lens-step', 'aria-label': 'Next', onclick: () => { step(1); } });
  next.innerHTML = CHEV(1);
  // Back and on through the findings, top right where a thumb rests (a flick across the chart does the
  // same); below the chart, a dot for each finding, the current one drawn out long
  const stepper = h('div', { class: 'lens-stepper', role: 'group', 'aria-label': 'Findings' }, prev, next);
  const count = h('span', { class: 'sr-only', 'aria-live': 'polite' });
  const dots = h('div', { class: 'lens-dots', 'aria-hidden': 'true' });
  const pager = h('div', { class: 'lens-pager' }, dots, count);
  // The day under the cursor, in full, below the chart: scroll down to it, or tap the chevron. It follows
  // the cursor, so moving through the days above changes the day it shows.
  const grabber = h('button', { type: 'button', class: 'lens-grab', 'aria-label': 'Show this day', onclick: () => daySection.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth' }) });
  grabber.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9.5 12 15l6-5.5"/></svg>';
  const daySection = h('section', { class: 'lens-dayview', 'aria-label': 'This day' });
  let dayShown = null, dayTimer = 0;
  // One small figure, made once and moved from day to day (making one is slow); just looking, not turning
  const dayBody = webglAvailable() ? Body3D({ markers: [], readOnly: true }) : null;
  // It stops for good once taken off the page, so between days it waits here, out of sight
  const bodyPark = h('div', { class: 'dp-park', 'aria-hidden': 'true' }, dayBody);
  const dayDate = () => story.days[clamp(Math.round(v.center), 0, n - 1)].date;
  // Filled once the days stop moving, so swiping through them stays smooth
  function fillDay() {
    if (dayDate() === dayShown) return;
    clearTimeout(dayTimer);
    dayTimer = setTimeout(fillNow, dayShown ? 260 : 0);
  }
  function fillNow() {
    const d = dayDate();
    if (d === dayShown || closing) return;
    dayShown = d;
    if (dayBody) bodyPark.append(dayBody);
    daySection.replaceChildren(dayContent(d, dayBody));
    for (const a of daySection.querySelectorAll('a')) a.addEventListener('click', () => close({ instant: true }));
  }
  const ui = h('div', { class: 'lens-ui' },
    h('div', { class: 'lens-top' }, closeBtn, pillBar.children.length > 1 ? pillBar : h('span'), stepper),
    head, stage, legend, pager, grabber);
  const scroller = h('div', { class: 'lens-scroll' }, ui, daySection);
  const root = h('div', { class: 'lens', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Your chart, full screen' }, sky, scroller, bodyPark);
  document.body.append(root);
  document.body.classList.add('lens-open');

  // ----- Drawing -----
  let W = stage.clientWidth, H = stage.clientHeight;
  const TOP = 56, PAD_B = 22;
  // The plot's box on screen. Full size it fills the stage; coming in from Home it starts as the plot of
  // Home's chart and grows (v.morph 0 to 1), so the chart itself is redrawn larger each frame, never stretched
  const B = { x: 0, w: 1, top: TOP, bottom: 1 };
  let homeBox = null;
  function placeBox() {
    const full = { x: 0, w: W, top: TOP, bottom: H - PAD_B }, m = v.morph;
    const from = homeBox ?? full;
    for (const k of ['x', 'w', 'top', 'bottom']) B[k] = from[k] + (full[k] - from[k]) * m;
  }
  const yPain = p => B.bottom - (p / 10) * (B.bottom - B.top);
  const yLine = u => B.bottom - (0.04 + u * 0.86) * (B.bottom - B.top);
  // The chart stops at its ends: near the first or last day the days stay put and the cursor walks out
  // toward that day instead, so there's never empty space past either end (a little room is kept for
  // a forecast just past the last day). Where all the days fit, they sit in the middle.
  const viewCenter = () => {
    const half = W / 2 / v.dayW, room = Math.max(0.9, 34 / v.dayW);
    const lo = -room + half, hi = n - 1 + room - half;
    return lo > hi ? (lo + hi) / 2 : clamp(v.center, lo, hi);
  };
  const xAt = i => B.x + B.w / 2 + (i - viewCenter()) * v.dayW * (B.w / W);
  const pointOf = (key, i) => {
    if (key === 'pain') { const p = story.days[i]?.pain; return p == null ? null : { x: xAt(i), y: yPain(p) }; }
    const u = smoothed.get(key)?.[i];
    return u == null ? null : { x: xAt(i), y: yLine(u) };
  };
  function sizeLayers() {
    W = stage.clientWidth; H = stage.clientHeight;
    for (const L of [grid, trendLayer, painLayer, callLayer, ...lineLayers]) L.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  }
  const curve = pts => (pts.length ? smoothPath(pts, B.top - 10, B.bottom) : '');
  const visible = () => {
    const half = W / 2 / v.dayW + 2, c = viewCenter();
    return [Math.max(0, Math.floor(c - half)), Math.min(n - 1, Math.ceil(c + half))];
  };
  /** Points of a series across the days in view, with one beyond each edge so the curve runs off screen. */
  function seriesPts(get, a, b) {
    const out = [];
    let before = null, after = null;
    for (let i = a - 1; i >= 0 && before == null; i--) if (get(i) != null) before = i;
    for (let i = b + 1; i < n && after == null; i++) if (get(i) != null) after = i;
    if (before != null) out.push({ x: xAt(before), y: get(before) });
    for (let i = a; i <= b; i++) { const y = get(i); if (y != null) out.push({ x: xAt(i), y }); }
    if (after != null) out.push({ x: xAt(after), y: get(after) });
    return out;
  }
  const setAttrs = (el, o) => { for (const k in o) el.setAttribute(k, o[k]); };
  const band = s('rect', { class: 'band', rx: 12, opacity: 0 });
  grid.svg.append(band);
  const marks = [];
  const dayMark = k => marks[k] ?? (marks[k] = (() => {
    const g = s('g'), line = s('line', { class: 'day' }), dow = s('text', { class: 'dow' }), dom = s('text', { class: 'dom' });
    g.append(line, dow, dom);
    grid.svg.append(g);
    return { g, line, dow, dom, i: -1, every: 0, on: false };
  })());
  const fmtDow = new Intl.DateTimeFormat(undefined, { weekday: 'short' }), fmtMon = new Intl.DateTimeFormat(undefined, { month: 'short' });

  let ringFor = null, tagSize = null;
  const markLine = s('line', { class: 'mark' });
  rings.before(markLine);
  // Where a finding's dot sits: on the pain line at the day it settles on (the nearest day with a score)
  const dotDay = x => {
    const c = clamp(Math.round(frameOf(x).center), 0, n - 1);
    for (let d = 0; d < n; d++) for (const k of [c - d, c + d]) if (story.days[k]?.pain != null) return k;
    return c;
  };
  function draw() {
    placeBox();
    painGrad.setAttribute('y1', yPain(lo)); painGrad.setAttribute('y2', yPain(hi));
    const [a, b] = visible();
    const st = stop();
    const cur = clamp(Math.round(v.center), 0, n - 1);
    // Grid: a hairline and a label for each day when there's room, else each week or month
    const every = v.dayW >= 30 ? 1 : v.dayW >= 9 ? 7 : v.dayW >= 3 ? 14 : 30;
    if (st.kind === 'calm') {
      const x0 = xAt(st.span[0] - 0.5), x1 = xAt(st.span[1] + 0.5);
      setAttrs(band, { x: x0, y: B.top - 8, width: Math.max(0, x1 - x0), height: B.bottom - B.top + 8, opacity: v.ui });
    } else band.setAttribute('opacity', 0);
    // The day marks are kept and moved rather than made again each frame
    let used = 0;
    for (let i = a; i <= b; i++) {
      const date = parseDate(story.days[i].date);
      if (!(every === 1 || (every === 30 ? date.getDate() === 1 : (n - 1 - i) % every === 0))) continue;
      const m = dayMark(used++), x = xAt(i).toFixed(1), on = i === cur && every === 1;
      if (m.i !== i || m.every !== every) {
        m.i = i; m.every = every;
        m.dow.textContent = (every === 30 ? fmtMon : fmtDow).format(date).toUpperCase();
        m.dom.textContent = every === 30 ? '' : date.getDate();
      }
      if (m.on !== on) { m.on = on; for (const el of [m.line, m.dow, m.dom]) el.classList.toggle('on', on); }
      setAttrs(m.line, { x1: x, x2: x, y1: B.top - 10, y2: B.bottom });
      setAttrs(m.dow, { x, y: B.top - 42 });
      setAttrs(m.dom, { x, y: B.top - 24 });
      m.g.style.display = '';
    }
    for (let k = used; k < marks.length; k++) marks[k].g.style.display = 'none';

    // Lines beside pain: bright when they tell the story, stepped back otherwise
    for (const L of lineLayers) {
      const op = v.lead.get(L.l.id) ?? 0;
      L.el.style.opacity = op.toFixed(3);
      // A line that's off takes no layer at all, which keeps a phone's frames light
      const off = op < 0.005;
      if (L.off !== off) { L.off = off; L.el.style.display = off ? 'none' : ''; }
      // Off in the key: a faint hairline, no glow or fill, so it's there for context without competing
      L.el.classList.toggle('faint', op < 0.4);
      if (op < 0.005) continue;
      const pts = seriesPts(i => { const u = smoothed.get(L.l.id)[i]; return u == null ? null : yLine(u); }, a, b);
      const d = curve(pts);
      L.stroke.setAttribute('d', d);
      L.glow.setAttribute('d', d);
      L.area.setAttribute('d', pts.length > 1 ? `${d} L${pts.at(-1).x},${B.bottom} L${pts[0].x},${B.bottom} Z` : '');
    }
    // The weekly trend, for Patterns
    trendLayer.el.style.opacity = String(st.trend ? v.ui : 0);
    if (st.trend) trendPath.setAttribute('d', curve(seriesPts(i => (trend[i] == null ? null : yPain(trend[i])), a, b)));
    // Pain, in front
    const pp = seriesPts(i => (story.days[i].pain == null ? null : yPain(story.days[i].pain)), a, b);
    const pd = curve(pp);
    for (const el of [painStroke, painGlow, painCore]) el.setAttribute('d', pd);
    painArea.setAttribute('d', pp.length > 1 ? `${pd} L${pp.at(-1).x},${B.bottom} L${pp[0].x},${B.bottom} Z` : '');
    // A dot on pain at each finding in this view, and nowhere else: the places a swipe can land
    const list = overview ? stops.moments : stops[lens];
    if (ringFor !== list) {
      ringFor = list;
      rings.replaceChildren(...list.map(x => {
        const k = dotDay(x), c = s('circle', { class: 'ring', r: 5, filter: 'url(#lens-bead)' });
        c.style.setProperty('--c', pc(story.days[k]?.pain ?? usualPain).deep);
        return c;
      }));
    }
    [...rings.children].forEach((c, j) => {
      const p = pointOf('pain', dotDay(list[j]));
      const hide = !p || p.x < -20 || p.x > W + 20 || (!overview && !free && j === index[lens]);
      c.style.display = hide ? 'none' : '';
      if (!hide) setAttrs(c, { cx: p.x.toFixed(1), cy: p.y.toFixed(1), opacity: v.ui.toFixed(3) });
    });
    markLine.style.display = st.mark == null ? 'none' : '';
    if (st.mark != null) { const x = xAt(st.mark).toFixed(1); setAttrs(markLine, { x1: x, x2: x, y1: B.top - 10, y2: B.bottom, opacity: v.ui.toFixed(3) }); }

    // A forecast: a dashed step from the last check-in to the likely score, over a band of its likely range
    const fc = st.forecast;
    fcGroup.style.opacity = fc ? v.ui : 0;
    if (fc && story.days[fc.from]?.pain != null) {
      const x0 = xAt(fc.from), y0 = yPain(story.days[fc.from].pain), x = xAt(fc.i), y = yPain(fc.mid);
      const bw = clamp(v.dayW * 0.42, 10, 22);
      setAttrs(fcBand, { x: x - bw / 2, y: yPain(fc.hi + 0.5), width: bw, height: Math.max(8, yPain(fc.lo - 0.5) - yPain(fc.hi + 0.5)) });
      fcBand.style.fill = pc(fc.mid).deep;
      fcLine.setAttribute('d', `M${x0},${y0} C${x0 + (x - x0) / 2},${y0} ${x0 + (x - x0) / 2},${y} ${x},${y}`);
      fcLine.style.stroke = pc(fc.mid).deep;
      setAttrs(fcDot, { cx: x, cy: y });
      fcDot.style.stroke = fcDot.style.fill = pc(fc.mid).deep;
    }
    // The callout: a dashed arch from what happened to the pain it went with, and a note
    const c = st.callout ?? (fc ? { to: { i: fc.from }, forecast: true } : null);
    const pb = c && (c.forecast ? { x: xAt(fc.i), y: yPain(fc.mid) } : pointOf('pain', c.to.i));
    const pa = c?.from && pointOf(c.from.line, c.from.i);
    callLayer.el.style.opacity = v.ui.toFixed(3);
    const cx = xAt(v.center);
    for (const [k, val] of [['x1', cx], ['x2', cx], ['y1', B.top - 10], ['y2', B.bottom]]) cursorLine.setAttribute(k, val);
    cursorLine.style.opacity = overview ? 0 : st.frame === 'span' ? 0.35 : 1;
    // Hidden while its moment is scrolled out of view, rather than left stuck at the edge
    const inView = pb && pb.x > -12 && pb.x < W + 12;
    for (const el of [arch, dotA, dotB, coreA, coreB, pulse, tag]) el.style.visibility = inView ? '' : 'hidden';
    if (pb) {
      const col = pc(c.forecast ? fc.mid : story.days[c.to.i].pain).deep;
      dotB.setAttribute('cx', pb.x); dotB.setAttribute('cy', pb.y); dotB.style.fill = col;
      coreB.setAttribute('cx', pb.x); coreB.setAttribute('cy', pb.y);
      pulse.setAttribute('cx', pb.x); pulse.setAttribute('cy', pb.y); pulse.style.stroke = col;
      const apart = pa && Math.abs(pa.x - pb.x) > 2;
      if (pa) {
        const lift = Math.min(pa.y, pb.y) - (apart ? 34 + Math.abs(pa.x - pb.x) * 0.12 : 0);
        arch.setAttribute('d', apart ? `M${pa.x},${pa.y} C${pa.x},${lift} ${pb.x},${lift} ${pb.x},${pb.y}` : `M${pa.x},${pa.y} L${pb.x},${pb.y}`);
        arch.style.stroke = hue.get(c.from.line);
        dotA.setAttribute('cx', pa.x); dotA.setAttribute('cy', pa.y); dotA.style.fill = hue.get(c.from.line);
        coreA.setAttribute('cx', pa.x); coreA.setAttribute('cy', pa.y);
      }
      dotA.style.display = coreA.style.display = arch.style.display = pa ? '' : 'none';
      // The note above the points, kept on screen; below them when there's no room above
      const topY = Math.min(pb.y, pa?.y ?? pb.y) - (apart ? 52 : 20);
      const midX = pa ? (pa.x + pb.x) / 2 : pb.x;
      // Measured once per note, not every frame: reading layout mid-animation stalls it
      if (!tagSize) tagSize = [tag.offsetWidth || 160, tag.offsetHeight || 32];
      const [tw, th] = tagSize;
      let ty = topY - th;
      if (ty < B.top - 4) ty = Math.max(pb.y, pa?.y ?? 0) + 20;
      tag.style.transform = `translate3d(${clamp(midX - tw / 2, 10, W - tw - 10).toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
    }
    paintLegend(cur);
    // The sky's colour and the day below wait until the days come to rest: either one repainted
    // mid-swipe costs a phone frames
    if (!drag && !pinch && motion < 0.05) { paintGlow(st, cur); fillDay(); }
  }

  // The wash rising from the bottom follows the pain: the day under the cursor as the days move, or the
  // average across a stretch when the view shows one. Green when it's low, through gold to red.
  let glowKey = '';
  function glowAt(st, cur) {
    if (st.forecast) return pc(st.forecast.mid).deep;
    if (st.frame === 'span' || overview) {
      const ps = story.days.slice(st.span[0], st.span[1] + 1).map(d => d.pain).filter(p => p != null);
      return ps.length ? pc(ps.reduce((a, b) => a + b, 0) / ps.length).deep : TONE.now;
    }
    for (let d = 0; d <= 3; d++) for (const k of [cur - d, cur + d]) if (story.days[k]?.pain != null) return pc(story.days[k].pain).deep;
    return TONE.now;
  }
  function paintGlow(st, cur) {
    const c = glowAt(st, cur);
    if (c === glowKey) return;
    glowKey = c;
    sky.style.setProperty('--glow-a', c);
  }

  // The key: each line's value on the day under the cursor. Tapping a line brings it forward.
  let legendKey = '';
  const legendItems = [{ id: 'pain', name: 'Pain', c: PAIN_STOPS.at(-1), key: `linear-gradient(90deg,${PAIN_STOPS.join(',')})` }, ...drawn.map(l => ({ id: l.id, name: l.name, c: hue.get(l.id), key: hue.get(l.id) }))];
  const keyEls = new Map(legendItems.map(it => {
    const b = h('button', { type: 'button', class: 'lens-key', style: `--c:${it.c};--key:${it.key}`, onclick: () => it.id !== 'pain' && toggleLine(it.id) },
      h('i', { 'aria-hidden': 'true' }), h('span', {}, it.name), h('strong'));
    legend.append(b);
    return [it.id, b];
  }));
  // •••: every line there is, each with a switch to keep it on the chart (remembered), as on Home
  const pinned = new Set(R.settings().lensPinned ?? []);
  const more = h('button', { type: 'button', class: 'key-add lens-key-add', 'aria-label': 'Choose what the chart shows', onclick: () => openLines() }, '•••');
  legend.append(more);
  function openLines() {
    sheet(() => h('div', { class: 'stack data-sheet' },
      h('h2', {}, 'Chart data'),
      h('div', { class: 'data-list' }, drawn.map(l => h('label', { class: 'data-row' },
        h('i', { class: 'data-swatch', style: `--c:${hue.get(l.id)}`, 'aria-hidden': 'true' }),
        h('span', { class: 'grow' }, l.name, l.sure ? h('span', { class: 'hint block' }, sureWord(l.sure)) : null),
        h('input', {
          type: 'checkbox', class: 'switch', checked: (targets.get(l.id) ?? 0) >= 0.5, 'aria-label': `Show ${l.name}`,
          onchange: e => { e.target.checked ? pinned.add(l.id) : pinned.delete(l.id); keyOn.delete(l.id); if (e.target.checked) keyOff.delete(l.id); else keyOff.add(l.id); R.setSettings({ lensPinned: [...pinned] }, { quiet: true }); legendKey = ''; leadTo(400); },
        }))))), { tall: true });
  }
  function paintLegend(cur) {
    const key = `${cur}|${lens}|${[...v.lead].map(([k, o]) => `${k}${o > 0.5 ? 1 : o > 0.05 ? 0 : '-'}`).join()}`;
    if (key === legendKey) return;
    legendKey = key;
    const day = story.days[cur];
    keyEls.get('pain').lastChild.textContent = day.pain == null ? '' : `${day.pain}/10`;
    for (const l of drawn) {
      const el = keyEls.get(l.id), o = v.lead.get(l.id) ?? 0;
      el.hidden = o < 0.05;
      el.classList.toggle('dim', o < 0.5);
      // Values only for the lines in play; the rest are just their names, ready to be tapped forward
      el.lastChild.textContent = l.raw[cur] == null || o < 0.5 ? '' : l.fmt(l.raw[cur]);
    }
  }

  // ----- Moving between stops -----
  function frameOf(st) {
    if (st.frame === 'free') return { center: st.i, dayW: v.dayW };
    if (st.frame === 'span') {
      const [a, b] = st.span;
      return { center: (a + b) / 2, dayW: clamp((W * (st.kind === 'calm' ? 0.62 : 0.86)) / Math.max(1, b - a), 2, 64) };
    }
    if (st.frame === 'link') return { center: st.i, dayW: clamp(W / 12, 18, 56) };
    return { center: st.i, dayW: clamp(W / 8.5, 30, 70) };
  }
  // Which lines are bright: the one the stop is about (or the one picked in the key), dimmed otherwise
  function leadTo(ms) {
    const focusId = stop().lineId;
    // On a link, the other lines sink back so the two that tell it stand out
    root.classList.toggle('deep', stop().frame === 'link');
    // The other things the words above name (what stood out that day) come part way forward; nothing
    // lights up that the copy doesn't explain
    const st = stop(), named = new Set(overview ? [] : st.relevant ?? []);
    // Lines switched on in ••• stay bright; past the first six, a line shows only when it's on or named
    // Switched off from the key: a faint line, still in the key to switch back on
    const target = new Map(drawn.map((l, k) => [l.id, keyOff.has(l.id) ? 0.14 : keyOn.has(l.id) || l.id === focusId ? 1 : pinned.has(l.id) ? 0.85 : st.frame === 'link' ? 0 : named.has(l.id) ? 0.6 : k >= 6 ? 0 : 0.14]));
    targets = target;
    const from = new Map(v.lead);
    tweens.set('lead', { custom: t => { for (const [k, o] of target) v.lead.set(k, (from.get(k) ?? 0) + (o - (from.get(k) ?? 0)) * t); }, t0: performance.now(), ms, ease: easeOut, res: () => {} });
  }
  function setHead(st, dir) {
    // A small label over the headline: what kind of finding, and how sure (Strong, Clear, Early sign)
    const card = h('div', { class: `lens-card tone-${st.tone}` },
      h('h2', { class: 'lens-title' }, st.title),
      st.body ? h('p', { class: 'lens-sub' }, st.body) : null,
      // The day's note, in your own words
      st.quote ? h('blockquote', { class: 'lens-quote' }, `“${st.quote}”`) : null,
      st.action ? h('a', { class: 'lens-action', href: st.action.href, onclick: () => close({ instant: true }) }, st.action.label, h('span', { 'aria-hidden': 'true' }, '›')) : null);
    card.style.setProperty('--from', `${dir * 26}px`);
    const old = head.querySelector('.lens-card:not(.out)');
    if (old) { old.style.setProperty('--to', `${-dir * 26}px`); old.classList.add('out'); setTimeout(() => old.remove(), 420); }
    head.append(card);
  }
  function show(dir = 0, ms = 1000, ease = easeInOut, vel = null) {
    const st = stop();
    const f = frameOf(st);
    const far = Math.abs(f.center - v.center) * Math.min(v.dayW, f.dayW);
    const dur = clamp(ms + far * 0.25, ms, ms + 600);
    let took = dur;
    if (vel != null) { took = glide(f.center, vel); tween('dayW', f.dayW, took, easeOut); } else { tween('center', f.center, dur, ease); tween('dayW', f.dayW, dur, ease); }
    leadTo(took * 0.7);
    tag.textContent = st.callout?.text ?? (st.forecast ? (st.forecast.lo === st.forecast.hi ? `About ${st.forecast.lo}/10` : `${st.forecast.lo} to ${st.forecast.hi}/10`) : '');
    tagSize = null;
    setHead(st, dir);
    for (const [k, b] of pills) { b.classList.toggle('on', k === lens); b.setAttribute('aria-selected', String(k === lens)); }
    root.style.setProperty('--tone', TONE[st.tone]);
    const list = stops[lens];
    count.textContent = overview ? 'All' : `${index[lens] + 1} of ${list.length}`;
    if (dots.childElementCount !== list.length) dots.replaceChildren(...list.map(() => h('i')));
    [...dots.children].forEach((d, j) => d.classList.toggle('on', !overview && j === index[lens]));
    pagerEnds();
    pager.classList.toggle('single', list.length < 2 && !overview);
    stepper.classList.toggle('single', list.length < 2 && !overview);
    root.classList.toggle('overview', overview);
    // The pulse on the moment starts again each time
    pulse.classList.remove('go'); requestAnimationFrame(() => pulse.classList.add('go'));
  }
  function step(d, ms = 1000, ease = easeInOut, vel = null) {
    if (overview) return diveAt(v.center, d);
    if (free) {
      const j = findingAhead(d);
      free = null;
      if (j < 0) { show(0, 650, easeOut, vel); return false; }
      index[lens] = j;
      vibrate(8);
      show(d, ms, ease, vel);
      return true;
    }
    const list = stops[lens], j = clamp(index[lens] + d, 0, list.length - 1);
    if (j === index[lens]) { show(0, 650, easeOut, vel); return false; }
    index[lens] = j;
    vibrate(8);
    show(d, ms, ease, vel);
    return true;
  }
  /** Whether there's a finding back or on from here: from a stop, its neighbours; from a free day, either side of it. */
  function findingTo(d) {
    if (overview) return true;
    if (!free) return d < 0 ? index[lens] > 0 : index[lens] < stops[lens].length - 1;
    const c = free.i;
    return stops[lens].some(x => (d > 0 ? frameOf(x).center > c + 0.5 : frameOf(x).center < c - 0.5));
  }
  function pagerEnds() { prev.disabled = !findingTo(-1); next.disabled = !findingTo(1); }
  /** Out to the overview, or (from it) into the moment nearest a day, or the next one along in direction d. */
  function setOverview(on) {
    if (overview === on) return;
    overview = on;
    vibrate(10);
    show(0, 900, easeOut);
  }
  function diveAt(day, d = 0) {
    const list = stops.moments;
    let j = list.reduce((b, m, k) => (Math.abs(m.i - day) < Math.abs(list[b].i - day) ? k : b), 0);
    if (d > 0 && list[j].i < day - 0.5) j = Math.min(list.length - 1, j + 1);
    if (d < 0 && list[j].i > day + 0.5) j = Math.max(0, j - 1);
    overview = false;
    free = null;
    lens = 'moments';
    index.moments = j;
    vibrate(10);
    show(d, 1000, easeOut);
    return true;
  }
  /**
   * A day that isn't one of the findings. It only gets words when it earns them: a flare logged, pain well
   * off your usual, or a harder or easier day with something that stood out. Any other day just shows its score.
   */
  /** " Your lowest in 9 days." when a day's pain is the lowest (or highest) for a week or more before it. */
  function standing(k) {
    const p = story.days[k].pain, span = dir => {
      let j = k - 1;
      while (j >= 0 && (story.days[j].pain == null || (dir < 0 ? story.days[j].pain > p : story.days[j].pain < p))) j--;
      return k - j;
    };
    const lo = span(-1), hi = span(1), [len, word] = lo >= hi ? [lo, 'lowest'] : [hi, 'highest'];
    if (len < 7) return '';
    // From the very start of what you've logged, it's the lowest or highest yet
    const all = len > k;
    return all ? ` Your ${word} yet.` : ` Your ${word} in ${len >= 14 && len % 7 === 0 ? `${len / 7} weeks` : `${len} days`}.`;
  }
  /** The first line of a day's note, in your own words. */
  function noteOn(date) {
    const t = (R.snapshot().dailyEntries.find(e => e.date === date)?.notes ?? '').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    const first = t.match(/^.{12,}?[.!?](?=\s|$)/)?.[0] ?? t;
    return first.length > 90 ? `${first.slice(0, 88).replace(/\s+\S*$/, '')}…` : first;
  }
  function freeAt(k) {
    const day = story.days[k], p = day?.pain;
    const off = p == null ? 0 : p - usualPain, dir = Math.sign(off);
    const extra = p == null || !dir ? { text: '', items: [] } : standout(drawn, k, dir);
    const flared = R.flares.onDate(day.date).length > 0;
    const worth = p != null && (flared || Math.abs(off) >= 2 || (dir !== 0 && extra.items.length > 0));
    free = {
      id: `day.${k}`, kind: 'day', frame: 'free', i: k, tone: dir > 0 ? 'bad' : dir < 0 ? 'good' : 'now',
      title: flared ? `You logged a flare-up, ${p}/10` : `${dir > 0 ? 'A harder' : 'An easier'} day than usual, ${p}/10`,
      body: extra.text,
      relevant: extra.items.map(x => x.id), lineId: extra.items[0]?.id,
      callout: p == null ? null : extra.items[0] ? { from: { line: extra.items[0].id, i: extra.items[0].day }, to: { i: k }, text: `${p}/10` } : { to: { i: k }, text: `${p}/10` },
    };
    leadTo(500);
    tag.textContent = free.callout?.text ?? '';
    tagSize = null;
    // Any other checked-in day still says how it went: its date, pain against your usual, how it stands
    // against the days before it when that's been a while, and its note in your own words
    const run = p == null ? '' : standing(k);
    if (p != null && !worth) {
      const u = Math.round(usualPain);
      Object.assign(free, {
        tone: 'now', title: dayLabel(day.date),
        body: `Pain ${p}/10, ${Math.abs(off) < 1 ? 'about your usual' : `a bit ${off > 0 ? 'above' : 'below'} your usual ${u}`}.${run}`,
        quote: noteOn(day.date),
      });
    } else if (worth && run) free.body = `${free.body ? `${free.body} ` : ''}${run.trim()}`;
    // A day with no check-in says so, with a way to fill it in, rather than leaving the top of the view empty
    const empty = p == null && !!day;
    if (empty) {
      const today = day.date === localDate();
      Object.assign(free, { tone: 'now', title: dayLabel(day.date), body: today ? 'No check-in yet.' : 'No check-in this day.', action: { href: `#/checkin?date=${day.date}`, label: 'Check in' } });
    }
    // A day with nothing to say gets no dot or score either: just the cursor
    if (!worth) free.callout = null;
    tag.textContent = free.callout?.text ?? '';
    if (p != null || empty) setHead(free, 0);
    else { const old = head.querySelector('.lens-card:not(.out)'); if (old) { old.style.setProperty('--to', '0px'); old.classList.add('out'); setTimeout(() => old.remove(), 420); } }
    [...dots.children].forEach(x => x.classList.remove('on'));
    count.textContent = '';
    pagerEnds();
  }
  function setLens(k) {
    free = null;
    if (overview && k === lens) { setOverview(false); return; }
    overview = false;
    if (k === lens || !stops[k].length) return;
    const dir = LENSES.findIndex(([x]) => x === k) > LENSES.findIndex(([x]) => x === lens) ? 1 : -1;
    lens = k;
    vibrate(8);
    show(dir);
  }
  /** A tap in the key: a line that's on goes off, one that's off comes on, whatever brought it there. */
  function toggleLine(id) {
    const on = (targets.get(id) ?? v.lead.get(id) ?? 0) >= 0.5;
    if (on) {
      keyOn.delete(id); keyOff.add(id);
      if (pinned.has(id)) { pinned.delete(id); R.setSettings({ lensPinned: [...pinned] }, { quiet: true }); }
    } else { keyOff.delete(id); keyOn.add(id); }
    legendKey = '';
    leadTo(350);
    vibrate(6);
  }

  // ----- Touch -----
  // One finger across the days: they follow it. Let go with a quick flick and it goes on to the next
  // finding that way, just as the chevrons do; drag slowly and it rests on whichever day you let go on
  // (a finding only if you stop on its day). In the overview the days just glide to a stop. Two fingers
  // side by side move through the days the same slow way; pinched together or apart they make the days
  // narrower or wider around the point between them: pinch in far enough and it settles on the
  // overview, spread out of that and it dives into the nearest moment.
  // Pulling down dismisses it. A tap on a ring goes to that moment; a double tap goes out or back in.
  const fingers = new Map();
  let drag = null, pinch = null, held = false, lastTap = null;
  const stageX = () => stage.getBoundingClientRect().left;
  const dayUnder = x => viewCenter() + (x - stageX() - W / 2) / v.dayW;
  const minDayW = () => Math.min(frameOf(overviewStop).dayW, frameOf(stops.moments[0] ?? overviewStop).dayW);
  const grab = e => {
    if (e.button > 0 || e.target.closest('a, button')) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2) {
      // A second finger turns whatever the first was doing into a pinch
      const [p, q] = [...fingers.values()];
      tweens.delete('center'); tweens.delete('dayW'); tween('drag', 0, 300, easeOut);
      if (drag?.pull) springBack();
      drag = null;
      pinch = { d0: Math.max(30, Math.hypot(p.x - q.x, p.y - q.y)), w0: v.dayW, day: dayUnder((p.x + q.x) / 2), samples: [{ t: performance.now(), x: (p.x + q.x) / 2 }] };
      held = true;
      return;
    }
    if (fingers.size > 2 || held) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, scrub: e.currentTarget === stage, axis: null, vx: 0, vy: 0, lx: e.clientX, ly: e.clientY, lt: performance.now(), t0: performance.now() };
  };
  const move = e => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch) {
      if (fingers.size < 2) return;
      const [p, q] = [...fingers.values()], mid = (p.x + q.x) / 2;
      const d = Math.max(30, Math.hypot(p.x - q.x, p.y - q.y));
      // Past the widest and narrowest, it gives a little and springs back on letting go
      const want = pinch.w0 * (d / pinch.d0), lo = minDayW() * 0.85, hi = 96;
      v.dayW = want < lo ? lo * (want / lo) ** 0.3 : want > hi ? hi * (want / hi) ** 0.3 : want;
      v.center = clamp(pinch.day - (mid - stageX() - W / 2) / v.dayW, 0, n - 1);
      pinch.samples.push({ t: performance.now(), x: mid });
      if (pinch.samples.length > 12) pinch.samples.shift();
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y, now = performance.now();
    if (!drag.axis) {
      if (Math.hypot(dx, dy) < 7) return;
      // Down from the headline at the top of the page pulls the view away; other up and down is scrolling
      drag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : dy > 0 && scroller.scrollTop <= 0 && !drag.scrub ? 'pull' : 'none';
      // Sideways, the days start from where the finger first touched, so none of the drag is lost
      if (drag.axis !== 'x') drag.x = e.clientX;
      drag.y = e.clientY; drag.center = v.center; drag.axT = now;
      if (drag.axis === 'x') { for (const k of ['center', 'dayW']) { tweens.delete(k); springs.delete(k); } }
      drag.samples = [{ t: now, x: e.clientX }];
      if (drag.axis === 'pull') drag.pull = true;
      return;
    }
    const k = Math.max(1, now - drag.lt);
    drag.vx = 0.75 * ((e.clientX - drag.lx) / k) + 0.25 * drag.vx;
    drag.samples?.push({ t: now, x: e.clientX });
    if (drag.samples?.length > 12) drag.samples.shift();
    drag.vy = 0.75 * ((e.clientY - drag.ly) / k) + 0.25 * drag.vy;
    drag.lx = e.clientX; drag.ly = e.clientY; drag.lt = now;
    if (drag.axis === 'pull') {
      const y = Math.max(0, e.clientY - drag.y), give = y < 0 ? 0 : y * 0.62;
      root.style.transform = `translateY(${give.toFixed(1)}px) scale(${(1 - Math.min(give, 500) / 2600).toFixed(4)})`;
      root.style.setProperty('--pull', Math.min(1, give / 260).toFixed(3));
      // Home shows through as it's pulled away
      for (const a of homeAnims) { a.pause(); a.currentTime = (a.effect.getTiming().delay ?? 0) + 420 * (1 - Math.min(1, give / 220)); }
      return;
    }
    if (drag.axis === 'x') tweens.delete('drag');
  };
  // The days follow the finger in the frame loop rather than at each touch: touches can arrive unevenly
  // against the screen's frames, so the days go where the finger was a moment ago (the longest recent
  // gap between touches), read smoothly between the touches either side of it, and every frame moves
  // them an even step
  function followFinger() {
    const s = drag.samples;
    let gap = 8;
    for (let j = Math.max(1, s.length - 4); j < s.length; j++) gap = Math.max(gap, s[j].t - s[j - 1].t);
    const t = performance.now() - Math.min(gap, 34);
    let x = s[0].x;
    for (let j = s.length - 1; j > 0; j--) {
      const a = s[j - 1], b = s[j];
      if (a.t > t) continue;
      x = t >= b.t ? b.x : a.x + ((b.x - a.x) * (t - a.t)) / Math.max(1, b.t - a.t);
      break;
    }
    const d = x - drag.x;
    // The days stop at the first and the last: nothing to drag into past either end
    v.center = clamp(drag.center - d / v.dayW, 0, n - 1);
    v.drag = clamp(d / W, -1, 1);
  }
  function springBack() {
    for (const a of homeAnims) a.play();
    root.animate([{ transform: root.style.transform }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1.15)' });
    root.style.transform = '';
    root.style.setProperty('--pull', 0);
  }
  const release = e => {
    if (!fingers.has(e.pointerId)) return;
    fingers.delete(e.pointerId);
    if (pinch) {
      if (fingers.size < 2) {
        const p = pinch;
        pinch = null;
        const stopW = frameOf(overview ? stops[lens][index[lens]] : stop()).dayW, allW = frameOf(overviewStop).dayW;
        if (!overview && v.dayW < stopW * 0.72) setOverview(true);
        else if (overview && v.dayW > allW * 1.45) diveAt(p.day);
        // Hardly pinched at all, just moved sideways: through the days, resting on the one it stops at,
        // the days back to the width they were
        else if (v.dayW / p.w0 > 0.8 && v.dayW / p.w0 < 1.25) {
          tween('dayW', p.w0, 450, easeOut);
          settle(-speedOf(p.samples) / v.dayW, true);
        } else show(0, 600, easeOut);
      }
      if (!fingers.size) held = false;
      return;
    }
    if (!fingers.size) held = false;
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    lastSig = ''; // drawn again at rest, for the sky and the day that waited on the finger
    tween('drag', 0, 650, easeOut);
    if (!d.axis) return tapAt(e, performance.now() - d.t0);
    if (d.axis === 'pull') {
      const y = e.clientY - d.y;
      if (y > 120 || (y > 40 && d.vy > 0.55)) {
        root.animate([{ transform: root.style.transform }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.3,0,.2,1)' });
        root.style.transform = '';
        root.style.setProperty('--pull', 0);
        close();
      } else springBack();
      return;
    }
    if (d.axis !== 'x') return;
    // Where the finger last was (a cancelled touch can report nowhere), and its speed over its last tenth
    // of a second: none if it had stopped before lifting
    const s = d.samples ?? [], now = performance.now(), dx = (s.at(-1)?.x ?? d.x) - d.x;
    const vx = speedOf(s);
    // A flick (fast at the end, or short and over quickly) does what the chevrons do; anything slower
    // scrolls freely and rests on the day it stops at
    const quick = !overview && Math.abs(dx) > 14 && (Math.abs(vx) > FLICK || (now - (d.axT ?? d.t0) < 260 && Math.abs(dx) > 26));
    if (quick) { swipeStep(dx < 0 ? 1 : -1, -vx / v.dayW); return; }
    // The days trail the finger by a frame or two: catch them up to where it lifted, so it rests on the
    // day that was under it
    if (s.length) v.center = clamp(d.center - dx / v.dayW, 0, n - 1);
    settle(-vx / v.dayW, true);
  };
  const FLICK = 0.3; // px per ms
  // How fast the finger was going over its last tenth of a second: none if it had stopped before lifting
  function speedOf(s = []) {
    const now = performance.now(), recent = now - (s.at(-1)?.t ?? 0) < 60 ? s.filter(p => now - p.t < 100) : [];
    return recent.length >= 2 ? (recent.at(-1).x - recent[0].x) / Math.max(16, recent.at(-1).t - recent[0].t) : 0;
  }
  /**
   * A flick: on to the next finding that way, as the chevrons go. If the drag already carried the days
   * past it, the one after, so it never turns back. With none left that way it goes back to the finding
   * it was on, or from a day between findings to the nearest one.
   */
  function swipeStep(d, vel) {
    let j;
    if (free) j = findingAhead(d);
    else {
      const x = stops[lens][index[lens] + d];
      // Findings in date order (moments): if the drag already carried the days past the next one, the one
      // after. Patterns go by strength, so there it's simply the next in the list, as the chevrons go.
      const dated = stops[lens].every((y, k, a) => !k || frameOf(y).center >= frameOf(a[k - 1]).center);
      j = !x ? -1 : dated && (frameOf(x).center - v.center) * d < -0.5 ? findingAhead(d) : index[lens] + d;
    }
    // Nothing more that way: from a day between findings, the nearest one, so a flick always lands on one
    if (j < 0 && free) j = stops[lens].reduce((b, x, k) => (b < 0 || Math.abs(frameOf(x).center - v.center) < Math.abs(frameOf(stops[lens][b]).center - v.center) ? k : b), -1);
    if (j < 0) { show(0, 650, easeOut, vel); return; }
    free = null;
    index[lens] = j;
    vibrate(8);
    show(d, 900, easeOut, vel);
  }
  /** The first finding past where the days are now, in direction d (1 on in time, -1 back), or -1. */
  function findingAhead(d) {
    // The nearest in time that way (patterns aren't in date order, so not just the next in the list)
    const c = v.center;
    let best = -1, far = Infinity;
    stops[lens].forEach((x, j) => { const gap = (frameOf(x).center - c) * d; if (gap > 0.5 && gap < far) { far = gap; best = j; } });
    return best;
  }
  // Glide on at the finger's speed and slow to a stop. Coming to rest near a finding's dot, it lands on
  // the dot instead, carried there from the same speed; anywhere else it rests on the nearest day, and
  // the words above tell that day.
  const TAU = 1000 / SLOPE * 1.625; // how far a glide carries for its speed: matches glide()'s decay
  function settle(vel, scrub = false) {
    if (overview) {
      glide(clamp(Math.round(v.center + vel * TAU), overviewStop.span[0], n - 1), vel);
      return;
    }
    // Moving through the days by hand coasts only a little past the finger, so it stops about where you let go
    const rest = clamp(v.center + vel * TAU * (scrub ? 0.5 : 1), 0, n - 1);
    // By hand, it rests on the day it stops nearest, and that's a finding only if it's the finding's own day
    if (scrub) {
      const k = Math.round(rest), j = stops[lens].findIndex(x => Math.round(frameOf(x).center) === k);
      if (j >= 0) {
        if (j !== index[lens] || free) vibrate(8);
        const dir = free ? 0 : Math.sign(j - index[lens]);
        free = null;
        index[lens] = j;
        show(dir, 900, easeOut, vel);
      } else { glide(k, vel); freeAt(k); }
      return;
    }
    const reach = Math.max(0.6, 64 / v.dayW);
    let near = -1, best = Infinity;
    // Still moving when it was let go: only findings that way count, so it never jolts back the other way
    const way = Math.abs(vel * v.dayW) > 0.08 ? Math.sign(vel) : 0;
    stops[lens].forEach((x, j) => {
      const at = frameOf(x).center, dist = Math.abs(at - rest);
      if (way && (at - v.center) * way < -0.05) return;
      if (dist < best) { best = dist; near = j; }
    });
    if (near >= 0 && best <= reach) {
      const dir = Math.sign(near - index[lens]) || 0;
      if (near !== index[lens] || free) vibrate(8);
      free = null;
      index[lens] = near;
      show(dir, 900, easeOut, vel);
    } else {
      const k = Math.round(rest);
      glide(k, vel);
      freeAt(k);
    }
  }
  for (const el of [stage, head, pager]) {
    el.addEventListener('pointerdown', grab);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  }
  // A tap on a ring goes to that moment; two taps in the same place go out to the overview or back in
  function tapAt(e, held) {
    if (held > 400) return;
    const now = performance.now();
    if (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
      lastTap = null;
      if (overview) diveAt(dayUnder(e.clientX)); else setOverview(true);
      return;
    }
    lastTap = { t: now, x: e.clientX, y: e.clientY };
    if (lens !== 'moments' && !overview) return;
    const r = stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null;
    stops.moments.forEach((m, j) => {
      const p = pointOf('pain', m.i);
      if (!p) return;
      const dist = Math.hypot(p.x - x, p.y - y);
      if (dist < 36 && (!best || dist < best.dist)) best = { j, dist };
    });
    if (best && (overview || best.j !== index.moments)) {
      lastTap = null;
      diveAt(stops.moments[best.j].i, Math.sign(best.j - index.moments));
    }
  }
  // A trackpad: two fingers swiped quickly across go on to the next finding, as the chevrons do (the glide
  // the trackpad sends on after the fingers lift is let go by); two fingers moved slowly go through the days
  // and rest on the one they stop at
  let wheelAt = 0, wheelV = 0, wheelTimer = 0, wg = null;
  const WHEEL_FLICK = 0.9; // px per ms
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    // A trackpad pinch arrives as a wheel with ctrl held: out to the overview, or back in
    if (e.ctrlKey) {
      if (Math.abs(e.deltaY) < 4 || performance.now() - wheelAt < 500) return;
      wheelAt = performance.now();
      if (e.deltaY > 0 && !overview) setOverview(true);
      else if (e.deltaY < 0 && overview) diveAt(dayUnder(e.clientX));
      return;
    }
    const unit = e.deltaMode === 1 ? 16 : 1, across = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    const d = (across ? e.deltaX : e.deltaY) * unit;
    const now = performance.now();
    // A pause between events starts a new swipe, and so does speeding up again while the last one's glide fades (a glide only ever slows)
    if (!wg || now - wheelAt > 160 || (wg.done && wg.fell && Math.abs(d) >= 15 && Math.abs(d) > Math.abs(wg.last) + 6)) wg = { t0: now, dx: 0, ax: 0, ay: 0, peak: 0, done: false, fell: false, last: 0 };
    if (wg.done && Math.abs(d) < Math.abs(wg.last)) wg.fell = true; // its glide has begun to fade
    wg.last = d;
    wheelV = now - wheelAt < 80 ? 0.6 * wheelV + 0.4 * (d / Math.max(8, now - wheelAt)) : 0;
    wheelAt = now;
    clearTimeout(wheelTimer);
    if (wg.done) { wheelTimer = setTimeout(() => { wg = null; }, 160); return; }
    wg.dx += d; wg.ax += Math.abs(e.deltaX * unit); wg.ay += Math.abs(e.deltaY * unit);
    // How fast it's going at its fastest, over the last few events: a swipe that starts gently still counts
    wg.peak = Math.max(wg.peak, Math.abs(wheelV));
    const took = now - wg.t0, sideways = wg.ax > wg.ay * 1.2;
    if (!overview && sideways && Math.abs(wg.dx) > 30 && (wg.peak > WHEEL_FLICK || (took < 240 && Math.abs(wg.dx) / Math.max(16, took) > WHEEL_FLICK))) {
      wg.done = true;
      swipeStep(wg.dx > 0 ? 1 : -1, wheelV / v.dayW);
      wheelTimer = setTimeout(() => { wg = null; }, 160);
      return;
    }
    for (const k of ['center', 'dayW']) { tweens.delete(k); springs.delete(k); }
    v.center = clamp(v.center + d / v.dayW, 0, n - 1);
    // A trackpad keeps sending its own glide after the fingers lift, so settle only once it's quiet
    wheelTimer = setTimeout(() => { wg = null; settle(0, true); }, 140);
  }, { passive: false });
  const onKey = e => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') { step(1); }
    else if (e.key === 'ArrowLeft') { step(-1); }
  };
  addEventListener('keydown', onKey);
  const onResize = () => { sizeLayers(); Object.assign(v, frameOf(stop())); tagSize = null; lastSig = ''; };
  addEventListener('resize', onResize);

  // While it grows out of (or back into) the Home card, the chart is held inside the card's edges, with
  // the same soft fade at the sides as the chart on Home, and the edges open out as it grows: nothing
  // spills past the card for a frame. Full size, nothing is clipped.
  let clipped = false;
  function clipToCard() {
    if (!homeBox || v.morph >= 0.999) {
      if (clipped) { stage.style.clipPath = stage.style.webkitMaskImage = stage.style.maskImage = ''; clipped = false; }
      return;
    }
    clipped = true;
    const m = v.morph, fade = 26 * (1 - m) + 1, top = Math.max(0, B.top - 56 * (1 + m)), bottom = Math.max(0, H - B.bottom - 20 * (1 + m * 4));
    stage.style.clipPath = `inset(${top.toFixed(1)}px 0 ${bottom.toFixed(1)}px 0 round ${(18 * (1 - m)).toFixed(1)}px)`;
    const l = B.x, r = B.x + B.w; // B is already part way from the card to the full width
    const mask = `linear-gradient(90deg, transparent ${l.toFixed(1)}px, #000 ${(l + fade).toFixed(1)}px, #000 ${(r - fade).toFixed(1)}px, transparent ${r.toFixed(1)}px)`;
    stage.style.webkitMaskImage = stage.style.maskImage = mask;
  }

  // ----- Frame loop -----
  let raf = 0, lastCenter = v.center, motion = 0, lastSig = '', lastNow = 0, lean = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    // Springs: stepped in small slices so a slow frame can't overshoot
    const dt = Math.min(48, now - (lastNow || now));
    lastNow = now;
    if (drag?.axis === 'x') followFinger();
    for (const [key, sp] of springs) {
      const w = key === 'center' ? 0.0095 : 0.011;
      for (let left = dt; left > 0; left -= 4) {
        const h = Math.min(4, left), a = -w * w * (v[key] - sp.to) - 2 * w * sp.vel;
        sp.vel += a * h; v[key] += sp.vel * h;
      }
      if (Math.abs(v[key] - sp.to) < (key === 'center' ? 0.0008 : 0.01) && Math.abs(sp.vel) < 2e-5) { v[key] = sp.to; springs.delete(key); }
    }
    for (const [key, t] of tweens) {
      if (now < t.t0) continue;
      const k = clamp((now - t.t0) / t.ms, 0, 1), e = t.ease(k);
      if (t.custom) t.custom(e); else v[key] = t.from + (t.to - t.from) * e;
      if (k >= 1) { tweens.delete(key); t.res(); }
    }
    // Depth: the layers part while the days are moving and close up again at rest, so a settled moment
    // lines up exactly; the frame leans with the drag
    // Judged by how the days themselves move: at either end only the cursor does, and nothing leans
    const vc = viewCenter(), signed = (vc - lastCenter) * v.dayW, speed = Math.abs(signed);
    lastCenter = vc;
    // The frame leans into the direction the days are travelling, harder the faster they go, and comes
    // back level at rest: forward in time tips one way, back in time the other
    lean += (clamp(-signed / 18, -1, 1) - lean) * (Math.abs(signed) > 0.3 ? 0.18 : 0.08);
    if (Math.abs(lean) < 0.001) lean = 0;
    motion += (clamp(speed / 14, 0, 1) - motion) * (speed / 14 > motion ? 0.25 : 0.06);
    if (motion < 0.002) motion = 0;
    // Nothing moved since the last frame: nothing to redraw
    let lead = 0;
    for (const o of v.lead.values()) lead = lead * 7 + o;
    const sig = [v.center, v.dayW, v.morph, v.ui, v.drag, v.tilt, v.peel, motion, lead, lean].map(x => x.toFixed(4)).join() + `${lens}${overview}${index[lens]}${W}${H}${tagSize}`;
    if (sig === lastSig) return;
    lastSig = sig;
    tilt.style.setProperty('--spread', (v.peel * (0.12 + 0.88 * motion)).toFixed(3));
    tilt.style.transform = `rotateX(${(v.tilt * 8).toFixed(2)}deg) rotateY(${(v.tilt * (lean * 9 + v.drag * 6)).toFixed(2)}deg)`;
    root.style.setProperty('--ui', v.ui.toFixed(3));
    root.style.setProperty('--m', v.morph.toFixed(3));
    draw();
    clipToCard();
  }

  // ----- In and out -----
  const app = document.getElementById('app'), tabs = document.getElementById('tabs');
  const src = from?.tagName === 'svg' ? from : null;
  sizeLayers();
  // Where it starts: Home's chart exactly, the same days in the same box. It's drawn over it and grows from
  // there while Home fades underneath, so there's no hand-over to see
  let start = null;
  if (src && home) {
    const R0 = src.getBoundingClientRect(), F = stage.getBoundingClientRect();
    const vb = src.viewBox.baseVal, k = W / vb.width;
    const hs = daysBetween(story.first, home.start);
    const dayW0 = ((vb.width - 8) / Math.max(1, home.length - 1)) * k;
    homeBox = {
      x: R0.left - F.left, w: R0.width,
      top: R0.top + (46 / vb.height) * R0.height - F.top, bottom: R0.top + (176 / vb.height) * R0.height - F.top,
    };
    start = { center: hs + (W / 2 - 4 * k) / dayW0, dayW: dayW0 };
  }
  Object.assign(v, start ? { center: start.center, dayW: start.dayW, morph: 0 } : frameOf(stop()));
  for (const l of drawn) v.lead.set(l.id, 0);
  raf = requestAnimationFrame(frame);
  const EASE = 'cubic-bezier(.4,0,.2,1)';
  const fadeHome = (out, ms, delay = 0) => [app, tabs].filter(Boolean).map(el => el.animate(
    out ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }],
    { duration: REDUCED ? 200 : ms, delay: REDUCED ? 0 : delay, easing: EASE, fill: 'both' }));
  const homeAnims = fadeHome(true, 420, 60);
  requestAnimationFrame(() => root.classList.add('in'));
  if (!start) stage.animate([{ opacity: 0, transform: 'scale(.95)' }, { opacity: 1, transform: 'none' }], { duration: 650, easing: 'cubic-bezier(.2,.8,.2,1)' });
  // One continuous move: the chart grows to fill the screen while it zooms into the moment, the frame
  // tilts back and the layers part, and the words arrive last
  tween('morph', 1, 950, easeInOut);
  show(0, 1350);
  tween('tilt', 1, 1300, easeInOut, 250);
  tween('peel', 1, 1300, easeInOut, 250);
  tween('ui', 1, 700, easeOut, 520);

  async function close({ instant = false } = {}) {
    if (closing) return;
    closing = true;
    removeEventListener('keydown', onKey);
    removeEventListener('resize', onResize);
    const done = () => {
      cancelAnimationFrame(raf);
      root.remove();
      for (const el of [app, tabs]) el?.getAnimations().forEach(a => a.cancel());
      document.body.classList.remove('lens-open');
      open = null;
    };
    if (instant) return done();
    root.classList.add('leaving');
    for (const el of [app, tabs]) el?.getAnimations().forEach(a => a.cancel());
    // Back the way it came, all at once: the words go, the layers fold flat, the days widen back to Home's
    // and the chart shrinks into its place on the card as Home fades back in around it
    const still = start && src.isConnected && src.getBoundingClientRect().width > 0;
    const ms = REDUCED ? 200 : 760;
    tween('ui', 0, 240, easeOut);
    const fade = new Map(v.lead);
    tweens.set('lead', { custom: t => { for (const [k, o] of fade) v.lead.set(k, o * (1 - t)); }, t0: performance.now(), ms: 380, ease: easeOut, res: () => {} });
    tween('tilt', 0, ms * 0.8); tween('peel', 0, ms * 0.8);
    if (still) {
      const R0 = src.getBoundingClientRect(), F = stage.getBoundingClientRect(), vb = src.viewBox.baseVal;
      homeBox = { x: R0.left - F.left, w: R0.width, top: R0.top + (46 / vb.height) * R0.height - F.top, bottom: R0.top + (176 / vb.height) * R0.height - F.top };
      tween('center', start.center, ms); tween('dayW', start.dayW, ms); tween('morph', 0, ms);
      fadeHome(false, 520, ms * 0.35);
      await wait(ms + 40);
    } else {
      fadeHome(false, 420, 60);
      await stage.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.95)' }], { duration: REDUCED ? 200 : 420, easing: EASE, fill: 'forwards' }).finished.catch(() => {});
    }
    done();
  }
  open = { close };
}

/** Closes the full-screen chart if it's open (on a route change, say). */
export const closeLens = () => open?.close({ instant: true });
