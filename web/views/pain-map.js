// Every spot marked on the body over a range (the same ranges as Trends), on the 3D figure: brighter and
// bigger where it's hurt more often and more. A strip under the body, a day each (a week each over longer
// ranges), scrubs through it or plays it, so you can watch the pain move. Opened from the small body in Patterns.
import { h, sheet, vibrate, chartRanges, rangePicker } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { localDate, parseDate, addDays, daysBetween } from '../lib/dates.js';
import { regionById } from '../lib/regions.js';
import { Body3D, RegionList, webglAvailable } from './body3d.js';
import { painColour } from './calendar.js';

const STEP_MS = 700; // each day (or week) while playing
const PLAY_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" fill="currentColor"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>';

/** Every spot marked in a check-in, with its day. */
function markedSpots() {
  const data = R.snapshot();
  const dateOf = new Map(data.dailyEntries.map(e => [e.id, e.date]));
  return data.painMarkers.map(m => ({ m, date: dateOf.get(m.dailyEntryId) })).filter(x => x.date && regionById[x.m.regionId]);
}

/**
 * The spots marked from `from` to `to`, grouped by place: one marker each, with how much. `step` (one day
 * or week of the strip) sizes them by how much it hurt; otherwise by how often, over the whole range.
 */
function spotsBetween(marked, from, to, step = false) {
  const groups = new Map();
  for (const { m, date } of marked) {
    if (date < from || date > to) continue;
    // Taps close together on the same place count as one spot
    const p = m.modelPoint, key = p ? `${m.regionId}|${Math.round(p.x / 0.06)}|${Math.round(p.y / 0.06)}|${Math.round(p.z / 0.06)}` : m.regionId;
    const g = groups.get(key) ?? { regionId: m.regionId, side: m.side, modelPoint: p ?? null, n: 0, sum: 0 };
    g.n++; g.sum += m.intensity ?? 5;
    groups.set(key, g);
  }
  const list = [...groups.values()];
  const most = Math.max(1, ...list.map(g => g.n));
  return list.map(g => ({
    regionId: g.regionId, side: g.side, modelPoint: g.modelPoint, intensity: g.sum / g.n,
    scale: step ? 0.8 + 0.06 * (g.sum / g.n) : 0.7 + 0.9 * (g.n / most), count: g.n,
    label: step ? `${regionById[g.regionId].displayName} · ${(g.sum / g.n).toFixed(0)}/10${g.n > 1 ? `, ${g.n} times` : ''}`
      : `${regionById[g.regionId].displayName} · ${g.n} ${g.n === 1 ? 'time' : 'times'}, ${(g.sum / g.n).toFixed(0)}/10 on average`,
  }));
}

/** The places marked most, as rows: name, how many times, average pain. */
function topPlaces(spots) {
  const by = new Map();
  for (const s of spots) {
    const name = regionById[s.regionId].displayName;
    const x = by.get(name) ?? { name, n: 0, sum: 0 };
    x.n += s.count; x.sum += s.intensity * s.count;
    by.set(name, x);
  }
  return [...by.values()].sort((a, b) => b.n - a.n).slice(0, 5);
}

const PAST = { 7: 'Past week', 14: 'Past 2 weeks', 30: 'Past month', 90: 'Past 3 months', 180: 'Past 6 months', 365: 'Past year' };
const fmt = (d, o) => parseDate(d).toLocaleDateString(undefined, o);

/** The strip's steps for a range: a day each up to a month, a week each (ending today) past that. */
function stepsFor(range, first, today) {
  const start = [addDays(today, 1 - range), first].sort()[1];
  if (range <= 31) return Array.from({ length: daysBetween(start, today) + 1 }, (_, i) => { const d = addDays(start, i); return { from: d, to: d }; });
  const out = [];
  for (let to = today; to >= start; to = addDays(to, -7)) out.unshift({ from: [addDays(to, -6), start].sort()[1], to });
  return out;
}

