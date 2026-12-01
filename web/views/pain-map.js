// Every spot marked on the body over a range (the same ranges as Trends), on the 3D figure: brighter and
// bigger where it's hurt more often and more. A strip under the body, a bar a day tinted by that day's
// pain, scrubs through it or plays it, so you can watch the pain move. When the days don't all fit, they
// scroll under a marker in the middle. Opened from the small body in Patterns.
import { h, sheet, vibrate, chartRanges, rangePicker, rangeDays, ALL_TIME } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { localDate, parseDate, addDays, daysBetween } from '../lib/dates.js';
import { regionById } from '../lib/regions.js';
import { Body3D, RegionList, webglAvailable } from './body3d.js';

const PLAY_MS = 20000; // the longest a play-through takes, however many days
const MIN_PITCH = 2; // the least room a day gets (a 1px bar and a 1px gap) before the days scroll instead
const PITCH = MIN_PITCH; // a day's room while they scroll
const PLAY_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" fill="currentColor"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>';

// Pain on the diary's own scale, a smooth run of rich colours: the least it's ever hurt is green, through
// gold and amber, to red for the most. The strip's days and the spots on the body share it.
const RAMP = [[56, 180, 139], [217, 189, 74], [238, 139, 58], [229, 72, 77]];
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const hex = c => `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`;
const relativeColour = (lo, hi) => p => {
  const t = Math.max(0, Math.min(1, hi > lo ? (p - lo) / (hi - lo) : 0)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(t)), c = mix(RAMP[i], RAMP[i + 1], t - i);
  return { light: hex(mix(c, [255, 255, 255], 0.22)), deep: hex(c) };
};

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
  // The more spots there are at once, the smaller each, so they all show rather than one blur
  const fit = Math.max(0.35, Math.min(1, Math.sqrt(8 / Math.max(1, list.length))));
  return list.map(g => ({
    regionId: g.regionId, side: g.side, modelPoint: g.modelPoint, intensity: g.sum / g.n,
    scale: (step ? 0.8 + 0.06 * (g.sum / g.n) : 0.7 + 0.9 * (g.n / most)) * fit, count: g.n,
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

const PAST = { 7: 'Past week', 14: 'Past 2 weeks', 30: 'Past month', 90: 'Past 3 months', 180: 'Past 6 months', 365: 'Past year', [ALL_TIME]: 'All time' };
const fmt = (d, o) => parseDate(d).toLocaleDateString(undefined, o);

/** The strip's days for a range, ending today. */
function daysFor(range, first, today) {
  const start = [addDays(today, 1 - rangeDays(range, daysBetween(first, today) + 1)), first].sort()[1];
  return Array.from({ length: daysBetween(start, today) + 1 }, (_, i) => addDays(start, i));
}

export function openPainMap() {
  sheet(() => {
    const today = localDate();
    const entries = R.checkins.all();
    const first = entries[0]?.date ?? today;
    const marked = markedSpots();
    const painOn = new Map(entries.filter(e => e.painScore != null).map(e => [e.date, e.painScore]));
    const ranges = chartRanges(daysBetween(first, today) + 1);
    // A month to start with, or the next longest where there's no month
    let range = ranges.find(([v]) => v >= 30)?.[0] ?? ranges.at(-1)?.[0] ?? 7;
    // One scale for the days and the spots on the body, so the same pain is the same colour in both
    const scores = [...painOn.values(), ...marked.map(x => x.m.intensity ?? 5)];
    const colour = relativeColour(Math.min(...scores), Math.max(...scores));
    let steps = [], at = -1, timer = 0;
    // Whether there are more days than room, so the strip scrolls, and how far apart the days sit
    let scrolls = false, pitch = PITCH;

    const markers = [];
    const body = webglAvailable() ? Body3D({ markers, readOnly: true }) : RegionList({ markers });
    const when = h('p', { class: 'pm-when', 'aria-live': 'polite' });
    // The day shows at the top of the body, well clear of a finger sliding along the strip
    const stage = h('div', { class: 'pain-map-stage' }, body, when);
    const list = h('div', { class: 'pain-map-list' });
    const play = h('button', { type: 'button', class: 'well action pm-play', 'aria-label': 'Play', onclick: () => (timer ? stop() : start()) });
    play.innerHTML = PLAY_ICON;
    const thumb = h('span', { class: 'pm-thumb', 'aria-hidden': 'true' });
    const ticks = h('div', { class: 'pm-ticks' });
    const strip = h('div', { class: 'pm-strip', role: 'slider', tabindex: 0, 'aria-label': 'Day' }, ticks, thumb);

    const dayName = st => fmt(st.date, { weekday: 'short', day: 'numeric', month: 'short', year: st.date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' });

    /** One bar a day, coloured by its pain. */
    function build() {
      steps = daysFor(range, first, today).map(date => ({ date, pain: painOn.get(date) ?? null }));
      at = -1;
      strip.setAttribute('aria-valuemin', '1');
      strip.setAttribute('aria-valuemax', String(steps.length));
      ticks.replaceChildren(...steps.map(st => {
        const c = st.pain != null ? colour(st.pain) : null;
        return h('span', { class: `pm-tick${c ? ' logged' : ''}`, style: c ? `--dot:${c.light};--dot2:${c.deep}` : null });
      }));
      play.disabled = !steps.some(st => st.pain != null);
      layout();
    }

    /** Spreads the days across the strip; past a pixel or two each, they scroll, showing the latest first. */
    function layout() {
      const w = strip.clientWidth;
      if (!w || !steps.length) return;
      scrolls = steps.length * MIN_PITCH > w;
      pitch = scrolls ? PITCH : w / steps.length;
      strip.classList.toggle('scrolls', scrolls);
      // The bars thin out as the days add up, down to a pixel each
      const gap = pitch >= 8 ? 2 : 1;
      ticks.style.setProperty('--pitch', `${pitch}px`);
      ticks.style.setProperty('--bar', `${Math.max(1, pitch - gap)}px`);
      thumb.style.width = `${Math.max(10, pitch - gap + 4)}px`;
      if (scrolls) ticks.scrollLeft = at >= 0 ? (at + 0.5) * pitch - w / 2 : ticks.scrollWidth;
      edges();
      if (at >= 0) place(xOf(at));
      lift(at >= 0 ? xOf(at) : null);
    }

    function show() {
      const st = steps[at];
      const spots = st ? spotsBetween(marked, st.date, st.date, true) : spotsBetween(marked, steps[0]?.date ?? today, today);
      body.showMarkers(spots.map(sp => ({ ...sp, color: colour(sp.intensity).deep })));
      strip.classList.toggle('picking', !!st);
      if (st) strip.setAttribute('aria-valuenow', String(at + 1));
      else strip.removeAttribute('aria-valuenow');
      strip.setAttribute('aria-valuetext', st ? dayName(st) : PAST[range]);
      if (st) {
        const c = st.pain != null ? colour(st.pain) : null;
        // A day without a check-in: a plain thumb that shows on light and dark alike
        thumb.style.setProperty('--dot', c ? c.light : 'var(--ink-3)');
        thumb.style.setProperty('--dot2', c ? c.deep : 'var(--ink-3)');
      }
      when.replaceChildren(...(st
        ? [h('strong', {}, dayName(st)), st.pain == null ? ' · No check-in' : ` · Pain ${st.pain}`]
        : [PAST[range]]));
      if (st) {
        list.replaceChildren(...(spots.length ? [...spots].sort((a, b) => b.intensity - a.intensity).map(s => h('div', { class: 'pain-map-row' },
          h('span', { class: 'grow' }, regionById[s.regionId].displayName), h('strong', {}, `${s.intensity.toFixed(0)}`))) : st.pain != null ? [h('p', { class: 'muted' }, 'No spots marked this day.')] : []));
      } else {
        const top = topPlaces(spots);
        list.replaceChildren(...(top.length ? top.map(x => h('div', { class: 'pain-map-row' },
          h('span', { class: 'grow' }, x.name), h('span', { class: 'muted' }, `${x.n} ${x.n === 1 ? 'time' : 'times'}`), h('strong', {}, `${(x.sum / x.n).toFixed(1)}`))) : [h('p', { class: 'muted' }, 'No spots marked in this time.')]));
      }
    }

    // Where a day's bar sits across the strip, after any scrolling
    const xOf = i => (i + 0.5) * pitch - (scrolls ? ticks.scrollLeft : 0);
    const nearest = x => Math.max(0, Math.min(steps.length - 1, Math.floor((x + (scrolls ? ticks.scrollLeft : 0)) / pitch)));
    // The bars near the thumb grow. Only those near it are touched, as there can be hundreds
    let lifted = [];
    function lift(x) {
      for (const t of lifted) t.style.removeProperty('--lift');
      lifted = [];
      if (x == null) return;
      const near = nearest(x), reach = Math.max(4, Math.ceil(42 / pitch));
      for (let i = Math.max(0, near - reach); i <= Math.min(steps.length - 1, near + reach); i++) {
        const k = Math.max(0, 1 - Math.abs(xOf(i) - x) / (Math.max(pitch, 12) * 3.5));
        const t = ticks.children[i];
        t.style.setProperty('--lift', (k * k).toFixed(3));
        lifted.push(t);
      }
    }
    // The thumb glides to its day, or follows the finger exactly while sliding
    function place(x, follow = false) {
      strip.classList.toggle('sliding', follow);
      thumb.style.transform = `translateX(${x}px) translateX(-50%)`;
    }
    // A soft fade on whichever side has more days off the edge
    function edges() {
      strip.classList.toggle('more-left', scrolls && ticks.scrollLeft > 1);
      strip.classList.toggle('more-right', scrolls && ticks.scrollLeft < ticks.scrollWidth - ticks.clientWidth - 1);
    }

    function pick(i, follow = null) {
      if (i !== at) {
        at = i;
        vibrate(3);
        show();
      }
      // Playing or stepping to a day off the edge brings it into view
      const w = strip.clientWidth;
      if (scrolls && follow == null && (xOf(i) < 24 || xOf(i) > w - 24)) ticks.scrollLeft = (i + 0.5) * pitch - w / 2;
      place(follow ?? xOf(i), follow != null);
      lift(follow ?? xOf(i));
    }

    // Playing: one day after another from the start (or after the one picked), then it rests on the last.
    // However many days, it takes no more than PLAY_MS
    function start() {
      const run = steps.map((st, i) => (st.pain != null ? i : -1)).filter(i => i >= 0);
      if (!run.length) return;
      let k = Math.max(0, run.findIndex(i => i > at));
      if (at >= run.at(-1)) k = 0;
      const wait = Math.max(140, Math.min(700, PLAY_MS / (run.length - k)));
      const step = () => {
        if (!strip.isConnected || k >= run.length) return stop();
        pick(run[k++]);
        timer = setTimeout(step, wait);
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
      lift(null);
      show();
    }

    const xIn = e => {
      const x = e.clientX - strip.getBoundingClientRect().left;
      return scrolls ? Math.max(0, Math.min(strip.clientWidth, x)) : Math.max(xOf(0), Math.min(xOf(steps.length - 1), x));
    };

    // A trackpad or wheel scrolls the days; the thumb stays on its day
    ticks.addEventListener('scroll', () => {
      edges();
      if (press || at < 0) return;
      place(xOf(at));
      lift(xOf(at));
    }, { passive: true });

    // Sliding: press and slide along the strip. A tap on the day already showing goes back to the whole
    // range. Where the days scroll, holding near either edge carries the strip along, faster the closer
    const EDGE = 28;
    let press = null, carry = 0;
    function carryAlong() {
      carry = 0;
      if (!press || !scrolls) return;
      const w = strip.clientWidth, x = press.last;
      const push = x < EDGE ? -(EDGE - x) : x > w - EDGE ? x - (w - EDGE) : 0;
      if (!push) return;
      ticks.scrollLeft += push * 0.6;
      edges();
      pick(nearest(x), x);
      carry = requestAnimationFrame(carryAlong);
    }
    strip.addEventListener('pointerdown', e => {
      if (!steps.length) return;
      stop();
      strip.setPointerCapture(e.pointerId);
      const x = xIn(e);
      press = { x: e.clientX, at0: at, moved: false, last: x };
      pick(nearest(x), x);
      if (!carry) carry = requestAnimationFrame(carryAlong);
    });
    strip.addEventListener('pointermove', e => {
      if (!press) return;
      if (Math.abs(e.clientX - press.x) > 6) press.moved = true;
      const x = xIn(e);
      press.last = x;
      pick(nearest(x), x);
      if (!carry) carry = requestAnimationFrame(carryAlong);
    });
    strip.addEventListener('pointerup', () => {
      if (!press) return;
      const p = press;
      press = null;
      if (!p.moved && p.at0 >= 0 && p.at0 === at) clear();
      else place(xOf(at));
    });
    strip.addEventListener('pointercancel', () => { if (press && at >= 0) place(xOf(at)); press = null; });
    strip.addEventListener('keydown', e => {
      const last = steps.length - 1;
      const to = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at < 0 ? last : at - 1, ArrowDown: at < 0 ? last : at - 1, Home: 0, End: last }[e.key];
      if (to == null) { if (e.key === 'Escape' && at >= 0) { e.preventDefault(); clear(); } return; }
      e.preventDefault();
      stop();
      pick(Math.max(0, Math.min(last, to)));
    });

    // Turning the phone changes the room, so the days lay out again
    new ResizeObserver(() => { if (!press) layout(); }).observe(strip);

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
      h('div', { class: 'row between' }, h('h2', {}, 'Where it hurt'), picker),
      stage,
      h('div', { class: 'pm-time' }, play, strip),
      list);
  }, { full: true });
}
