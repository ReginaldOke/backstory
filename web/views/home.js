// Dashboard: today's pain, trend, patterns, movement, routine, and sharing the diary with an AI chat.
import { h, s as svgEl, sheet, toast, iconButton, chartRanges, rangePicker, rangeDays } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import * as reminders from '../lib/reminders.js';
import { shareDiary, copyDiary } from '../lib/ai.js';
import { HEALTH_IMPORT } from '../lib/health.js';
import { HEALTH_LINES } from '../lib/health-days.js';
import { notificationStatus, onBanners, dismiss, countVisit } from '../lib/notify.js';
import { isNative, notificationPermission, requestNotes } from '../lib/native.js';
import { quickSummary, trendFindings, painLink, flareEpisodes } from '../lib/analysis.js';
import { careNotice } from '../lib/care.js';
import { localDate, addDays, daysBetween, fmtTime, minutesSince, parseDate } from '../lib/dates.js';
import { fmtAmount, reminderOn, everyWords } from '../lib/labels.js';
import { TrendChart, PALETTES, extraPalettes, smoothPath } from './chart.js';
import { painColour as painScale, painRange, PAIN_STOPS } from '../lib/pain-colour.js';
import { PainCalendar } from './calendar.js';
import { SelectCard, PENCIL, healthSwitch } from './controls.js';
import { openReminderSheet, hoursSummary } from './reminder-sheet.js';
import { justFinished } from './routines.js';
import { dragHandles } from './sortable.js';
import { allPatterns, newPatterns, markPatternSeen, engineNow, engineRisks } from '../lib/pattern-list.js';
import { CONFIDENCE } from '../lib/engine.js';
import { rowName, LAG_WORDS, gapWords } from '../lib/engine-words.js';
import { openPainMap } from './pain-map.js';
import { calmBanner } from '../lib/milestones.js';
import { Cheer, CHEER_TEXT, cheerPreview } from './cheer.js';
import { openLens, liveNow } from './lens.js';

// View state that should survive the periodic re-render
const ui = { range: 7, hidden: null, view: 'chart', month: localDate().slice(0, 7), day: null, drawn: null };
// Lines switched off in the chart, remembered between visits (read once the diary has loaded)
const hiddenLines = () => (ui.hidden ??= new Set(R.settings().chartHidden ?? []));
// Lines switched off in Chart data: gone from the chart and its key (a tap on the key only dims a line)
const removedLines = () => new Set(R.settings().chartRemoved ?? []);
let rerender = () => {};

// Sections the user can rearrange by holding and dragging, in the default order.
// The notes pad (pad.js) is left out for now.
const SECTIONS = ['hero', 'tiles', 'trend', 'patterns', 'progress', 'ai'];

/** The tiles moved above Trends by default; saved orders get the same move once. */
function moveTilesUp() {
  const order = R.settings().homeOrder;
  if (R.settings().tilesFirst) return;
  if (Array.isArray(order) && order.includes('tiles') && order.includes('trend')) {
    const rest = order.filter(k => k !== 'tiles');
    rest.splice(rest.indexOf('trend'), 0, 'tiles');
    R.setSettings({ homeOrder: rest });
  }
  R.setSettings({ tilesFirst: true });
}

/** The saved order. Sections added since go in after the one they follow by default. */
function sectionOrder() {
  const order = (R.settings().homeOrder ?? []).filter(k => SECTIONS.includes(k));
  SECTIONS.forEach((k, i) => {
    if (order.includes(k)) return;
    const after = SECTIONS.slice(0, i).reverse().find(p => order.includes(p));
    order.splice(after ? order.indexOf(after) + 1 : 0, 0, k);
  });
  return order;
}

export function HomeView(ctx) {
  ui.drawn = null; // a fresh visit draws the chart in again
  // The chart opens on the range and view last picked, even after the app was closed
  if (!ui.restored) { ui.range = R.settings().chartRange ?? ui.range; ui.view = R.settings().chartView ?? ui.view; ui.restored = true; }
  // Header, notices and sections are built once and filled on each render, so a notice that's
  // sliding in isn't restarted by the periodic redraw
  const head = h('div', { class: 'home-head' });
  const notices = NoticeSlot(ctx);
  // One container for the sections, so the drag listeners survive re-renders
  const sections = h('div', { class: 'home-sections' });
  const root = h('div', { class: 'view home' }, head, notices.el, sections);
  moveTilesUp();
  // #/?open=where opens straight onto where it hurt
  if (ctx.params.get('open') === 'where' && R.snapshot().painMarkers.length) setTimeout(openPainMap, 600);
  // #/?open=lens falls straight into the chart, opened up
  if (ctx.params.get('open') === 'lens') setTimeout(() => openLens({ from: root.querySelector('.trend'), home: homeDays }), 700);
  let dragging = false;
  dragHandles(sections, {
    hold: true,
    onLift: () => { dragging = true; },
    // Redraw once the card has glided into its slot (the save during the drag was skipped)
    onDrop: () => { dragging = false; setTimeout(() => render(), 360); },
    onReorder: rows => R.setSettings({ homeOrder: rows.map(r => r.dataset.section) }),
  });
  const render = () => {
    // Never rebuild under the finger
    if (dragging) return;
    const { top, parts } = build();
    head.replaceChildren(...top.filter(Boolean));
    sections.replaceChildren(...sectionOrder().map(k => parts[k]));
    notices.update();
  };
  rerender = render;
  render();
  ctx.onCleanup(R.subscribe(render));
  const t = setInterval(render, 30_000);
  ctx.onCleanup(() => clearInterval(t));
  return root;
}

function build() {
  const today = localDate();
  const entry = R.checkins.entryFor(today);
  const section = (key, el) => { el.classList.add('drag-row', 'home-section'); el.dataset.section = key; return el; };
  return {
    top: [
      h('header', { class: 'top-bar' }, h('h1', { class: 'wordmark' }, 'Back Story')),
    ],
    parts: {
      hero: section('hero', hero(entry, today)),
      trend: section('trend', trendCard(today)),
      tiles: section('tiles', h('div', { class: 'tile-grid quad' }, movementTile(), routineTile(today))),
      patterns: section('patterns', patternsCard(today)),
      progress: section('progress', progressCard(today) ?? h('div', { hidden: true })),
      ai: section('ai', h('div', { class: 'tile-grid' }, aiTile())),
    },
  };
}

function hero(entry, today) {
  const streak = R.checkins.streak(today);
  const last7 = R.checkins.all().filter(e => e.date < today && e.date >= addDays(today, -7) && e.painScore != null);
  const avg = last7.length ? last7.reduce((a, e) => a + e.painScore, 0) / last7.length : null;
  // Within a twentieth of a point of the average it's the same, so no ↑ or ↓
  const delta = entry?.painScore != null && avg != null && Math.abs(entry.painScore - avg) >= 0.05 ? entry.painScore - avg : null;

  // Before the first check-in there's nothing to score or count: just the start, and the one thing to do
  if (!R.checkins.all().length) {
    // (The Check in button sits on the blurred chart below)
    return h('section', { class: 'hero empty first' },
      h('div', { class: 'hero-num' }, h('span', { class: 'giant' }, 'Day 1')));
  }
  return h('section', { class: `hero${entry ? '' : ' empty'}` },
    h('div', { class: 'hero-num' },
      entry ? h('span', { class: 'eyebrow' }, 'Pain today') : null,
      h('div', {}, h('span', { class: 'giant' }, entry?.painScore ?? '–'), h('span', { class: 'unit' }, '/10')),
      delta != null ? h('span', { class: `pill-badge ${delta > 0 ? 'up' : 'down'}` }, `${delta > 0 ? '↑' : '↓'} ${Math.abs(delta).toFixed(1)} vs 7-day avg`) : null),
    h('div', { class: 'hero-side' },
      h('div', { class: 'streak' }, h('span', { class: 'num' }, String(streak)), h('span', { class: 'hint' }, 'day streak')),
      h('a', { class: 'btn primary hero-cta', href: '#/checkin' }, entry ? 'Edit check-in' : 'Check in')));
}

// ---------- Notices at the top of Home ----------
// Reminders and the odd key finding slide in above the sections, pushing them down, and slide away
// when dismissed. Each clears itself after a while or a few visits (see notify.js).

const FINDING_VISITS = 3;

/** The strongest finding worth putting at the top of Home, if one hasn't been seen enough. */
function topFinding() {
  const seen = R.settings().findingSeen ?? {};
  return trendFindings(R.snapshot(), R.factors.all(), localDate()).find(f => f.strong && (seen[f.key] ?? 0) < FINDING_VISITS) ?? null;
}
const markFinding = (key, n) => R.setSettings({ findingSeen: { ...(R.settings().findingSeen ?? {}), [key]: n } });

const QUIET_MS = 60 * 60 * 1000;