export function openPainMap() {
  sheet(() => {
    const today = localDate();
    const entries = R.checkins.all();
    const first = entries[0]?.date ?? today;
    const marked = markedSpots();
    const painOn = new Map(entries.filter(e => e.painScore != null).map(e => [e.date, e.painScore]));
    const ranges = chartRanges(daysBetween(first, today) + 1);
    // A month to start with, where there's that much
    let range = ranges.some(([v]) => v === 30) ? 30 : ranges.at(-1)?.[0] ?? 7;
    let steps = [], at = -1, timer = 0;

    const markers = [];
    const body = webglAvailable() ? Body3D({ markers, readOnly: true }) : RegionList({ markers });
    const stage = h('div', { class: 'pain-map-stage' }, body);
    const list = h('div', { class: 'pain-map-list' });
    const when = h('p', { class: 'pm-when', 'aria-live': 'polite' });
    const play = h('button', { type: 'button', class: 'well action pm-play', 'aria-label': 'Play', onclick: () => (timer ? stop() : start()) });
    play.innerHTML = PLAY_ICON;
    const thumb = h('span', { class: 'pm-thumb', 'aria-hidden': 'true' });
    const ticks = h('div', { class: 'pm-ticks' });
    const strip = h('div', { class: 'pm-strip', role: 'slider', tabindex: 0, 'aria-label': 'Day' }, ticks, thumb);

    const painIn = st => {
      const xs = [];
      for (let d = st.from; d <= st.to; d = addDays(d, 1)) if (painOn.has(d)) xs.push(painOn.get(d));
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    };
    const weekly = () => range > 31;
    const stepName = st => (weekly()
      ? `${fmt(st.from, { day: 'numeric', month: st.from.slice(5, 7) === st.to.slice(5, 7) ? undefined : 'short' })}–${fmt(st.to, { day: 'numeric', month: 'short' })}`
      : fmt(st.from, { weekday: 'short', day: 'numeric', month: 'short' }));

    /** One tick per step, tinted by its pain as the calendar's days are. */
    function build() {
      steps = stepsFor(range, first, today).map(st => ({ ...st, pain: painIn(st) }));
      at = -1;
      strip.setAttribute('aria-label', weekly() ? 'Week' : 'Day');
      strip.setAttribute('aria-valuemin', '1');
      strip.setAttribute('aria-valuemax', String(steps.length));
      strip.style.setProperty('--gap', steps.length > 40 ? '1px' : '2px');
      ticks.replaceChildren(...steps.map(st => {
        const c = st.pain != null ? painColour(Math.round(st.pain)) : null;
        return h('span', { class: `pm-tick${c ? ' logged' : ''}`, style: c ? `--dot:${c.light};--dot2:${c.deep}` : null });
      }));
      play.disabled = !steps.some(st => st.pain != null);
    }

    function show() {
      const st = steps[at];
      const spots = st ? spotsBetween(marked, st.from, st.to, true) : spotsBetween(marked, steps[0]?.from ?? today, today);
      body.showMarkers(spots);
      strip.classList.toggle('picking', !!st);
      if (st) strip.setAttribute('aria-valuenow', String(at + 1));
      else strip.removeAttribute('aria-valuenow');
      strip.setAttribute('aria-valuetext', st ? stepName(st) : PAST[range]);
      if (st) {
        const c = painColour(Math.round(st.pain ?? 0));
        // A step without a check-in: a plain thumb that shows on light and dark alike
        thumb.style.setProperty('--dot', st.pain != null ? c.light : 'var(--ink-3)');
        thumb.style.setProperty('--dot2', st.pain != null ? c.deep : 'var(--ink-3)');
      }
      when.replaceChildren(...(st
        ? [h('strong', {}, stepName(st)), st.pain == null ? ' · No check-in' : weekly() ? ` · Pain ${st.pain.toFixed(1)} on average` : ` · Pain ${st.pain}`]
        : [PAST[range]]));
      if (st && !weekly()) {
        list.replaceChildren(...(spots.length ? [...spots].sort((a, b) => b.intensity - a.intensity).map(s => h('div', { class: 'pain-map-row' },
          h('span', { class: 'grow' }, regionById[s.regionId].displayName), h('strong', {}, `${s.intensity.toFixed(0)}`))) : st.pain != null ? [h('p', { class: 'muted' }, 'No spots marked this day.')] : []));
      } else {
        const top = topPlaces(spots);
        list.replaceChildren(...(top.length ? top.map(x => h('div', { class: 'pain-map-row' },
          h('span', { class: 'grow' }, x.name), h('span', { class: 'muted' }, `${x.n} ${x.n === 1 ? 'time' : 'times'}`), h('strong', {}, `${(x.sum / x.n).toFixed(1)}`))) : [h('p', { class: 'muted' }, st ? 'No spots marked this week.' : 'No spots marked in this time.')]));
      }
    }

    // The thumb: glides to its step, or follows the finger exactly while sliding. The ticks near it lift.
    const centre = i => { const t = ticks.children[i]; return t ? t.offsetLeft + t.offsetWidth / 2 : 0; };
    function place(x, follow = false) {
      strip.classList.toggle('sliding', follow);
      // As wide as a tick and a little more, so a week's wide tick sits inside it as a day's thin one does
      thumb.style.width = `${Math.max(10, (ticks.children[0]?.offsetWidth ?? 0) + 4)}px`;
      thumb.style.transform = `translateX(${x}px) translateX(-50%)`;
      const pitch = steps.length > 1 ? centre(1) - centre(0) : 10;
      [...ticks.children].forEach((t, i) => {
        const lift = Math.max(0, 1 - Math.abs(centre(i) - x) / (pitch * 3.5));
        t.style.setProperty('--lift', (lift * lift).toFixed(3));
      });
    }

    function pick(i, follow = null) {
      if (i !== at) {
        at = i;
        vibrate(3);
        show();
      }
      place(follow ?? centre(i), follow != null);
    }

    // Playing: one step after another from the start (or after the one picked), then it rests on the last
    function start() {
      const run = steps.map((st, i) => (st.pain != null ? i : -1)).filter(i => i >= 0);
      if (!run.length) return;
      let k = Math.max(0, run.findIndex(i => i > at));
      if (at >= run.at(-1)) k = 0;
      const step = () => {
        if (!strip.isConnected || k >= run.length) return stop();
        pick(run[k++]);
        timer = setTimeout(step, STEP_MS);
      };
      play.innerHTML = PAUSE_ICON;
      play.setAttribute('aria-label', 'Pause');
      step();
    }
    function stop() {
      clearTimeout(timer);
      timer = 0;
      play.innerHTML = PLAY_ICON;
      play.setAttribute('aria-label', 'Play');
    }

    function clear() {
      at = -1;
      [...ticks.children].forEach(t => t.style.setProperty('--lift', '0'));
      show();
    }

    // Sliding: press and slide along the strip. A tap on the step already showing goes back to the whole range
    const nearest = x => {
      let best = 0;
      for (let i = 0; i < steps.length; i++) if (Math.abs(centre(i) - x) < Math.abs(centre(best) - x)) best = i;
      return best;
    };
    const xIn = e => {
      const r = ticks.getBoundingClientRect();
      return Math.max(centre(0), Math.min(centre(steps.length - 1), e.clientX - r.left));
    };
    let press = null;
    strip.addEventListener('pointerdown', e => {
      if (!steps.length) return;
      stop();
      strip.setPointerCapture(e.pointerId);
      press = { x: e.clientX, was: at, moved: false };
      const x = xIn(e);
      pick(nearest(x), x);
    });
    strip.addEventListener('pointermove', e => {
      if (!press) return;
      if (Math.abs(e.clientX - press.x) > 6) press.moved = true;
      const x = xIn(e);
      pick(nearest(x), x);
    });
    strip.addEventListener('pointerup', () => {
      if (!press) return;
      if (!press.moved && press.was >= 0 && press.was === at) clear();
      else place(centre(at));
      press = null;
    });
    strip.addEventListener('pointercancel', () => { if (press && at >= 0) place(centre(at)); press = null; });
    strip.addEventListener('keydown', e => {
      const last = steps.length - 1;
      const to = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at < 0 ? last : at - 1, ArrowDown: at < 0 ? last : at - 1, Home: 0, End: last }[e.key];
      if (to == null) { if (e.key === 'Escape' && at >= 0) { e.preventDefault(); clear(); } return; }
      e.preventDefault();
      stop();
      pick(Math.max(0, Math.min(last, to)));
    });

    // Turning the phone moves the ticks, so the thumb follows
    new ResizeObserver(() => { if (at >= 0 && !press) place(centre(at)); }).observe(ticks);

    const picker = h('div', { class: 'pm-range' });
    const drawPicker = () => picker.replaceChildren(rangePicker(ranges, range, v => {
      stop();
      range = v;
      build();
      show();
      drawPicker();
    }) ?? '');
    drawPicker();
    build();
    show();
    return h('div', { class: 'stack pain-map' },
      h('div', { class: 'row between' }, h('h2', {}, 'Where it’s hurt'), picker),
      stage,
      h('div', { class: 'pm-time' }, play, strip),
      when,
      list);
  }, { full: true });
}