function NoticeSlot(ctx) {
  const el = h('div', { class: 'notices', 'aria-live': 'polite' });
  const shown = new Map(); // key -> wrapper element
  let banners = [];
  let preview = cheerPreview(ctx.params.get('cheer'));
  // Opening Home counts as a visit for each notice
  countVisit();
  const first = topFinding();
  if (first) markFinding(first.key, (R.settings().findingSeen?.[first.key] ?? 0) + 1);

  // Once one's closed, the others waiting stay away for an hour rather than popping straight up in its
  // place. A banner that comes in after that can still show.
  const hush = () => R.setSettings({ noticesQuiet: { until: Date.now() + QUIET_MS, banners: banners.map(b => `b${b.id}`) } });
  // A finding has the same dot as in Patterns and a tiny sketch of its chart; tapping anywhere on it opens its page
  const notice = (key, { title, body, href, open, actions = [], onClose: closed, full, art, dot, sketch }) => {
    const onClose = () => { hush(); closed(); };
    const text = h(href ? 'a' : 'div', { class: 'notice-text', href }, h('strong', {}, title), body ? h('span', {}, body) : null);
    let mini = null;
    if (sketch) mini = sketchFor(typeof sketch === 'string' ? { kind: sketch } : sketch, ' notice-sketch');
    const card = h('div', {
      class: `notice glass${full ? ' full' : ''}${art ? ' with-art' : ''}${dot ? ' finding-notice' : ''}`, role: 'status',
      onclick: href || open ? e => { if (e.target.closest('button, a')) return; if (open) open(e.currentTarget); else location.hash = href; } : null,
    },
      h('div', { class: 'notice-main' }, art ? h('div', { class: 'notice-art', 'aria-hidden': 'true' }, art) : null,
        dot ? h('i', { class: `finding-dot ${dot}`, 'aria-hidden': 'true' }) : null, text, mini,
        h('button', { type: 'button', class: 'notice-x', 'aria-label': 'Dismiss', onclick: onClose }, '✕')),
      actions.length ? h('div', { class: 'notice-actions' }, actions.map(a => h('button', {
        type: 'button', class: `btn small ${a.primary ? 'primary' : 'glass'}`, onclick: () => { onClose(); a.run?.(); },
      }, a.label))) : null);
    return h('div', { class: 'notice-wrap', 'data-key': key }, h('div', { class: 'notice-inner' }, card));
  };

  function update() {
    const want = new Map();
    // The check-in reminder only while today still needs one
    const checkedIn = !!R.checkins.entryFor(localDate());
    for (const b of banners) if (!(b.key === 'checkin' && checkedIn)) want.set(`b${b.id}`, () => notice(`b${b.id}`, { ...b, onClose: () => dismiss(b.id) }));
    // A week or a month without a flare: a little celebration, until dismissed or a few days have passed
    const calm = preview ? { id: preview, key: 'preview' } : calmBanner(R.checkins.all(), R.flares.all(), localDate(), R.settings().cheersDismissed ?? {});
    if (calm) {
      const [title, body] = CHEER_TEXT[calm.id];
      want.set(`m${calm.key}`, () => notice(`m${calm.key}`, {
        title, body, full: true, art: Cheer(calm.id, { small: true }),
        onClose: () => { if (calm.key !== 'preview') R.setSettings({ cheersDismissed: { ...(R.settings().cheersDismissed ?? {}), [calm.key]: true } }); preview = null; update(); },
      }));
    }
    // Pain that stays high, or a warning sign in the notes: stays until dismissed
    const dismissed = R.settings().careDismissed ?? {};
    const care = careNotice(R.checkins.all(), localDate(), dismissed);
    if (care) {
      want.set(`c${care.key}`, () => notice(`c${care.key}`, {
        title: care.title, body: care.body, href: '#/help', full: true,
        onClose: () => { R.setSettings({ careDismissed: { ...(R.settings().careDismissed ?? {}), [care.key]: true } }); update(); },
      }));
    }
    // Yesterday missed after a run of days: filling it in keeps the streak, so this stands in for the
    // check-in reminder until it's done, dismissed or the day has passed
    const repair = streakRepair();
    if (repair) {
      for (const b of banners) if (b.key === 'checkin') want.delete(`b${b.id}`);
      want.set('r', () => notice('r', {
        title: 'Missed yesterday?', body: `Fill it in to keep your ${repair.run}-day streak.`,
        actions: [{ label: 'Fill it in', primary: true, run: () => { location.hash = '#/checkins'; } }],
        onClose: () => { R.setSettings({ repairDismissed: repair.date }); update(); },
      }));
    }
    // Something worth doing now (still too long when sitting goes with pain, a stressor above its usual,
    // pain climbing): tapping it opens the chart in 3D on now
    const live = liveNow();
    if (live && R.settings().liveDismissed !== live.key) {
      const routine = R.routines.onHome();
      want.set('l', () => notice('l', {
        title: live.title, body: live.body, dot: 'bad', open: card => openLens({ from: card, focus: 'now' }),
        // Something above its usual gets a way to see what it's done before; a routine is for sitting and climbing pain
        actions: live.factorId ? [{ label: 'See pattern', primary: true, run: () => { location.hash = `#/factor/${live.factorId}`; } }]
          : routine ? [{ label: 'Start routine', primary: true, run: () => { location.hash = `#/routine/${routine.id}/run`; } }] : [],
        onClose: () => { R.setSettings({ liveDismissed: live.key }); update(); },
      }));
    }
    // A pattern that's new since you last looked: one at a time, until it's opened or dismissed
    const fresh = newPatterns()[0];
    if (fresh) {
      want.set(`p${fresh.id}`, () => notice(`p${fresh.id}`, {
        title: 'New pattern', body: fresh.title, href: fresh.href ?? `#/insight/${fresh.id}`, dot: fresh.bad ? 'bad' : 'good', sketch: fresh,
        onClose: () => { markPatternSeen(fresh.id); update(); },
      }));
    }
    const f = topFinding();
    if (f && (R.settings().findingSeen?.[f.key] ?? 0) > 0) {
      want.set(`f${f.key}`, () => notice(`f${f.key}`, {
        title: f.title, href: `#/factor/${f.factor.id}`,
        dot: f.kind === 'avoid' || f.kind === 'rethink' ? 'bad' : 'good', sketch: f.kind === 'avoid' || f.kind === 'rethink' ? 'together' : 'apart',
        onClose: () => { markFinding(f.key, FINDING_VISITS); update(); },
      }));
    }
    // Asking to turn on notifications comes last, after anything else waiting
    const nudge = notifyNudge(hush);
    if (nudge) want.set('n', () => h('div', { class: 'notice-wrap', 'data-key': 'n' }, h('div', { class: 'notice-inner' }, nudge)));
    const quiet = R.settings().noticesQuiet;
    // A care note (pain that stays high, a warning sign) is never held back
    if (quiet?.until > Date.now()) for (const k of [...want.keys()]) if (!k.startsWith('c') && k !== 'l' && (!k.startsWith('b') || quiet.banners.includes(k))) want.delete(k);
    // One at a time: the care note, else the missed day, else something to do now, else the newest banner, else a finding, else the ask for notifications.
    // The rest wait their turn.
    const keys = [...want.keys()];
    const pick = keys.find(k => k.startsWith('c')) ?? keys.find(k => k === 'r') ?? keys.find(k => k === 'l') ?? keys.filter(k => k.startsWith('b')).at(-1) ?? keys[0];
    for (const k of [...want.keys()]) if (k !== pick) want.delete(k);
    // Gone: fold away, then remove
    for (const [key, w] of shown) {
      if (want.has(key)) continue;
      shown.delete(key);
      w.classList.add('out');
      setTimeout(() => w.remove(), 420);
    }
    // New: unfold into place
    for (const [key, make] of want) {
      if (shown.has(key)) continue;
      const w = make();
      w.classList.add('out');
      el.append(w);
      shown.set(key, w);
      requestAnimationFrame(() => requestAnimationFrame(() => w.classList.remove('out')));
    }
  }
  ctx.onCleanup(onBanners(list => { banners = list; update(); }));
  return { el, update };
}

/** Yesterday has no check-in but the days before it do: the run that filling it in would save. */
function streakRepair() {
  const today = localDate(), date = addDays(today, -1);
  if (R.checkins.entryFor(date) || R.settings().repairDismissed === date) return null;
  let run = 0;
  for (let d = addDays(date, -1); R.checkins.entryFor(d); d = addDays(d, -1)) run++;
  // Today's check-in counts too once it's in
  if (R.checkins.entryFor(today)) run++;
  return run >= 2 ? { date, run: run + 1 } : null;
}

const BELL = () => {
  const el = h('span', { class: 'nudge-icon', 'aria-hidden': 'true' });
  el.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>';
  return el;
};

/** After the first check-in, a quiet prompt to allow notifications, until it's answered or dismissed. Waits behind other notices. */
function notifyNudge(onClose) {
  if (!R.checkins.all().length || notificationStatus() !== 'default' || R.settings().notifyNudgeDismissed) return null;
  const dismiss = () => { onClose(); R.setSettings({ notifyNudgeDismissed: true }); };
  return h('div', { class: 'nudge glass' },
    BELL(),
    h('span', { class: 'grow' }, 'Get a nudge to move, and one to check in each evening.'),
    h('button', { type: 'button', class: 'btn small glass', onclick: async () => { await Notification.requestPermission(); dismiss(); } }, 'Turn on'),
    iconButton('✕', 'Not now', dismiss, { class: 'icon-btn plain' }));
}

/** Before the first check-in: sample curves under frosted glass, with the one thing to do next. */
function sampleTrendCard(today) {
  const days = Array.from({ length: 14 }, (_, i) => ({ date: addDays(today, i - 13), logged: true }));
  const wave = (a, b, c) => days.map((_, i) => Math.max(0.05, Math.min(0.95, a + b * Math.sin(i / 2.1 + c) + 0.08 * Math.sin(i * 1.3 + c * 2))));
  const series = [
    { key: 'pain', label: 'Pain', palette: PALETTES.pain, values: wave(0.45, 0.2, 0.4), format: () => '' },
    { key: 'stressor', label: 'Long sitting', palette: PALETTES.stressor, values: wave(0.5, 0.25, -0.6), format: () => '' },
    { key: 'helper', label: 'Walking', palette: PALETTES.helper, values: wave(0.3, 0.16, 2.2), format: () => '' },
  ];
  return h('section', { class: 'card glass trend-card is-sample' },
    h('div', { class: 'row between' }, h('h2', {}, 'Trends')),
    h('div', { class: 'sample-wrap' },
      h('div', { class: 'sample-chart', 'aria-hidden': 'true', inert: true }, TrendChart({ days, series })),
      h('div', { class: 'frost' }, h('a', { class: 'btn primary big', href: '#/checkin' }, 'Check in'))));
}

const CAL_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
const EXPAND_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/></svg>';
const CHART_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17c3-6 5-8 8-4s5 1 10-7"/><path d="M3 21h18"/></svg>';

/** Switches the Trends card between the line chart and the pain calendar. */
function viewToggle() {
  const cal = ui.view === 'calendar';
  const btn = h('button', {
    type: 'button', class: 'icon-btn glass view-toggle', 'aria-label': cal ? 'Show chart' : 'Show calendar', title: cal ? 'Chart' : 'Calendar',
    onclick: () => { ui.view = cal ? 'chart' : 'calendar'; ui.day = null; R.setSettings({ chartView: ui.view }, { quiet: true }); rerender(); },
  });
  btn.innerHTML = cal ? CHART_ICON : CAL_ICON;
  return btn;
}

function calendarCard() {
  return h('section', { class: 'card glass trend-card' },
    h('div', { class: 'row between' }, h('h2', {}, 'Calendar'), viewToggle()),
    PainCalendar({
      month: ui.month, selected: ui.day,
      onMonth: m => { ui.month = m; ui.day = null; rerender(); },
      onSelect: d => { ui.day = d; rerender(); },
    }));
}

function trendCard(today) {
  const all = R.checkins.all();
  if (!all.length) return sampleTrendCard(today);
  if (ui.view === 'calendar') return calendarCard();
  // Ranges appear as there's history for them, and never just one on its own
  const first = all[0].date;
  const span = daysBetween(first, today) + 1;
  const ranges = chartRanges(span);
  if (!ranges.some(([v]) => v === ui.range)) ui.range = ranges.at(-1)?.[0] ?? 7;
  // Until there's a full range of history, the range starts at the first check-in, so early data sits
  // on the left with the coming days still empty on the right
  const length = rangeDays(ui.range, span);
  const start = [addDays(today, 1 - length), first].sort()[1];
  const dates = Array.from({ length }, (_, i) => addDays(start, i));
  const entries = dates.map(d => (d <= today ? R.checkins.entryFor(d) : null));
  const days = dates.map((date, i) => ({ date, logged: !!entries[i] }));
  const { mainStressor, topHelper } = quickSummary(R.snapshot(), R.factors.all(), today, length);

  // Pain on its 0–10 scale; each factor scaled to its own busiest day in the range, so shapes compare
  const series = [{
    key: 'pain', label: 'Pain', palette: PALETTES.pain,
    values: entries.map(e => (e?.painScore == null ? null : e.painScore / 10)),
    format: i => `${entries[i]?.painScore ?? '–'}/10`,
  }];
  const factorSeries = (key, f, palette) => {
    const amounts = dates.map(d => R.checkins.factorValues(d).get(f.id) ?? 0);
    // Scaled to the busiest day, but at least 2 hours (or 5 times), so a short first day sits low
    const max = Math.max(...amounts, { minutes: 120, count: 5 }[f.measureType] ?? 1);
    const raw = amounts.map(a => (f.measureType === 'yesno' ? (a ? 0.6 : 0) : a / max));
    // Light smoothing over neighbouring logged days so the curve reads as a trend, not spikes;
    // the key still shows each day's real amount
    const smooth = raw.map((v, i) => {
      const near = [[i - 1, 0.25], [i, 0.5], [i + 1, 0.25]].filter(([j]) => days[j]?.logged);
      const w = near.reduce((t, [, k]) => t + k, 0);
      return w ? near.reduce((t, [j, k]) => t + raw[j] * k, 0) / w : v;
    });
    return {
      key, label: f.name, palette, factorId: f.id,
      values: smooth.map(v => 0.04 + v * 0.86),
      format: i => (amounts[i] ? fmtAmount(f, amounts[i]) : 'none'),
    };
  };
  if (mainStressor) series.push(factorSeries('stressor', mainStressor.factor, PALETTES.stressor));
  if (topHelper) series.push(factorSeries('helper', topHelper.factor, PALETTES.helper));

  // Lines the user added from the + in the key
  const auto = new Set([mainStressor?.factor.id, topHelper?.factor.id]);
  const extras = (R.settings().chartExtras ?? []).filter(x => isMetric(x) || (R.factors.get(x) && !R.factors.get(x).isArchived && !auto.has(x)));
  const colours = extraPalettes(extras, isBadLine);
  extras.forEach(x => {
    const palette = colours.get(x);
    if (x === 'stress') {
      series.push({
        key: 'stress', label: 'Stress', palette,
        values: entries.map(e => (e?.stressScore == null ? null : e.stressScore / 10)),
        format: i => `${entries[i]?.stressScore ?? '–'}/10`,
      });
    } else if (x === 'sleep') {
      const scores = dates.map(d => R.checkins.sleepFor(d));
      series.push({
        key: 'sleep', label: 'Sleep', palette,
        values: scores.map(v => (v == null ? null : v / 10)),
        format: i => (scores[i] == null ? '–' : `${scores[i]}/10`),
      });
    } else if (x === 'sleepHours') {
      const hours = dates.map(d => R.health.day(d)?.sleepHours ?? null);
      series.push({
        key: 'sleepHours', label: R.health.sleepWord() === 'In bed' ? 'Time in bed' : 'Hours slept', palette,
        values: hours.map(v => (v == null ? null : 0.04 + Math.min(1, v / 12) * 0.86)),
        format: i => (hours[i] == null ? '–' : `${hours[i]} h`),
      });
    } else if (x === 'steps') {
      const steps = dates.map(d => R.health.day(d)?.steps ?? null);
      // Scaled to the busiest day, but at least 10,000, so an ordinary day doesn't hit the top
      const max = Math.max(10_000, ...steps.filter(v => v != null));
      series.push({
        key: 'steps', label: 'Steps', palette,
        values: steps.map(v => (v == null ? null : 0.04 + (v / max) * 0.86)),
        format: i => (steps[i] == null ? '–' : steps[i].toLocaleString()),
      });
    } else if (healthLine(x)) {
      // Workouts, walking, stand hours, heart rate… from Apple Health; a day with no workout reads as none
      const line = healthLine(x);
      const days = dates.map(d => R.health.day(d));
      const vals = days.map(d => line.value(d) ?? (x === 'workouts' && d ? 0 : null));
      const lo = line.bottom ?? 0, hi = line.top(vals.filter(v => v != null));
      series.push({
        key: x, label: line.title, palette,
        values: vals.map(v => (v == null ? null : 0.04 + Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * 0.86)),
        format: i => (vals[i] == null ? '–' : line.fmt(vals[i], days[i])),
      });
    } else if (x === 'food') {
      const food = entries.map(e => e?.dietScore ?? null);
      series.push({
        key: 'food', label: 'Eating', palette,
        values: food.map(v => (v == null ? null : v / 10)),
        format: i => (food[i] == null ? '–' : `${food[i]}/10`),
      });
    } else if (x.startsWith('c:')) {
      const sl = customSlider(x);
      const vals = entries.map(e => e?.custom?.[sl.id] ?? null);
      series.push({
        key: x, label: sl.name, palette,
        values: vals.map(v => (v == null ? null : v / 10)),
        format: i => (vals[i] == null ? '–' : `${vals[i]}/10`),
      });
    } else series.push(factorSeries(`x-${x}`, R.factors.get(x), palette));
  });

  // Chart data can take pain, the main stressor and top helper off the chart altogether
  const autoLines = series.slice(0, 1 + !!mainStressor + !!topHelper);
  const removed = removedLines();
  const shownSeries = series.filter(sr => !removed.has(sr.key));
  const changes = R.routines.changesByDate();
  const marks = dates.flatMap((d, i) => (d <= today && changes.has(d)
    ? [{ i, date: d, changes: changes.get(d), texts: changes.get(d).map(c => c.text) }] : []));
  // Each day's routines: done (a session, or ticked in the check-in) and changed
  const routineList = R.routines.all();
  const routineDays = dates.flatMap((d, i) => {
    if (d > today) return [];
    const changed = new Set((changes.get(d) ?? []).map(c => c.routineId));
    const ticked = R.checkins.factorValues(d);
    const items = routineList.map(r => ({
      label: R.routineLabel(r), changed: changed.has(r.id),
      done: R.routines.completionsOn(d, r.id).length > 0 || ticked.has(r.linkedFactorId),
    }));
    // A change to a routine since deleted still shows, as a change
    for (const c of changes.get(d) ?? []) if (!routineList.some(r => r.id === c.routineId)) items.push({ label: c.name, changed: true, done: false });
    const shown = items.filter(it => it.done || it.changed);
    return shown.length ? [{ i, items: shown }] : [];
  });

  homeDays = { start, length };
  const chart = TrendChart({
      animate: ui.drawn !== ui.range && (ui.drawn = ui.range, true), days, series: shownSeries, hidden: hiddenLines(),
      focus: dates.indexOf(today), fadeLeft: start > first, marks, routineDays,
      onMark: m => openChangeSheet(marks, m?.date),
      onToggle: key => { toggleHidden(key); rerender(); },
      onAdd: () => openDataSheet(autoLines, [...auto].filter(Boolean)),
    });
  const svg = chart.querySelector('svg');
  // The expand button (or spreading two fingers on the chart) opens it full screen; a tap on the chart picks a day
  const dive = () => openLens({ from: svg, home: { start, length } });
  pinchOut(svg, dive);
  const expand = h('button', { type: 'button', class: 'icon-btn glass view-toggle', 'aria-label': 'Open full screen', title: 'Full screen', onclick: dive });
  expand.innerHTML = EXPAND_ICON;
  return h('section', { class: 'card glass trend-card' },
    h('div', { class: 'row between trend-head' }, h('h2', {}, 'Trends'),
      h('div', { class: 'row tight' },
        expand,
        viewToggle(),
        rangeControl(ranges))),
    // The lines draw in when Home opens or the range changes, not on every quiet redraw
    chart);
}

let homeDays = null;

/** Two fingers spreading apart on the chart opens it up. */
function pinchOut(el, then) {
  const at = new Map();
  let start = 0;
  const gap = () => { const [a, b] = [...at.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  el.addEventListener('pointerdown', e => { at.set(e.pointerId, e); if (at.size === 2) start = gap(); });
  el.addEventListener('pointermove', e => {
    if (!at.has(e.pointerId)) return;
    at.set(e.pointerId, e);
    if (at.size === 2 && start && gap() / start > 1.35) { start = 0; at.clear(); then(); }
  });
  const off = e => { at.delete(e.pointerId); if (at.size < 2) start = 0; };
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
}

/** The range control for Trends: changing it redraws Home. */
function rangeControl(ranges) {
  return rangePicker(ranges, ui.range, v => { ui.range = v; R.setSettings({ chartRange: v }, { quiet: true }); rerender(); });
}

// Chart lines that aren't stressors or helpers; the user's own sliders are 'c:<id>'
const METRICS = ['stress', 'sleep', 'sleepHours', 'steps', 'food', ...HEALTH_LINES.map(l => l.key)];
const healthLine = key => HEALTH_LINES.find(l => l.key === key);
const customSlider = key => (R.settings().customSliders ?? []).find(c => `c:${c.id}` === key) ?? null;
const isMetric = x => METRICS.includes(x) || !!customSlider(x);
/** Whether more of a line is bad: stressors, stress and sliders where higher is worse are drawn warm. */
const isBadLine = x => (x === 'stress' || healthLine(x)?.warm ? true : METRICS.includes(x) ? false
  : x.startsWith('c:') ? customSlider(x)?.good === 'low' : R.factors.get(x)?.role !== 'helper');

/** Pick extra lines for the chart: stress, sleep, steps, or any stressor or helper. */
/** Takes one of the automatic lines off the chart and its key, or puts it back (shown, not dimmed). */
function setRemoved(key, off) {
  const removed = removedLines();
  if (off) removed.add(key); else { removed.delete(key); hiddenLines().delete(key); R.setSettings({ chartHidden: [...hiddenLines()] }); }
  R.setSettings({ chartRemoved: [...removed] });
}

function toggleHidden(key) {
  const hidden = hiddenLines();
  hidden.has(key) ? hidden.delete(key) : hidden.add(key);
  R.setSettings({ chartHidden: [...hidden] });
}

/**
 * Everything the chart can show, each with a switch, in groups: pain, then Apple Health, the check-in's
 * own scores, stressors and helpers. Within a group, whatever rises and falls most closely with pain comes
 * first. The automatic lines (your main stressor and top helper) sit in their groups; switching them off
 * hides them, while switching anything else on adds it.
 */
function openDataSheet(autoLines, autoIds) {
  const chosen = new Set(R.settings().chartExtras ?? []);
  const entries = R.snapshot().dailyEntries;
  const entryOn = new Map(entries.map(e => [e.date, e]));
  const link = value => Math.abs(painLink(entries, value) ?? 0);
  const health = key => d => { const day = R.health.day(d); return healthLine(key) ? healthLine(key).value(day) ?? (key === 'workouts' && day ? 0 : null) : day?.[key] ?? null; };
  const amount = id => d => R.checkins.factorValues(d).get(id) ?? 0;
  const autoBy = new Map(autoLines.map(sr => [sr.key === 'pain' ? 'pain' : sr.factorId, sr]));
  const AUTO_DETAIL = { stressor: 'Main stressor', helper: 'Top helper' };

  const healthItems = HEALTH_IMPORT ? [
    ...(R.health.has('sleepHours') ? [{ id: 'sleepHours', title: R.health.sleepWord() === 'In bed' ? 'Time in bed' : 'Hours slept', value: health('sleepHours') }] : []),
    ...(R.health.has('steps') ? [{ id: 'steps', title: 'Steps', value: health('steps') }] : []),
    ...HEALTH_LINES.filter(l => R.health.has(l.key)).map(l => ({ id: l.key, title: l.title, value: health(l.key) })),
  ] : [];
  const score = field => d => entryOn.get(d)?.[field] ?? null;
  const checkinItems = [
    { id: 'stress', title: 'Stress', detail: 'Out of 10', value: score('stressScore') },
    { id: 'sleep', title: 'Sleep', detail: 'How well, out of 10', value: score('sleepQuality') },
    { id: 'food', title: 'Eating', detail: 'How well, out of 10', value: score('dietScore') },
    ...(R.settings().customSliders ?? []).map(c => ({ id: `c:${c.id}`, title: c.name, detail: 'Your slider, out of 10', value: d => entryOn.get(d)?.custom?.[c.id] ?? null })),
  ];
  const factorItem = f => ({ id: f.id, title: f.name, auto: autoBy.get(f.id), detail: AUTO_DETAIL[autoBy.get(f.id)?.key], value: amount(f.id) });
  const factors = R.factors.all();
  const byLink = list => list.map(o => [o, link(o.value)]).sort((a, b) => b[1] - a[1]).map(([o]) => o);
  const groups = [
    ['Apple Health', byLink(healthItems)],
    ['Check-in', byLink(checkinItems)],
    ['Stressors', byLink(factors.filter(f => f.role !== 'helper').map(factorItem))],
    ['Helpers', byLink(factors.filter(f => f.role === 'helper').map(factorItem))],
  ].filter(([, list]) => list.length);

  const swatch = c => h('i', { class: `data-swatch${c ? '' : ' off'}`, style: c ? `--c:${c}` : null, 'aria-hidden': 'true' });
  // Each added line shows the colour it has on the chart: warm if more is bad, cool if more is good
  const added = groups.flatMap(([, list]) => list).filter(o => !o.auto);
  const swatches = new Map(added.map(o => [o.id, swatch(null)]));
  const paintSwatches = () => {
    const colours = extraPalettes([...chosen].filter(id => swatches.has(id)), isBadLine);
    for (const [id, el] of swatches) el.replaceWith(swatches.set(id, swatch(colours.get(id)?.[0] ?? null)).get(id));
  };
  const row = (lead, title, detail, on, onChange) => h('label', { class: 'data-row' },
    lead, h('span', { class: 'grow' }, title, detail ? h('span', { class: 'hint block' }, detail) : null),
    h('input', { type: 'checkbox', class: 'switch', checked: on, 'aria-label': `Show ${title}`, onchange: e => onChange(e.target.checked) }));
  const itemRow = o => (o.auto
    ? row(swatch(o.auto.palette[0]), o.title, o.detail, !removedLines().has(o.auto.key), on => setRemoved(o.auto.key, !on))
    : row(swatches.get(o.id), o.title, o.detail, chosen.has(o.id), on => { on ? chosen.add(o.id) : chosen.delete(o.id); R.setSettings({ chartExtras: [...chosen] }); paintSwatches(); }));
  const pain = autoBy.get('pain');
  const body = h('div', { class: 'stack data-sheet' },
    h('h2', {}, 'Chart data'),
    pain ? h('div', { class: 'data-list' }, row(swatch(pain.palette[0]), pain.label, null, !removedLines().has('pain'), on => setRemoved('pain', !on))) : null,
    groups.map(([name, list]) => h('div', { class: 'data-group' },
      h('h3', { class: 'section-label' }, name),
      h('div', { class: 'data-list' }, list.map(itemRow)))));
  paintSwatches();
  sheet(() => body,
  { onClose: () => rerender(), tall: true });
}

/** Every routine change in view, newest first, grouped by day; each change opens its routine. */
function openChangeSheet(marks, first = null) {
  const days = [...marks].sort((a, b) => (a.date === first ? -1 : b.date === first ? 1 : b.date.localeCompare(a.date)));
  sheet(close => h('div', { class: 'stack change-sheet', tabindex: -1 },
    h('h2', {}, days.length > 1 || days[0]?.changes.length > 1 ? 'Routine changes' : 'Routine change'),
    days.map(m => h('div', { class: 'change-day' },
      h('p', { class: 'hint change-date' }, parseDate(m.date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })),
      h('div', { class: 'change-list' }, m.changes.map(c => {
        const live = R.routines.get(c.routineId) && !R.routines.get(c.routineId).isArchived;
        return h(live ? 'a' : 'div', { class: 'change-item', href: live ? `#/routine/${c.routineId}` : null, onclick: live ? close : null },
          h('span', { class: 'change-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'grow' }, h('strong', {}, c.name), h('span', { class: 'hint block' }, changeWhat(c))),
          live ? h('span', { class: 'chev', 'aria-hidden': 'true' }, '›') : null);
      }))))));
}

// "Started Daily mobility" under the heading "Daily mobility" reads as just "Started"
const changeWhat = c => (c.summary.endsWith(c.name) ? c.summary.slice(0, -c.name.length).trim() : c.summary);

function patternsCard(today) {
  const data = R.snapshot();
  const factors = R.factors.all();
  // The heading, with a small way into every spot you've marked, on the 3D body
  const mapBtn = data.painMarkers?.length ? h('button', { type: 'button', class: 'well action pain-map-btn', 'aria-label': 'Every spot you’ve marked, on the body', title: 'Where it hurt', onclick: openPainMap }) : null;
  if (mapBtn) mapBtn.innerHTML = BODY_ICON;
  const head = h('div', { class: 'pat-title' }, h('h2', {}, 'Patterns'), mapBtn);

  // Before the first check-in: the shape of what's coming, softly tinted
  if (!data.dailyEntries.length) {
    return h('section', { class: 'card glass patterns' }, head,
      h('div', { class: 'pat-list ghost', 'aria-hidden': 'true' }, [0.55, -0.4, 0.22].map(w => patRow(null, w))),
      h('p', { class: 'hint' }, 'Check in to see what makes your pain better or worse.'));
  }

  // What goes with pain, by the pattern engine, the same numbers as each one's own page, by the weight of
  // evidence: the tier, then the days behind it. Only things with 6+ days each side; those without a tier
  // drawn faint. Each at the delay, or above the amount, where it shows most.
  const result = engineNow(data, factors, today);
  const sure = r => CONFIDENCE.indexOf(r.confidence);
  const rows = result.subjects.filter(r => !r.mergedInto && r.shown?.diff != null && Math.abs(r.shown.diff) >= 0.05 && Math.min(r.shown.nWith, r.shown.nWithout) >= 6 && (r.kind !== 'health' || r.headline))
    .sort((a, b) => sure(b) - sure(a) || b.n - a.n).slice(0, 6)
    .map(r => ({ name: rowName(r), lag: r.shown.lag, cut: r.shown.type === 'threshold' ? r.shown.words : null, href: r.href, delta: r.shown.diff, base: r.shown.meanWithout, early: sure(r) < sure({ confidence: 'Worth watching' }) }));
  if (!rows.length) {
    return h('section', { class: 'card glass patterns' }, head,
      h('div', { class: 'pat-list ghost', 'aria-hidden': 'true' }, [0.55, -0.4, 0.22].map(w => patRow(null, w))),
      h('p', { class: 'hint' }, data.dailyEntries.length < 4 ? 'A few more check-ins and patterns show here.' : 'Nothing stands out yet.'));
  }

  const shown = rows;
  // Bars are as long as the share they're labelled with
  const rel = a => a.delta / Math.max(1, a.base ?? 1);
  const scale = Math.max(0.5, ...shown.map(a => Math.abs(rel(a))));
  // Up top: the findings that cleared the bar, each with a tiny sketch of its chart and its own page
  const found = allPatterns(data, factors, today);
  const listedFound = found.slice(0, 3);
  const warn = headsUp(factors, data, today);
  // The heads-up already says this item goes with more pain, so a pattern about it alone isn't repeated below
  const id = warn && String(warn.factorId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const same = warn && new RegExp(`^#/(factor/${id}|insight/week\\.${id})$`);
  const listed = same ? listedFound.filter(x => !same.test(x.href)) : listedFound;
  const above = listed.length || warn;
  return h('section', { class: 'card glass patterns' },
    above ? h('div', { class: 'findings' }, head, warn?.el, listed.map(x => findingRow({ ...x, meta: overviewMeta(x.meta) })),
      found.length > 3 ? h('a', { class: 'all-patterns', href: '#/patterns' }, `All ${found.length} patterns`, h('span', { class: 'chev', 'aria-hidden': 'true' }, '›')) : null) : head,
    h('div', { class: 'pat-head' }, h('span', {}),
      h('span', { class: 'pat-axis', 'aria-hidden': 'true' }, h('small', {}, '← Less pain'), h('small', {}, 'More pain →'))),
    h('div', { class: 'pat-list' }, shown.map(a => patRow(a, rel(a) / scale))));
}

// Things you'd sit through, where a nudge to get up helps
const SITTING = /sit|desk|driv|screen|couch|sofa|computer|commut|gaming|tv\b/i;

/** A heads-up when something that's gone with more pain is up the last two check-ins, with a way to act where there is one. */
function headsUp(factors, data, today) {
  // While developing, ?headsup shows one for the item most tied to more pain, ignoring the last two
  // days, so it can be looked at (it never picks something whose own page says it makes no difference)
  const preview = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.hash.split('?')[1]).has('headsup');
  const risk = preview
    ? engineNow(data, factors, today).subjects.filter(r => r.kind === 'factor' && r.shown?.diff > 0).sort((a, b) => b.shown.diff - a.shown.diff).map(r => ({ factor: r.subject.factor, amount: r.measure === 'amount' }))[0]
    : engineRisks(data, factors, today)[0];
  if (!risk) return null;
  const f = risk.factor;
  const nudge = SITTING.test(f.name) && !R.settings().reminder.enabled;
  return { factorId: f.id, el: h('div', { class: 'heads-up' },
    h('a', { class: 'finding', href: `#/factor/${f.id}` },
      h('i', { class: 'finding-dot bad', 'aria-hidden': 'true' }),
      h('span', { class: 'grow' }, h('span', { class: 'finding-title' }, `${f.name} goes with more pain`), h('small', {}, risk.amount === false ? 'You’ve done it the last two days.' : 'You’ve had more than usual the last two days.')),
      h('span', { class: 'chev', 'aria-hidden': 'true' }, '›')),
    nudge ? h('button', { type: 'button', class: 'btn small glass', onclick: openReminderSheet }, 'Turn on move nudges') : null) };
}


// The overview leaves the confidence word to each pattern's own page; the surest come first anyway
const overviewMeta = m => m?.replace(/^(High|Moderate|Low) confidence(?: · )?/, '') || null;

/** "Pain is worse two days after more long sitting": a dot for which way it points, the pattern, a chevron. */
export function findingRow(x) {
  const sketch = sketchFor(x);
  return h('a', { class: `finding${sketch ? ' with-sketch' : ''}`, href: x.href },
    h('i', { class: `finding-dot ${x.bad ? 'bad' : 'good'}`, 'aria-hidden': 'true' }),
    x.meta ? h('span', { class: 'grow' }, h('span', { class: 'finding-title' }, x.title), h('small', { class: 'finding-meta' }, x.meta)) : h('span', { class: 'grow finding-title' }, x.title),
    sketch,
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));
}

const BODY_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="4.5" r="1.6"/><path d="m6 8.5 6 1.8 6-1.8M12 10.3V14m-3 6 3-6 3 6"/></svg>';

/**
 * A tiny version of a pattern's chart. Where there are numbers behind it, they're drawn as on its page: the
 * gap on the day and the two after, pain at each amount for a cut, or else pain with it against without (or each alone against both
 * together, for a pair), the one that matters in coral
 * for more pain or teal for less, the rest grey, each as long as its pain next to the longest. Otherwise
 * the sketch for its kind.
 */
export function sketchFor(x, cls = '') {
  const vals = x?.bars?.filter(v => v != null);
  if (!vals?.length && !SKETCH[x?.kind]) return null;
  const svg = svgEl('svg', { class: `finding-sketch${cls}`, viewBox: '0 0 34 20', 'aria-hidden': 'true' });
  if (x.steps) {
    // Pain by amount, as the By amount chart on its page: grey under the cut, coloured over it
    const top = Math.max(0.5, ...x.steps.map(b => b.p));
    svg.innerHTML = x.steps.map((b, i) => {
      const n = x.steps.length, cw = (34 - (n - 1) * 2.5) / n, tall = Math.max(2.5, (b.p / top) * 18), cx = (i * (cw + 2.5)).toFixed(1);
      return `<rect x="${cx}" y="1" width="${cw.toFixed(1)}" height="18" rx="2.5" class="s-track"/><rect x="${cx}" y="${(19 - tall).toFixed(1)}" width="${cw.toFixed(1)}" height="${tall.toFixed(1)}" rx="2.5" class="${b.on ? (x.bad ? 's-up' : 's-down') : 's-grey'}"/>`;
    }).join('');
  } else if (x.lags?.some(v => v != null)) {
    // The gap on the day and the two after, as on its page: one column each, as tall as the gap, coral
    // for more pain and teal for less, the day the finding is about the brightest
    const top = Math.max(0.4, ...x.lags.map(v => Math.abs(v ?? 0)));
    svg.innerHTML = x.lags.map((v, i) => {
      const tall = Math.max(2.5, (Math.abs(v ?? 0) / top) * 18), cx = i * 13;
      return `<rect x="${cx}" y="1" width="8" height="18" rx="2.5" class="s-track"/><rect x="${cx}" y="${(19 - tall).toFixed(1)}" width="8" height="${tall.toFixed(1)}" rx="2.5" class="${v == null ? 's-grey' : v > 0 ? 's-up' : 's-down'}${i === x.lag ? '' : ' s-faint'}"/>`;
    }).join('');
  } else if (vals?.length === x.bars.length) {
    const top = Math.max(0.5, ...vals) * 1.12, n = vals.length, bh = n > 2 ? 4 : 5, gap = n > 2 ? 3 : 4;
    const y0 = (20 - (n * bh + (n - 1) * gap)) / 2, lit = n > 2 ? n - 1 : 0;
    svg.innerHTML = vals.map((v, i) => {
      const y = (y0 + i * (bh + gap)).toFixed(1), w = Math.max(bh, (v / top) * 34).toFixed(1);
      return `<rect x="0" y="${y}" width="34" height="${bh}" rx="${bh / 2}" class="s-track"/><rect x="0" y="${y}" width="${w}" height="${bh}" rx="${bh / 2}" class="${i === lit ? (x.bad ? 's-up' : 's-down') : 's-grey'}"/>`;
    }).join('');
  } else svg.innerHTML = SKETCH[x.kind];
  return svg;
}

// Each kind of pattern as a tiny version of its chart
export const SKETCH = {
  week: '<rect x="2" y="9" width="5" height="11" rx="1.5" class="s-soft"/><rect x="9.5" y="13" width="5" height="7" rx="1.5" class="s-teal-dot"/><rect x="17" y="7" width="5" height="13" rx="1.5" class="s-soft"/><rect x="24.5" y="14" width="5" height="6" rx="1.5" class="s-teal-dot"/>',
  weekday: '<rect x="1" y="12" width="3" height="8" rx="1.5" class="s-soft"/><rect x="6" y="3" width="3" height="17" rx="1.5" class="s-hot"/><rect x="11" y="11" width="3" height="9" rx="1.5" class="s-soft"/><rect x="16" y="13" width="3" height="7" rx="1.5" class="s-soft"/><rect x="21" y="12" width="3" height="8" rx="1.5" class="s-soft"/><rect x="26" y="14" width="3" height="6" rx="1.5" class="s-soft"/><rect x="31" y="13" width="3" height="7" rx="1.5" class="s-soft"/>',
  flare: '<path d="M0 5 C7 5 10 13 15 14 C21 15 27 9 34 9" class="s-line s-teal"/><path d="M0 16 C8 16 12 15.5 16 15 C21 14 22 4 26 4 C30 4 31 12 34 13" class="s-line"/><circle cx="15" cy="14" r="2.2" class="s-teal-dot"/>',
  lag: '<path d="M0 15 C6 15 9 14.5 13 14 C18 13.5 19 4 23 4 C27 4 28 13 34 14 L34 20 L0 20 Z" class="s-area"/><path d="M0 15 C6 15 9 14.5 13 14 C18 13.5 19 4 23 4 C27 4 28 13 34 14" class="s-line"/><circle cx="13" cy="14" r="2.2" class="s-cause"/>',
  combo: '<line x1="10" x2="10" y1="0" y2="20" class="s-axis"/><rect x="10" y="2" width="6" height="3.6" rx="1.8" class="s-soft"/><rect x="10" y="8.2" width="7.5" height="3.6" rx="1.8" class="s-soft"/><rect x="10" y="14.4" width="22" height="3.6" rx="1.8" class="s-hot"/>',
  together: '<path d="M0 16 C6 15 9 12 14 10 C20 8 26 5 34 3" class="s-line"/><path d="M0 18 C7 17 11 14 16 12.5 C22 11 27 8 34 7" class="s-line s-warm"/>',
  apart: '<path d="M0 4 C7 5 11 8 16 10 C22 12 27 14 34 15" class="s-line"/><path d="M0 17 C7 16 11 13 16 11 C22 9 27 7 34 5" class="s-line s-teal"/>',
  trend: '<path d="M0 6 C5 4 7 8 11 6 C15 4 16 9 19 12 C23 15 27 12 34 14 L34 20 L0 20 Z" class="s-area"/><path d="M0 6 C5 4 7 8 11 6 C15 4 16 9 19 12 C23 15 27 12 34 14" class="s-line"/><line x1="16" x2="16" y1="1" y2="19" class="s-axis"/>',
};

/** One factor: its name, then a bar growing out from the centre line (w is -1..1 of the half width).
    No difference to show yet (only days with it so far): a dot on the line in its role's colour. */
function patRow(a, w) {
  const small = a?.cut ?? (a?.lag ? LAG_WORDS[a.lag] : null);
  const name = h('span', { class: 'pat-name' }, a ? a.name : '', small ? h('small', { class: 'pat-lag' }, small) : null);
  const up = w > 0;
  const bar = h('span', { class: `pat-bar ${up ? 'up' : 'down'}${a?.early ? ' early' : ''}`, style: `--w:${Math.abs(w) * 100}%` },
    a ? h('b', {}, gapWords(a.delta, a.base)) : null);
  if (!a) return h('div', { class: 'pat-row' }, name, h('span', { class: 'pat-track' }, bar));
  const label = `${a.name}${a.cut ? `, ${a.cut}` : ''}: pain ${gapWords(Math.abs(a.delta), a.base).replace('+', '')} ${up ? 'higher' : 'lower'}${a.lag ? `, ${LAG_WORDS[a.lag]}` : ''}${a.early ? ', not sure yet' : ''}`;
  // Stressors and helpers open their own page; stress, sleep and eating have none
  return h(a.href ? 'a' : 'div', { class: 'pat-row', href: a.href, 'aria-label': label }, name, h('span', { class: 'pat-track' }, bar));
}

// ---------- Since you started ----------
// Your first week next to your last, once there are two separate weeks to compare: the plainest proof
// the diary is doing something. Each week's average pain is drawn as a line in the pain colours.

const avgOf = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const POINTS = 16;

function progressCard(today) {
  const entries = R.checkins.all().filter(e => e.painScore != null);
  if (!entries.length) return null;
  const start = entries[0].date;
  const span = daysBetween(start, today) + 1;
  const firstWeek = entries.filter(e => e.date < addDays(start, 7)).map(e => e.painScore);
  const lastWeek = entries.filter(e => e.date > addDays(today, -7)).map(e => e.painScore);
  if (span < 14 || firstWeek.length < 3 || lastWeek.length < 3) return null;
  const before = avgOf(firstWeek), now = avgOf(lastWeek), delta = now - before;
  const colour = painScale();
  const dot = v => { const c = colour(v); return `--dot:${c.light};--dot2:${c.deep}`; };

  // Average pain over even slices of the whole diary, oldest first; empty slices are skipped
  const size = Math.max(7, Math.ceil(span / POINTS));
  const slices = [];
  for (let d = start; d <= today; d = addDays(d, size)) {
    const end = addDays(d, size);
    const xs = entries.filter(e => e.date >= d && e.date < end).map(e => e.painScore);
    if (xs.length) slices.push(avgOf(xs));
  }

  // Flare-ups as everywhere else: check-ins at 5 or more, days in a row as one, plus any logged on their own
  const lastFlare = flareEpisodes(R.checkins.all(), R.flares.all()).at(-1)?.end ?? null;
  const calm = daysBetween(lastFlare && lastFlare > start ? lastFlare : start, today);
  const sessions = R.snapshot().routineCompletions.filter(c => c.completed).reduce((n, c) => n + (c.times ?? 1), 0);
  const same = Math.abs(delta) < 0.1;
  return h('section', { class: 'card glass progress-card' },
    h('div', { class: 'row between' }, h('h2', {}, 'Since you started'),
      h('span', { class: `pill-badge ${same ? '' : delta > 0 ? 'up' : 'down'}` }, same ? 'About the same' : `${delta > 0 ? '↑' : '↓'} ${Math.abs(delta).toFixed(1)} pain`)),
    h('div', { class: 'pg-row' },
      h('div', { class: 'pg-side' }, h('span', { class: 'pg-num', style: dot(before) }, before.toFixed(1)), h('span', { class: 'hint' }, 'First week')),
      progressLine(slices),
      h('div', { class: 'pg-side end' }, h('span', { class: 'pg-num', style: dot(now) }, now.toFixed(1)), h('span', { class: 'hint' }, 'Last 7 days'))),
    h('div', { class: 'progress-stats' },
      h('div', { class: 'mini-stat' }, h('span', { class: 'num' }, String(entries.length)), h('span', { class: 'hint' }, 'Check-ins')),
      h('div', { class: 'mini-stat' }, h('span', { class: 'num' }, String(calm)), h('span', { class: 'hint' }, calm === 1 ? 'Flare-free day' : 'Flare-free days')),
      sessions ? h('div', { class: 'mini-stat' }, h('span', { class: 'num' }, String(sessions)), h('span', { class: 'hint' }, sessions === 1 ? 'Routine done' : 'Routines done')) : null));
}

/** Average pain over time as a small glowing curve, green where it was lowest and red where it was highest. */
function progressLine(values) {
  const W = 120, H = 44, top = 6, bottom = H - 6;
  // Scaled to its own highs and lows so the shape shows; coloured on the diary's scale like everything else
  const { lo, hi } = painRange();
  const min = Math.min(...values) - 0.4, max = Math.max(...values) + 0.4;
  const y = v => bottom - ((v - min) / (max - min)) * (bottom - top);
  const pts = values.map((v, i) => ({ x: values.length === 1 ? W / 2 : 4 + (i / (values.length - 1)) * (W - 8), y: y(v) }));
  const line = smoothPath(pts, top, bottom);
  const id = `pl${++progressId}`;
  const stops = () => PAIN_STOPS.map((c, k) => svgEl('stop', { offset: `${(k / (PAIN_STOPS.length - 1)) * 100}%`, 'stop-color': c }));
  return svgEl('svg', { class: 'progress-line', viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' },
    svgEl('defs', {},
      svgEl('linearGradient', { id: `${id}-c`, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: y(lo), y2: y(hi) }, stops()),
      svgEl('linearGradient', { id: `${id}-f`, x1: 0, y1: 0, x2: 0, y2: 1 },
        svgEl('stop', { offset: '0%', 'stop-color': '#fff', 'stop-opacity': 0.45 }), svgEl('stop', { offset: '100%', 'stop-color': '#fff', 'stop-opacity': 0 })),
      svgEl('mask', { id: `${id}-m`, maskContentUnits: 'objectBoundingBox' }, svgEl('rect', { x: 0, y: 0, width: 1, height: 1, fill: `url(#${id}-f)` }))),
    pts.length > 1 ? svgEl('path', { class: 'pl-area', fill: `url(#${id}-c)`, mask: `url(#${id}-m)`, d: `${line} L${pts.at(-1).x},${H} L${pts[0].x},${H} Z` }) : null,
    svgEl('path', { class: 'pl-line', stroke: `url(#${id}-c)`, d: line }),
    svgEl('circle', { class: 'pl-dot', cx: pts[0].x, cy: pts[0].y, r: 2.6, fill: `url(#${id}-c)` }),
    svgEl('circle', { class: 'pl-dot', cx: pts.at(-1).x, cy: pts.at(-1).y, r: 2.6, fill: `url(#${id}-c)` }));
}
let progressId = 0;

function movementTile() {
  const s = R.settings();
  const { pending } = reminders.status();
  const paused = s.pausedUntil && new Date(s.pausedUntil) > new Date();
  const left = pending ? Math.max(0, Math.ceil((new Date(pending.scheduledFor) - Date.now()) / 60_000)) : null;
  // Outside the nudge hours the next one is hours away: show its time instead of a countdown
  const later = left != null && left > s.reminder.intervalMin;
  // Off until they're switched on and the phone lets them through
  const on = s.reminder.enabled && notesAllowed();

  let eyebrow = 'Move in', big = left == null ? '–' : String(left), unit = 'min', hint = hoursSummary(s.reminder);
  if (!on) { eyebrow = 'Nudges'; big = 'Off'; unit = ''; }
  else if (paused) { eyebrow = 'Move nudges'; big = 'Paused'; unit = ''; hint = `Until ${fmtTime(s.pausedUntil)}`; }
  else if (later) {
    // Not today: the day it's on, so a 9am nudge tomorrow doesn't read as one that's late
    const day = localDate(new Date(pending.scheduledFor)), tomorrow = addDays(localDate(), 1);
    eyebrow = day === localDate() ? 'Next nudge' : day === tomorrow ? 'Tomorrow' : parseDate(day).toLocaleDateString(undefined, { weekday: 'long' });
    big = fmtTime(pending.scheduledFor); unit = '';
  }
  // An hour or more away reads in hours: "2 hr", "1:35 hr"
  else if (left >= 60) { big = left % 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : String(left / 60); unit = 'hr'; }

  // Off, the corner is a switch that turns them on (asking the phone first); on, it's the pencil for the settings
  const toggle = on ? null : h('input', {
    type: 'checkbox', class: 'switch', 'aria-label': 'Move nudges',
    onclick: e => e.stopPropagation(),
    onchange: async e => {
      e.target.disabled = true;
      if (await allowNotes()) { R.setSettings({ reminder: { ...R.settings().reminder, enabled: true } }); reminders.reschedule(); }
      else { e.target.checked = false; toast('Notifications are off. Turn them on in your phone’s settings.'); }
      e.target.disabled = false;
      rerender();
    },
  });
  const open = () => openReminderSheet();
  return h('div', {
    class: `tile static move-tile${on ? '' : ' off'}`, role: 'button', tabindex: 0, 'aria-label': `${eyebrow} ${big} ${unit}. Reminder settings`,
    onclick: open, onkeydown: e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } },
  },
    h('div', { class: 'tile-top' }, h('h2', {}, eyebrow), toggle ?? h('span', { class: 'well action', 'aria-hidden': 'true' }, PENCIL())),
    h('div', {}, h('span', { class: `num${big.length > 4 ? ' small' : ''}` }, big), unit ? h('span', { class: 'unit' }, unit) : null),
    nudgeDay(on ? s.reminder : { ...s.reminder, enabled: false }, pending, paused),
    h('span', { class: 'tile-title link' }, hint));
}

// Whether the phone will show notifications. In the app it's asked of iPhone (and remembered between
// renders); in a browser, the page's own permission
let notesOk = null;
function notesAllowed() {
  if (!isNative) return notificationStatus() === 'granted';
  notificationPermission().then(p => { const ok = p === 'granted'; if (ok !== notesOk) { notesOk = ok; rerender(); } });
  return !!notesOk;
}
async function allowNotes() {
  if (isNative) { notesOk = await requestNotes(); return notesOk; }
  if (notificationStatus() === 'default') await Notification.requestPermission();
  return notificationStatus() === 'granted';
}

const hm = t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; };

/**
 * The nudge hours as a timeline, start to end: a comb of thin ticks with a peak at each nudge, so 9 to 5
 * every 30 minutes is sixteen even peaks. On today, the hours gone by are lit, nudges already
 * sent stand out, and the peaks ahead run from the next one at your interval. Before the hours start,
 * after they end or on a day off, it's the next day with nudges, none lit yet.
 */
function nudgeDay(rule, pending, paused) {
  const now = new Date(), today = localDate(now);
  const minsOf = d => d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  const nowMins = minsOf(now);
  // The day to draw: today while its hours have time left, else the next day that has some
  let day = null, offset = 0;
  for (let k = 0; k < 8 && rule.enabled; k++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k), hours = rule.activeHours?.[d.getDay()];
    if (hours?.on && hm(hours.end) > hm(hours.start) && (k > 0 || nowMins < hm(hours.end))) { day = { date: localDate(d), hours }; offset = k; break; }
  }
  const empty = n => Array.from({ length: n }, () => ({ peak: false, next: false, sent: false, past: false, now: false }));
  if (!day) return h('div', { class: 'ruler nudge-day', role: 'img', 'aria-label': 'No nudges planned' }, empty(41).map(() => h('i')));

  const start = hm(day.hours.start), span = hm(day.hours.end) - start, every = rule.intervalMin;
  // About forty thin ticks, a whole number of them per interval, so the peaks fall evenly at any interval
  // and a long one only spaces them further apart (a very short one on a long day falls to the nearest)
  const per = Math.max(1, Math.round((40 * every) / span));
  const fits = Math.floor((span * per) / every) + 1, n = Math.min(49, fits), step = fits > n ? span / (n - 1) : every / per;
  const ticks = empty(n);
  const timeOf = i => start + i * step;
  const at = mins => Math.min(n - 1, Math.max(0, Math.round((mins - start) / step)));
  const isToday = offset === 0;
  if (isToday) {
    ticks.forEach((t, i) => { t.past = timeOf(i) <= nowMins; });
    if (nowMins >= start) ticks[at(nowMins)].now = true;
    for (const e of R.snapshot().reminderEvents) {
      if (!e.firedAt || localDate(new Date(e.firedAt)) !== today) continue;
      const m = minsOf(new Date(e.firedAt));
      if (m >= start && m <= start + span) Object.assign(ticks[at(m)], { peak: true, sent: true });
    }
  }
  // Ahead: from the next nudge (or the first of the day) at your interval, until the hours end
  const next = pending && !paused ? new Date(pending.scheduledFor) : null;
  const from = next && localDate(next) === day.date ? minsOf(next) : start + every;
  for (let m = from, first = true; m < start + span; m += every, first = false) {
    if (m < start) continue;
    const t = ticks[at(m)];
    t.peak = true;
    if (first && !paused) t.next = true;
  }
  // Whole hours stand a little taller, so the day reads as a clock
  if (step <= 30) ticks.forEach((t, i) => { t.hour = Math.abs(timeOf(i) % 60) < step / 2 || 60 - (timeOf(i) % 60) < step / 2; });
  const sent = ticks.filter(t => t.sent).length;
  const label = isToday
    ? `${sent ? `${sent} ${sent === 1 ? 'nudge' : 'nudges'} so far today. ` : ''}A nudge every ${everyWords(every)} from ${day.hours.start} to ${day.hours.end}`
    : `Nudges every ${everyWords(every)} from ${day.hours.start} to ${day.hours.end}`;
  return h('div', { class: 'ruler nudge-day', role: 'img', 'aria-label': label },
    ticks.map(t => h('i', { class: [t.peak && 'peak', t.hour && 'hour', t.past && 'lit', t.sent && 'sent', t.next && 'next', t.now && 'now'].filter(Boolean).join(' ') })));
}

function routineTile(today) {
  const r = R.routines.onHome();
  if (!r) return h('a', { class: 'tile static', href: '#/routine/new' }, h('h2', {}, 'Routine'), h('span', { class: 'tile-title' }, '+ Create a movement routine'));
  // Never done yet: what it is and how long it takes, not a count for a goal nobody set
  if (!R.routines.lastDoneDate(r.id)) {
    const n = r.items.length, mins = Math.max(5, Math.round(n * 1.5 / 5) * 5);
    const what = `${n} ${n === 1 ? 'move' : 'moves'}, about ${mins} min`;
    return h('a', { class: 'tile static routine-tile intro', href: `#/routine/${r.id}`, 'aria-label': `${R.routineLabel(r)}, ${what}. Open` },
      h('div', { class: 'tile-top' }, h('h2', {}, 'Routine'), h('span', { class: 'well action', 'aria-hidden': 'true' }, '▶')),
      h('span', { class: 'routine-name' }, R.routineLabel(r)),
      h('div', { class: 'move-pips', 'aria-hidden': 'true' }, r.items.slice(0, 8).map(() => h('i'))),
      h('button', {
        type: 'button', class: 'tile-title link routine-swap', 'aria-label': 'Change routine',
        onclick: e => { e.preventDefault(); e.stopPropagation(); pickHomeRoutine(r); },
      }, 'Change routine', h('span', { class: 'swap-chev', 'aria-hidden': 'true' })));
  }
  // A session done more than once (mobility twice in a day) counts each time
  const timesOn = date => R.routines.completionsOn(date, r.id).reduce((n, c) => n + (c.times ?? 1), 0);
  const done = timesOn(today);
  const target = Math.max(1, r.schedule.filter(e => reminderOn(e, today)).length);
  const allDone = done >= target;
  // Play the celebration once, on the first render after finishing a routine
  const celebrate = justFinished.id === r.id;
  if (celebrate) setTimeout(() => { justFinished.id = null; }, 1600);
  return h('a', { class: `tile static routine-tile${allDone ? ' all-done' : ''}${celebrate ? ' celebrate' : ''}`, href: `#/routine/${r.id}`, 'aria-label': `${R.routineLabel(r)}, ${done} of ${target} today. Open` },
    h('div', { class: 'tile-top' }, h('h2', {}, 'Routine'),
      h('span', { class: `well action${allDone ? ' done-mark' : ''}`, 'aria-hidden': 'true' }, allDone ? '✓' : '▶')),
    allDone
      ? h('div', {}, h('span', { class: 'done-title' }, done > 1 ? `Done ${done}× today` : 'Done today'))
      : h('div', {}, h('span', { class: 'num' }, String(done)), h('span', { class: 'unit' }, `/${target} today`)),
    h('div', { class: 'seg-dots', 'aria-hidden': 'true' },
      Array.from({ length: target }, (_, i) => h('i', { class: `${i < done ? 'on' : ''}${celebrate && i === done - 1 ? ' fresh' : ''}` }))),
    // With more than one routine, the name is a button for picking which one shows here
    R.routines.all().length > 1
      ? h('button', {
        type: 'button', class: 'tile-title link routine-swap', 'aria-label': `${R.routineLabel(r)}. Show a different routine here`,
        onclick: e => { e.preventDefault(); e.stopPropagation(); pickHomeRoutine(r); },
      }, R.routineLabel(r), h('span', { class: 'swap-chev', 'aria-hidden': 'true' }))
      : h('span', { class: 'tile-title link' }, R.routineLabel(r)),
    celebrate ? h('span', { class: 'sr-only', role: 'status' }, `${R.routineLabel(r)} done. Logged as a helper.`) : null);
}

/** Which routine the Home card shows: tap one and it swaps in. */
function pickHomeRoutine(current) {
  sheet(close => h('div', { class: 'stack' },
    h('h2', {}, 'Show on Home'),
    h('div', { class: 'pick-list' }, R.routines.all().map(r => h('button', {
      type: 'button', class: `pick-row${r.id === current.id ? ' on' : ''}`, 'aria-pressed': String(r.id === current.id),
      onclick: () => { R.routines.showOnHome(r.id); close(); },
    }, h('span', { class: 'well', 'aria-hidden': 'true' }, R.routineIcon(r)), h('span', { class: 'grow' }, R.routineLabel(r)),
    r.id === current.id ? h('span', { class: 'pick-tick', 'aria-hidden': 'true' }, '✓') : null)),
    // Last: the Routines tab, to add, edit or remove them
    h('button', { type: 'button', class: 'pick-row', onclick: () => { close(); location.hash = '#/routines'; } },
      h('span', { class: 'well', 'aria-hidden': 'true' }, PENCIL()), h('span', { class: 'grow' }, 'Edit routines'),
      h('span', { class: 'pick-go', 'aria-hidden': 'true' }, '›')))));
}

function aiTile() {
  return h('button', { type: 'button', class: 'tile static ai-tile', onclick: openShareSheet },
    h('div', { class: 'ai-text' },
      h('h2', {}, 'Analyse your data with AI'),
      h('span', { class: 'hint' }, 'Share your data with AI to spot trends and see what lines up with your pain.')),
    h('span', { class: 'well action', 'aria-hidden': 'true' }, '✳︎'));
}

/**
 * Sharing the diary with another app, usually an AI chat. Before anything goes, it says exactly what is sent and who receives
 * it, and nothing can be shared until the person agrees. The app sends nothing itself: the share sheet or
 * the clipboard hands it to the app the person picks. Apple Health data stays out unless switched on.
 */
function openShareSheet() {
  if (!R.checkins.all().length) return toast('Check in at least once first');
  const health = healthSwitch();
  const opts = () => ({ health: health?.input.checked });
  const share = h('button', { type: 'button', class: 'btn primary', disabled: true, onclick: async () => { await shareDiary(opts()); closeSheet(); } }, 'Share');
  const copy = h('button', { type: 'button', class: 'btn glass', disabled: true, onclick: async () => { toast((await copyDiary(opts())) ? 'Copied. Paste it into an AI chat.' : 'Couldn’t copy'); closeSheet(); } }, 'Copy as text');
  const agree = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'I agree to share this with the app I choose', onchange: e => { share.disabled = copy.disabled = !e.target.checked; } });
  let closeSheet = () => {};
  sheet(close => {
    closeSheet = close;
    return h('div', { class: 'stack ai-consent' },
      h('h2', {}, 'Share your data'),
      h('div', { class: 'stack tight' },
        h('h3', { class: 'section-label' }, 'What’s sent'),
        h('p', {}, 'Your check-ins (pain, stress, sleep, eating, notes and meals), where it hurt, the stressors, helpers and routines you logged, and your reminders.'),
        health ? h('p', { class: 'muted' }, 'Apple Health steps, sleep and activity only if you switch them on below.') : null),
      h('div', { class: 'stack tight' },
        h('h3', { class: 'section-label' }, 'Where it goes'),
        h('p', {}, 'To the app you pick next, like ChatGPT (OpenAI), Gemini (Google), Notes or Mail, or wherever you paste it. The company behind that app receives it under its own privacy policy. Back Story never sends it anywhere itself.'),
        h('p', { class: 'muted' }, 'An AI’s answers aren’t medical advice.')),
      health?.row,
      h('label', { class: 'row between' }, h('span', {}, 'I agree to share this with the app I choose'), agree),
      share, copy);
  });
}
