// Routines: your list, one page per routine (edit it and log a day's session in the same place),
// and a one-move-at-a-time player that shares the session in progress.
import { h, s as svg, toast, iconButton, confirmSheet, sheet, vibrate } from '../lib/ui.js';
import { progressGroups, moveText, numberLines, stripNumber } from '../lib/progress.js';
import { smoothPath, COOL } from './chart.js';
import * as R from '../lib/repos.js';
import { localDate, dayLabel, parseDate, daysBetween } from '../lib/dates.js';
import { bumpLastNumber, parseReminder, formatReminder } from '../lib/labels.js';
import { checkinDraft } from './checkin.js';
import { MoveFigure, figureTop } from './figure.js';
import { isTimed, formVideoUrl, startIndex } from '../lib/play.js';
import { calmFor } from '../lib/calm.js';
import { formNotes, notesKey, notesFor, notesFromText } from '../lib/form-notes.js';
import { keepAwake, openVideo } from '../lib/native.js';
import { dragHandles } from './sortable.js';
import { libraryRoutine } from '../lib/routine-library.js';
import { readRoutine } from '../lib/routine-import.js';
import { readRoutineFile } from '../lib/routine-files.js';
import { nameForMoves, nameForSplit, nameDays, freshName } from '../lib/routine-name.js';
import { spokenMoves, matchMove, spokenNumber, splitTyped } from '../lib/voice-moves.js';
import { normName } from '../lib/move-names.js';
import { voiceSupported, startDictation } from '../lib/voice.js';

/** Set when a routine is finished, read once by the Today screen to play its celebration. */
export const justFinished = { id: null };

// Redraws the list in place after a tick, so the page doesn't reload (or replay its entrance)
let repaintList = () => {};

export function RoutinesView() {
  const cards = h('div', { class: 'routine-list' });
  repaintList = () => {
    const today = localDate();
    const all = groupsOf(R.routines.all()), tones = tonesFor(all);
    cards.replaceChildren(...all.map((days, i) => {
      const card = days.length > 1 || days[0].group ? groupCard(days, today, tones[i]) : routineCard(days[0], today, tones[i]);
      card.classList.add('drag-row');
      card.dataset.ids = days.map(r => r.id).join(',');
      return card;
    }));
    requestAnimationFrame(() => fitWords(cards));
  };
  repaintList();
  // Hold a card, then drag, to move it; hold and let go for its options
  dragHandles(cards, {
    hold: true, skip: '.done-toggle',
    onReorder: rows => R.routines.reorder(rows.flatMap(r => r.dataset.ids.split(','))),
    onHold: row => routineMenu(row.dataset.ids.split(',').map(R.routines.get)),
  });
  return h('div', { class: 'view' },
    h('header', { class: 'top-bar' }, h('h1', {}, 'Routines')),
    R.routines.all().length ? null : h('p', { class: 'muted' }, 'Add your gym, stretching or calisthenics routines here.'),
    cards,
    // Making one and finding one, side by side as a matching pair
    h('div', { class: 'routine-ctas' },
      h('a', { class: 'btn dashed', href: '#/routine/new' }, '+ New routine'),
      h('a', { class: 'btn glass', href: '#/routines/browse' }, 'Browse routines')));
}

/** A held card's options: show it on Home, or delete it (a group goes with all its variations). */
function routineMenu(list) {
  const name = list[0].group ?? list[0].name;
  const onHome = list.some(r => r.id === R.routines.onHome()?.id);
  sheet(close => h('div', { class: 'stack' },
    h('h2', {}, name),
    onHome
      ? h('p', { class: 'hint' }, 'Showing on Home')
      : h('button', { type: 'button', class: 'btn glass', onclick: () => { R.routines.showOnHome(list[0].id); close(); toast(`${name} is on Home`); } }, 'Show on Home'),
    h('button', {
      type: 'button', class: 'btn danger', onclick: async () => {
        close();
        const more = list.length > 1 ? `Its ${list.length} variations go too. ` : '';
        if (!(await confirmSheet(`Delete ${name}?`, `${more}Past sessions stay in your history.`, 'Delete', { danger: true }))) return;
        list.forEach(r => R.routines.archive(r.id));
        repaintList();
      },
    }, 'Delete routine')));
}

/** Routines in list order, the variations of a group kept together where the group first appears. */
function groupsOf(list) {
  const out = [], seen = new Map();
  for (const r of list) {
    if (!r.group) { out.push([r]); continue; }
    if (!seen.has(r.group)) { seen.set(r.group, []); out.push(seen.get(r.group)); }
    seen.get(r.group).push(r);
  }
  for (const days of seen.values()) days.sort((a, b) => (a.groupOrder ?? 0) - (b.groupOrder ?? 0));
  return out;
}

/**
 * One card for the group: its name opens the first variation; below, a row per variation. Each row
 * opens that variation; the tick sits apart at the far end, so opening one never ticks it by accident.
 */
function groupCard(days, today, tone) {
  const status = doneStatus(days, today);
  const first = `#/routine/${days[0].id}`;
  return h('section', { class: `lib-card glass routine-card group-card tone-${tone}` },
    // The colour panel opens the first variation, as the name does
    letterArt(days[0].group, first),
    h('div', { class: 'lib-text' },
      h('a', { class: 'routine-head', href: first, 'aria-label': `${days[0].group}. Open ${days[0].name}` }, h('strong', {}, days[0].group)),
      status ? h('span', { class: 'lib-meta' }, status) : null,
      h('ul', { class: 'variation-list' }, days.map(r => {
      const done = R.routines.completionsOn(today, r.id).length > 0;
      return h('li', { class: `variation-row${done ? ' done' : ''}` },
        h('a', { class: 'variation-open', href: `#/routine/${r.id}`, 'aria-label': `${R.routineLabel(r)}. Open` },
          h('span', { class: 'variation-name' }, r.name),
          h('span', { class: 'variation-moves' }, r.items.map(it => it.name).join(', '))),
        doneToggle(r, today, done));
      }))));
}

function routineCard(r, today, tone) {
  const status = doneStatus([r], today);
  const done = R.routines.completionsOn(today, r.id).length > 0;
  return h('a', { class: `lib-card glass routine-card tone-${tone}`, href: `#/routine/${r.id}`, 'aria-label': `${r.name}${status ? `, ${status}` : ''}. Open` },
    letterArt(r.name),
    h('div', { class: 'lib-text' },
      h('div', { class: 'routine-head' }, h('strong', {}, r.name), doneToggle(r, today, done)),
      // The moves in a line or two, where the Browse card has its tagline, so every card keeps one height
      h('span', { class: 'lib-tag' }, r.items.map(it => it.name).join(', ')),
      h('span', { class: 'lib-meta' }, [`${r.items.length} move${r.items.length === 1 ? '' : 's'}`, status].filter(Boolean).join(' · '))));
}

/** Drawn like the Browse cards: a wash of colour with the routine's first letter set large. */
// On a card tall enough, the first word is spelled out up the panel instead ("McGill"); see fitWords
const letterArt = (name, href = null) => h(href ? 'a' : 'div', { class: 'lib-art', 'aria-hidden': 'true', ...(href ? { href, tabindex: -1 } : {}) },
  h('span', { class: 'lib-mins' }, (name.trim()[0] ?? '·').toUpperCase()),
  h('span', { class: 'lib-word' }, name.trim().split(/\s+/)[0] ?? ''));
/** Spells out each card's first word where the panel has the height for it, with room to spare. */
const fitWords = list => {
  for (const art of list.querySelectorAll('.lib-art')) {
    const word = art.querySelector('.lib-word');
    art.classList.toggle('wordy', word.textContent.length > 1 && word.offsetHeight + 40 <= art.clientHeight);
  }
};
// Ten clearly different colours, ordered so neighbours in the list stay far apart
const TONES = ['cool', 'warm', 'violet', 'green', 'coral', 'sky', 'gold', 'rose', 'indigo', 'calm'];
export const kindTone = kind => ({ Strength: 'warm', Stretch: 'cool', Mixed: 'violet', Activity: 'green', Mind: 'calm' })[kind] ?? 'cool';
/**
 * A colour for each card, all different while there are colours to go round. A routine from Browse
 * asks for its colour there, one of your own for one picked by its name, so it keeps it from day to day;
 * if an earlier card already has it, it takes the next one free.
 */
function tonesFor(list) {
  const used = new Set();
  return list.map(days => {
    const r = days[0], name = r.group ?? r.name, lib = r.libraryId && libraryRoutine(r.libraryId);
    let i = lib ? TONES.indexOf(kindTone(lib.kind)) : [...name].reduce((n, c) => n + c.charCodeAt(0), 0) % TONES.length;
    for (let k = 0; k < TONES.length && used.has(TONES[i]); k++) i = (i + 1) % TONES.length;
    used.add(TONES[i]);
    return TONES[i];
  });
}

/** "3 × 4 · 10 s hold": a move's target, with its second box when it has one. */
export const doseText = it => [aSide(it.dose), it.extra].filter(Boolean).join(' · ');
/** "3 × 4 each side" reads as "3 × 4 a side": shorter, so it fits its box. Older routines saved the long way. */
const aSide = t => t?.replace(/\beach side\b/g, 'a side');

/** The quick way: a circle that marks the routine done for today (with its usual reps), or undoes it. */
// The list is redrawn on every tick: this is the one that just went on, so only it pops
let justTicked = null;

function doneToggle(r, today, done) {
  const fresh = done && justTicked === r.id;
  if (fresh) justTicked = null;
  return h('button', {
    type: 'button', class: `done-toggle${done ? ' on' : ''}${fresh ? ' fresh' : ''}`, 'aria-pressed': String(done),
    'aria-label': done ? `Unmark ${R.routineLabel(r)} for today` : `Mark ${R.routineLabel(r)} done for today`,
    onclick: e => {
      e.preventDefault(); e.stopPropagation();
      if (done) { R.routines.undo(r.id, today); toast(`${R.routineLabel(r)} unmarked`); }
      else {
        R.routines.logSession(r.id, today, { log: r.items.map(it => ({ name: it.name, did: it.dose || '✓', ...(it.extra ? { extra: it.extra } : {}) })) });
        vibrate(10);
        justTicked = r.id;
        toast(`${R.routineLabel(r)} done`);
      }
      repaintList();
    },
  });
}

const lastDone = id => R.routines.lastDoneDate(id);

/** "Completed 2× today", or "Last done Tuesday", or nothing if it's never been done. */
function doneStatus(routines, today) {
  const times = routines.reduce((n, r) => n + R.routines.completionsOn(today, r.id).reduce((k, c) => k + (c.times ?? 1), 0), 0);
  if (times) return `Completed ${times}× today`;
  const last = routines.map(r => lastDone(r.id)).filter(Boolean).sort().at(-1);
  // "Last done today", "Last done yesterday", "Last done Fri 27 Nov"
  if (!last) return null;
  const when = dayLabel(last);
  return `Last done ${/^(Today|Yesterday)$/.test(when) ? when.toLowerCase() : when}`;
}

// Sessions in progress, by routine and day, shared by the routine page and the player, so reps
// adjusted in one show up in the other. Cleared when the session is saved.
const sessions = new Map();
// How hard you went: 1 (easy) to 3 (all out), in fine steps; the word is the nearest half step
// Whole steps match the check-in's Easy, Moderate and Hard
const EFFORT_WORDS = ['Easy', 'Light', 'Moderate', 'Tough', 'Hard'];
const effortWord = v => EFFORT_WORDS[Math.round((v - 1) * 2)];
const MAX_TIMES = 10;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const timesWord = n => (n === 1 ? 'Once' : n === 2 ? 'Twice' : `${n} times`);
// Mobility and stretching are counted (how many times today); everything else is how hard
const defaultMeasure = name => R.measureOf({ name });

function sessionFor(r, date, fromCheckin) {
  const key = `${r?.id ?? 'new'}|${date}`;
  if (sessions.has(key)) return sessions.get(key);
  // What was typed last time the page was open, unless the routine or the day's session has been saved since
  const kept = draftOf(key);
  const since = x => x?.updatedAt && x.updatedAt > kept.savedAt;
  if (kept && !since(r) && !since(r ? R.routines.sessionOn(r.id, date) : null)) { sessions.set(key, kept); return kept; }
  const logged = r ? R.routines.sessionOn(r.id, date) : null;
  const now = new Map((logged?.log ?? []).map(x => [x.name, x]));
  const before = r ? R.routines.lastEntries(r.id, date) : new Map();
  const draft = fromCheckin && r ? checkinDraft(date) : null;
  // Each box starts with what you did today if logged, else last time, else the target. A move done in
  // sets has a row for each set after the first.
  const s = {
    key, id: r?.id ?? null, date, name: r?.name ?? '', group: r?.group ?? null, schedule: [...(r?.schedule ?? [])], icon: r?.icon ?? null,
    items: (r?.items ?? []).map(it => {
      const today = now.get(it.name), last = before.get(it.name);
      const first = x => x?.sets?.[0] ?? x;
      const pick = (k, plan) => first(today)?.[k] || first(last)?.[k] || plan || '';
      const sets = today?.sets ?? last?.sets ?? (it.sets ? [{}, ...it.sets.map(x => ({ did: x.dose, extra: x.extra, label: x.label }))] : null);
      // extraDose is the routine's own second box (a hold, say), kept apart from what's typed today
      return {
        name: it.name, dose: aSide(it.dose), extraDose: it.extra, done: !!today,
        did: aSide(pick('did', it.dose)), extra: first(today)?.extra ?? first(last)?.extra ?? it.extra ?? '',
        rows: (sets ?? []).slice(1).map(x => ({ did: aSide(x.did ?? x.dose ?? ''), extra: x.extra ?? '', ...(x.label ? { label: x.label } : {}) })),
      };
    }),
    intensity: draft?.intensity.get(r.linkedFactorId) ?? logged?.intensity ?? 2,
    measure: r?.measure ?? defaultMeasure(`${r?.group ?? ''} ${r?.name ?? ''}`),
    times: logged?.times ?? 1,
    // Timed on this day, with the routine page's stopwatch or in the player (today's log only)
    timed: (logged?.log ?? []).filter(x => x.timed && (x.loose || !(r?.items ?? []).some(it => it.name === x.name)))
      .map(x => ({ id: R.uuid(), name: x.name === LOOSE ? '' : x.name, did: x.did })),
    timedMoves: new Set((logged?.log ?? []).filter(x => x.timed && !x.loose).map(x => x.name)),
  };
  sessions.set(key, s);
  return s;
}

// ---------- Kept as you go ----------
// Everything typed on a routine's page or in the player is kept the moment it changes: the routine itself
// (its name, moves and reminders) saves to the routine, and the day's entries wait as a draft, so closing
// the app loses nothing. Done is still what logs the session.
const DRAFT_DAYS = 7;
const drafts = () => R.settings().routineDrafts ?? {};

function draftOf(key) {
  const d = drafts()[key];
  if (!d || daysBetween(d.date, localDate()) > DRAFT_DAYS) return null;
  return { ...structuredClone(d), timedMoves: new Set(d.timedMoves ?? []) };
}

function dropDraft(key) {
  const all = drafts();
  if (!(key in all)) return;
  const { [key]: _, ...rest } = all;
  R.setSettings({ routineDrafts: rest }, { quiet: true });
}

/** Keeps a session as it stands: the routine when it can be saved, and the day's entries as a draft. */
function keep(s) {
  if (!sessions.has(s.key)) return; // already saved with Done, or deleted
  const name = s.name.trim() || (s.group === null && !s.id ? autoName(s) : '');
  const items = s.items.filter(it => it.name.trim());
  const group = s.group?.trim() || null;
  if (name && items.length && (s.group === null || group)) {
    const moves = items.map(templateOf), schedule = [...new Set(s.schedule)].sort();
    const existing = s.id ? R.routines.get(s.id) : null;
    if (!existing && !s.id) {
      // A new routine exists from its first move, so it's in the list even if the page is closed
      const made = R.routines.save(null, { name, items: moves, schedule, measure: s.measure, ...(s.icon ? { icon: s.icon } : {}) });
      const old = s.key;
      sessions.delete(old);
      dropDraft(old);
      s.id = made.id;
      s.key = `${made.id}|${s.date}`;
      sessions.set(s.key, s);
      if (location.hash.startsWith('#/routine/new')) history.replaceState(history.state, '', location.hash.replace('/routine/new', `/routine/${made.id}`));
    } else if (existing) {
      if (existing.group && group && existing.group !== group) R.routines.renameGroup(existing.group, group);
      const changed = existing.name !== name || (existing.group ?? null) !== group || JSON.stringify(existing.items) !== JSON.stringify(moves)
        || existing.schedule.join() !== schedule.join() || (existing.measure ?? null) !== s.measure || (s.icon && existing.icon !== s.icon);
      if (changed) R.routines.save(s.id, { name, group, measure: s.measure, items: moves, schedule, ...(s.icon ? { icon: s.icon } : {}) });
    }
  }
  const { timedMoves, logged, ...rest } = s;
  R.setSettings({ routineDrafts: { ...prune(drafts()), [s.key]: { ...structuredClone(rest), timedMoves: [...(timedMoves ?? [])], savedAt: new Date().toISOString() } } }, { quiet: true });
}
const prune = all => Object.fromEntries(Object.entries(all).filter(([, d]) => daysBetween(d.date, localDate()) <= DRAFT_DAYS));

// Changes are kept a moment after they're made, and straight away when the app is put away
const pending = new Set();
let keepTimer = 0;
export function keepSoon(s) {
  pending.add(s);
  clearTimeout(keepTimer);
  keepTimer = setTimeout(keepNow, 500);
}
function keepNow() {
  clearTimeout(keepTimer);
  for (const s of pending) keep(s);
  pending.clear();
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', keepNow);
  document.addEventListener('visibilitychange', () => { if (document.hidden) keepNow(); });
  window.addEventListener('hashchange', keepNow);
}
/** Keeps a page's session whenever anything on it is typed, ticked or tapped. */
const keepOn = (el, s) => {
  const soon = () => keepSoon(s);
  for (const type of ['input', 'change', 'click', 'pointerup']) el.addEventListener(type, () => setTimeout(soon, 0));
  return el;
};

/**
 * Saves the routine (name, moves, reminders) and, if any move is ticked, that day's session.
 * Returns the routine, or null if it can't be saved yet.
 */
function saveSession(s, { fromCheckin }) {
  // Other variations edited in this visit save too, so switching tabs never loses anything
  const others = s.group ? [...sessions.values()].filter(x => x !== s && x.date === s.date && x.group === s.group && x.id) : [];
  const r = saveOne(s, { markDone: true });
  if (!r) return null;
  const logged = [s, ...others].filter(x => x === s || saveOne(x)).some(x => x.logged);
  toast(logged ? `${R.routineLabel(r)} logged` : 'Routine saved');
  if (fromCheckin) location.hash = `#/checkin?date=${s.date}`;
  else if (logged && s.date === localDate()) { justFinished.id = r.id; location.hash = '#/'; }
  else location.hash = '#/routines';
  return r;
}

/** A new routine left unnamed is named for what's in it ("Push", "Hip and hamstring stretch"), unlike any other. */
function autoName(s) {
  const n = nameForMoves(s.items);
  return n ? freshName(n, R.routines.all().filter(r => r.id !== s.id).map(R.routineLabel)) : '';
}

/** Saves one routine (or variation) and, if any move is ticked, its session. Returns the routine, or null. */
/** markDone: Done on an existing routine's own page logs it as done today, whatever was entered. */
function saveOne(s, { markDone = false } = {}) {
  if (!s.name.trim() && s.group === null && !s.id) s.name = autoName(s);
  const name = s.name.trim();
  const items = s.items.filter(it => it.name.trim());
  if (s.group !== null && !s.group.trim()) { toast('Give the routine a name'); return null; }
  if (!name) { toast(s.group ? 'Give this variation a name' : 'Give the routine a name'); return null; }
  if (!items.length) { toast(s.group ? `Add a move to ${name}` : 'Add at least one move'); return null; }
  const moves = items.map(templateOf);
  const existing = s.id ? R.routines.get(s.id) : null;
  const group = s.group?.trim() || null;
  if (existing?.group && group && existing.group !== group) R.routines.renameGroup(existing.group, group);
  const changed = !existing || existing.name !== name || (existing.group ?? null) !== group || (existing.measure ?? defaultMeasure(`${existing.group ?? ''} ${existing.name}`)) !== s.measure || JSON.stringify(existing.items) !== JSON.stringify(moves)
    || existing.schedule.join() !== [...new Set(s.schedule)].sort().join() || (s.icon && existing.icon !== s.icon);
  const r = changed ? R.routines.save(s.id, { name, group, measure: s.measure, items: moves, schedule: [...new Set(s.schedule)].sort(), ...(s.icon ? { icon: s.icon } : {}) }) : R.routines.get(s.id);
  // Done on a routine's page marks it done; a brand-new routine isn't (making it isn't doing it). Other
  // variations edited on the way only log if something was entered for them.
  const logIt = (markDone && !!s.id) || s.touched || items.some(it => it.done);
  if (logIt) {
    const log = [
      ...items.map(it => ({ name: it.name.trim(), ...logOf(it), ...(isTimedEntry(s, it) ? { timed: true } : {}) })),
      // Timings of the routine's own moves are already in their rows above
      ...looseLog(s),
    ];
    // A check-in in progress saves the tick itself; otherwise the routine is ticked for that day now
    const live = checkinDraft(s.date);
    R.routines.logSession(r.id, s.date, s.measure === 'count' ? { log, times: s.times } : { log, intensity: s.intensity }, { writeLog: !live });
    if (live) { live.selections.set(r.linkedFactorId, 1); live.intensity.set(r.linkedFactorId, s.intensity); }
  }
  sessions.delete(s.key);
  dropDraft(s.key);
  pending.delete(s);
  s.logged = logIt;
  return r;
}

/**
 * A move as the routine keeps it: its target, and its second box (a hold, a weight) when it has one.
 * A second box added for a new move becomes part of it; emptying one takes it away.
 */
const templateOf = it => {
  const extra = it.extraDose !== undefined ? it.extraDose : it.extra?.trim();
  // Sets after the first are part of the routine too, as they were last filled in
  const sets = (it.rows ?? []).map(x => ({ dose: x.did.trim(), ...(x.extra?.trim() ? { extra: x.extra.trim() } : {}), ...(x.label?.trim() ? { label: x.label.trim() } : {}) }));
  return { name: it.name.trim(), dose: it.dose || it.did.trim(), ...(extra ? { extra } : {}), ...(sets.length ? { sets } : {}) };
};

/**
 * What a move logs for the day. In sets, each set is kept ({ did, extra }) and `did` reads them all
 * ("10, 10, 8"), so the history and charts still have one line per move.
 */
function logOf(it) {
  const one = { did: it.did.trim() || '✓', ...(it.extra?.trim() ? { extra: it.extra.trim() } : {}) };
  if (!it.rows?.length) return one;
  const sets = [{ did: it.did.trim(), extra: it.extra?.trim() ?? '' }, ...it.rows.map(x => ({ did: x.did.trim(), extra: x.extra?.trim() ?? '', label: x.label?.trim() ?? '' }))];
  return { ...one, did: sets.map(x => x.did || '✓').join(', '), sets: sets.map(x => ({ did: x.did || '✓', ...(x.extra ? { extra: x.extra } : {}), ...(x.label ? { label: x.label } : {}) })) };
}

/**
 * Lines that have just been filled in somewhere else (a time taken in the player, a recording dropped onto
 * a move), with how long to wait before showing them arrive: the routine page pops them into place.
 */
const arriving = new WeakMap();
// Coming back from the player, the page slides in first
const ARRIVE_MS = 320;
const key = v => v.trim().toLowerCase();

/** Whether a move's time came from a timer, so it's listed under the routine page's stopwatch. */
const isTimedEntry = (s, it) => s.timedMoves?.has(it.name.trim());

// A recording with no name yet is kept under this name, and shown blank
const LOOSE = 'Timed';
/** Today's recordings that aren't (yet) a move's, as they're logged. */
const looseLog = s => (s.timed ?? []).filter(t => t.did?.trim()).map(t => ({ name: t.name.trim() || LOOSE, did: t.did.trim(), timed: true, loose: true }));

/**
 * Saves the day's recordings straight away, so a time is kept the moment it's taken, edited or moved.
 * moved: a move a recording was just dropped onto, saved with it.
 */
function saveRecordings(s, moved = null) {
  s.touched = true;
  if (!s.id) return;
  const before = R.routines.sessionOn(s.id, s.date)?.log ?? [];
  const isMove = name => s.items.some(it => it.name.trim() === name);
  const log = [
    ...before.filter(x => !(x.timed && (x.loose || !isMove(x.name))) && x.name !== moved?.name.trim()),
    ...(moved ? [{ name: moved.name.trim(), ...logOf(moved) }] : []),
    ...looseLog(s),
  ];
  const live = checkinDraft(s.date);
  R.routines.logSession(s.id, s.date, s.measure === 'count' ? { log, times: s.times } : { log, intensity: s.intensity }, { writeLog: !live });
}

/**
 * A timed hold, from the player or the routine page's timer: a move's box takes the time, it's listed with
 * the routine page's timings, and it's saved to the day's session straight away, so it's kept (and on the
 * progress chart) the moment the timer stops, without Finish or Done.
 */
function keepTime(s, name, did) {
  const it = s.items.find(x => x.name.trim().toLowerCase() === name.trim().toLowerCase());
  name = it ? it.name.trim() : name.trim();
  if (it) {
    // Timed again: the earlier time stays, and this one gets a line of its own ("Plank (2)")
    const again = s.timedMoves?.has(name) && it.did?.trim();
    const line = again ? { did, extra: '', timed: true } : it;
    if (again) (it.rows ??= []).push(line); else it.did = did;
    arriving.set(line, ARRIVE_MS);
    it.done = true;
    (s.timedMoves ??= new Set()).add(name);
  } else s.timed = [...(s.timed ?? []).filter(t => t.name !== name), { id: R.uuid(), name, did }];
  s.touched = true;
  if (!s.id) return; // a routine not saved yet keeps the time with the session until it is
  const before = R.routines.sessionOn(s.id, s.date)?.log ?? [];
  const log = [...before.filter(x => x.name !== name), it ? { name, ...logOf(it), timed: true } : { name, did, timed: true }];
  const live = checkinDraft(s.date);
  R.routines.logSession(s.id, s.date, s.measure === 'count' ? { log, times: s.times } : { log, intensity: s.intensity }, { writeLog: !live });
}

/** 0:07, 1:45, 1:02:10 */
export function fmtClock(ms) {
  const t = Math.floor(ms / 1000), hr = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(t % 60).padStart(2, '0');
  return hr ? `${hr}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

const CLOCK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 1.5M10 2.5h4"/></svg>';

/**
 * A small stopwatch under the moves, on the right, for timing anything. Tap to start, tap to stop: the time
 * is kept straight away as a row like a move's, with an optional name, both editable. Hold a row and drag
 * it onto a move to make it that move's (its box if empty, else another set, named by the row's name).
 * Swipe a row left to delete it. The clock lives in the session, so it keeps running while you switch
 * variations or open the player.
 */
function stopwatch(s, ctx, { targetAt, hint, onDrop, onRemove = () => {} }) {
  s.clock ??= { start: null, held: 0 };
  const c = s.clock;
  const el = h('div', { class: 'stopwatch' });
  const list = h('div', { class: 'log-list sw-list' });
  const now = () => c.held + (c.start ? Date.now() - c.start : 0);
  let tick = 0;
  const run = () => { clearInterval(tick); if (c.start) tick = setInterval(() => { const t = el.querySelector('.sw-time'); if (t) t.textContent = fmtClock(now()); }, 250); };
  ctx.onCleanup(() => clearInterval(tick));

  const stop = () => {
    const t = { id: R.uuid(), name: '', did: fmtClock(now()) };
    s.timed = [...(s.timed ?? []), t];
    Object.assign(c, { start: null, held: 0 });
    saveRecordings(s);
    vibrate(8);
    paint(t);
  };

  function paint(fresh = null) {
    let pill;
    if (c.start) {
      pill = h('button', { type: 'button', class: 'sw-pill glass running', 'aria-label': 'Stop the timer', onclick: stop },
        h('span', { class: 'sw-dot', 'aria-hidden': 'true' }), h('span', { class: 'sw-time' }, fmtClock(now())));
    } else {
      pill = h('button', { type: 'button', class: 'sw-pill glass idle', 'aria-label': 'Start a timer', onclick: () => { c.start = Date.now(); vibrate(6); paint(); } },
        h('span', { class: 'sw-icon' }), h('span', {}, 'Timer'));
      pill.querySelector('.sw-icon').innerHTML = CLOCK;
    }
    list.replaceChildren(...(s.timed ?? []).map(t => recording(t, t === fresh)));
    el.replaceChildren(pill, list);
    run();
  }

  /** One recording: its name and its time, both editable, like a move's row */
  function recording(t, fresh) {
    const name = tapEdit(h('input', {
      type: 'text', class: 'log-name', value: t.name, placeholder: 'What was it?', maxlength: 40, 'aria-label': 'What you timed', enterkeyhint: 'done',
      oninput: e => { t.name = e.target.value; }, onchange: () => saveRecordings(s),
      onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
    }));
    const time = tapEdit(h('input', {
      type: 'text', class: 'did-input', value: t.did, inputmode: 'text', enterkeyhint: 'done', 'aria-label': `Time for ${t.name || 'this'}`,
      oninput: e => { t.did = e.target.value; fitWidth(time); }, onchange: () => saveRecordings(s),
      onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
    }));
    requestAnimationFrame(() => fitWidth(time));
    const inner = editOnTap(h('div', { class: 'log-inner' }, h('div', { class: 'log-line' }, name, time)), () => performance.now() < swallowUntil);
    const row = h('div', { class: `log-row sw-row${fresh ? ' fresh' : ''}` },
      h('button', { type: 'button', class: 'log-del', 'aria-label': `Delete ${t.name || 'this time'}`, onclick: () => remove() }, 'Delete'), inner);
    function remove() {
      row.style.height = `${row.offsetHeight}px`;
      row.classList.add('removing');
      requestAnimationFrame(() => { row.style.height = '0px'; });
      const at = s.timed.indexOf(t);
      s.timed = s.timed.filter(x => x !== t);
      saveRecordings(s);
      setTimeout(() => { if (!s.timed.includes(t)) row.remove(); }, 240);
      onRemove(() => { s.timed.splice(Math.min(at, s.timed.length), 0, t); saveRecordings(s); paint(); });
      vibrate(8);
    }
    let swallowUntil = 0;
    gestures(row, inner, {
      onDelete: remove,
      drag: { targetAt, hint, onDrop: target => { s.timed = s.timed.filter(x => x !== t); paint(); return onDrop(t, target); } },
      swallow: ms => { swallowUntil = performance.now() + ms; },
    });
    return row;
  }

  paint();
  return el;
}

const CHART = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l5-5 4 3 8-8"/><path d="M15 7h5v5"/></svg>';

/**
 * How each move has gone over the last dozen sessions, in the routine's order: its name and how much it's
 * changed since the first of them, a small glowing line like Home's chart, and what was done on the chosen
 * day in a column of fixed width, so nothing shifts as the day changes. Each exercise is one row, however
 * it was logged: sets, numbered copies ("Squat (2)") and near spellings ("Squats") are added up (reps and
 * time in all, the heaviest weight). A move whose sets are different exercises opens a line for each. Reps or time are teal, weight is blue, in the line, the day's number and the change alike. A set done only some
 * weeks has points just where it was done, joined by a dotted line across the weeks it wasn't. Touch or
 * drag along any line to choose a day; every row follows. Starts on the latest session.
 */
function progressView(session, past) {
  const shown = past.slice(-12);
  const groups = progressGroups(session.items.map(it => it.name), shown);
  const W = 120, H = 34, pad = 4, n = shown.length;
  const x = i => pad + (n === 1 ? (W - 2 * pad) / 2 : (i * (W - 2 * pad)) / (n - 1));
  let sel = n - 1;
  const open = new Set();
  const el = h('div', { class: 'prog' });

  // Every line sits in the same column, so any one is the ruler (they're redrawn as you drag)
  const choose = e => {
    const ruler = el.querySelector('.prog-chart');
    if (!ruler) return;
    const box = ruler.getBoundingClientRect();
    const f = (e.clientX - box.left) / box.width;
    const i = Math.max(0, Math.min(n - 1, Math.round(((f * W - pad) / (W - 2 * pad)) * (n - 1))));
    if (i !== sel) { sel = i; vibrate(3); paint(); }
  };

  // What a row draws: reps (else time) as its main line, and weight beside it when there is one
  const series = stats => {
    const pick = k => stats.map(t => t?.[k] ?? null);
    const main = stats.some(t => t?.reps != null) ? 'reps' : stats.some(t => t?.secs != null) ? 'secs' : null;
    return { main, values: main ? pick(main) : null, weight: stats.some(t => t?.weight != null) ? pick('weight') : null, unit: stats.find(t => t?.unit)?.unit ?? 'kg' };
  };
  const num = v => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  const amount = (k, v, unit) => (k === 'secs' ? fmtClock(v * 1000) : k === 'reps' ? `${num(v)} reps` : `${num(v)} ${unit}`);

  // Drawn like Home's chart: each line glows, over a fill that fades to nothing at the bottom
  const PAL = { main: COOL[0], weight: COOL[1] };
  // Each chart's glow and fills are named apart from any other on the page
  const prefix = Math.random().toString(36).slice(2, 7);
  let chartId = 0;
  const defsFor = id => svg('defs', {},
    svg('filter', { id: `pg-${id}`, filterUnits: 'userSpaceOnUse', x: -4, y: -4, width: W + 8, height: H + 8 },
      svg('feGaussianBlur', { stdDeviation: 1.6, result: 'b' }), svg('feMerge', {}, svg('feMergeNode', { in: 'b' }), svg('feMergeNode', { in: 'SourceGraphic' }))),
    Object.entries(PAL).map(([k, [top, low]]) => svg('linearGradient', { id: `pf-${k}-${id}`, x1: 0, y1: 0, x2: 0, y2: 1 },
      svg('stop', { offset: '0%', 'stop-color': top, 'stop-opacity': 0.5 }),
      svg('stop', { offset: '60%', 'stop-color': low, 'stop-opacity': 0.16 }),
      svg('stop', { offset: '100%', 'stop-color': low, 'stop-opacity': 0 }))));

  /**
   * One series: a glowing curve through sessions in a row, a dotted line across sessions it skipped, and
   * a point only where a session stands alone (with no curve to show it). Returns [fills, lines].
   */
  function trace(values, kind, id) {
    const pts = values.map((v, i) => (v == null ? null : { i, v })).filter(Boolean);
    if (!pts.length) return [[], []];
    const lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
    const y = v => (hi === lo ? H / 2 : H - pad - ((v - lo) / (hi - lo)) * (H - 2 * pad));
    const xy = pts.map(p => ({ x: x(p.i), y: y(p.v), i: p.i }));
    const runs = [];
    for (const p of xy) { const last = runs.at(-1); if (last?.at(-1).i === p.i - 1) last.push(p); else runs.push([p]); }
    const stroke = PAL[kind][0], fills = [], lines = [];
    if (xy.length > 1) { const d = smoothPath(xy, pad, H - pad); fills.push(svg('path', { class: 'prog-area', fill: `url(#pf-${kind}-${id})`, d: `${d} L${xy.at(-1).x},${H} L${xy[0].x},${H} Z` })); }
    runs.forEach((r, k) => {
      if (r.length > 1) lines.push(svg('path', { class: 'prog-line', stroke, filter: `url(#pg-${id})`, d: smoothPath(r, pad, H - pad) }));
      else if (r[0].i !== sel) lines.push(svg('circle', { class: 'prog-pt', fill: stroke, cx: r[0].x, cy: r[0].y, r: 1.6 }));
      const next = runs[k + 1];
      if (next) lines.push(svg('line', { class: 'prog-line prog-gap', stroke, x1: r.at(-1).x, y1: r.at(-1).y, x2: next[0].x, y2: next[0].y }));
    });
    const here = xy.find(p => p.i === sel);
    if (here) lines.push(svg('circle', { class: 'prog-dot', stroke, cx: here.x, cy: here.y, r: 2.6 }));
    return [fills, lines];
  }

  /** A row: the name (a group's opens its sets), its change, its line, and the chosen day's numbers. */
  function row({ name, stats, entries, sub = false, group = null }) {
    const sr = series(stats);
    // How much it's changed from the first of these sessions to the chosen one
    const change = (values, k) => {
      const first = values?.findIndex(v => v != null) ?? -1, now = values?.[sel];
      if (first < 0 || first >= sel || now == null || now === values[first]) return null;
      const d = now - values[first];
      return h('span', { class: `${k === 'weight' ? 'prog-w' : 'prog-r'}${d > 0 ? ' up' : ' down'}` }, `${d > 0 ? '+' : '−'}${amount(k, Math.abs(d), sr.unit)}`);
    };
    const deltas = [change(sr.values, sr.main), change(sr.weight, 'weight')].filter(Boolean);
    const label = [h('span', { class: 'prog-label' }, name), deltas.length ? h('span', { class: 'prog-delta' }, deltas) : null];
    const head = group
      ? h('button', { type: 'button', class: 'prog-name prog-toggle', 'aria-expanded': String(open.has(name)), onclick: () => group(head) }, h('span', { class: 'prog-chev', 'aria-hidden': 'true' }), h('span', { class: 'prog-text' }, label))
      : h('div', { class: 'prog-name' }, sub ? null : h('span', { class: 'prog-chev blank', 'aria-hidden': 'true' }), h('span', { class: 'prog-text' }, label));
    // Ticked off with nothing to count: a point on each day it was done
    const ticks = !sr.values && !sr.weight ? entries.map(e => (e ? 1 : null)) : null;
    const id = `${prefix}${++chartId}`;
    const drawn = [sr.values && trace(sr.values, 'main', id), sr.weight && trace(sr.weight, 'weight', id), ticks && trace(ticks, 'main', id)].filter(Boolean);
    // A faint line for each session and the floor, as on Home; then the fills, the chosen day, and the lines
    const chart = drawn.some(([f, l]) => f.length || l.length) ? svg('svg', { class: 'prog-chart', viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' },
      defsFor(id),
      shown.map((_, i) => svg('line', { class: 'prog-day', x1: x(i), x2: x(i), y1: 0, y2: H })),
      svg('line', { class: 'prog-base', x1: 0, x2: W, y1: H, y2: H }),
      ...drawn.flatMap(([f]) => f),
      svg('line', { class: 'prog-hair', x1: x(sel), x2: x(sel), y1: 0, y2: H }),
      ...drawn.flatMap(([, l]) => l)) : h('div', { class: 'prog-chart empty' });
    const t = stats[sel], e = entries[sel];
    const val = t && (sr.values?.[sel] != null || sr.weight?.[sel] != null)
      ? [sr.values?.[sel] != null ? h('span', { class: 'prog-r' }, amount(sr.main, sr.values[sel])) : null, sr.weight?.[sel] != null ? h('span', { class: 'prog-w' }, amount('weight', sr.weight[sel], t.unit ?? sr.unit)) : null,
        // Reps added up from several sets say how many, quietly underneath
        t.sets > 1 ? h('span', { class: 'prog-sets' }, `${t.sets} sets`) : null]
      : e ? moveText(e) : '–';
    return h('div', { class: `prog-row${sub ? ' sub' : ''}` }, head, chart, h('span', { class: `prog-val${e ? '' : ' none'}` }, val));
  }

  function paint() {
    const day = shown[sel].date;
    el.replaceChildren(
      h('div', { class: 'prog-head' },
        h('span', {}, parseDate(day).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })),
        h('span', { class: 'hint' }, `${sel + 1} of ${n}`)),
      ...groups.map(g => {
        const many = g.lines.length > 1;
        const wrap = h('div', { class: `prog-group${open.has(g.name) ? ' open' : ''}` });
        const toggle = btn => {
          const on = !open.has(g.name);
          on ? open.add(g.name) : open.delete(g.name);
          wrap.classList.toggle('open', on);
          btn.setAttribute('aria-expanded', String(on));
          vibrate(4);
        };
        wrap.append(row({ name: g.name, stats: g.totals, entries: g.entries, group: many ? toggle : null }));
        if (many) wrap.append(h('div', { class: 'prog-lines' }, h('div', {}, g.lines.map(l => row({ name: l.name, stats: l.at.map(a => a?.stats ?? null), entries: l.at.map(a => a?.entry ?? null), sub: true })))));
        return wrap;
      }));
  }
  // One gesture for the whole view: touch a line, drag along it
  let dragging = false;
  el.addEventListener('pointerdown', e => { if (!e.target.closest('.prog-chart')) return; dragging = true; el.setPointerCapture?.(e.pointerId); choose(e); });
  el.addEventListener('pointermove', e => { if (dragging) choose(e); });
  el.addEventListener('pointerup', () => { dragging = false; });
  el.addEventListener('pointercancel', () => { dragging = false; });
  paint();
  return el;
}

// A play mark in a rounded frame: watch a video
const WATCH = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="4"/><path d="M10.5 9.5v5l4.2-2.5z" fill="currentColor"/></svg>';
// A move's boxes and sets: reps plus up to four more boxes, and up to ten sets
const MAX_BOXES = 5, SEP = ' · ';
const MIC = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="2" width="8" height="12.5" rx="4"/><path d="M4.5 11a7.5 7.5 0 0 0 15 0M12 18.5V22"/></svg>';
const REPEAT = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>';
// Plus and minus drawn on the repeat icon's grid, so they match it in size and weight
const PLUS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 4.5v15M4.5 12h15"/></svg>';
const MINUS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4.5 12h15"/></svg>';
const withIcon = (el, svgText) => { el.innerHTML = svgText; return el; };
const PLAY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg>';
const UNDO = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
const INFO = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11.2v5"/><circle cx="12" cy="7.9" r="1.15" fill="currentColor" stroke="none"/></svg>';
// Emoji offered when changing a routine's own; any other can be typed in the box after them
/**
 * One page per routine: tap the title to rename it, set reps by typing or swiping the box (+ adds a
 * second box, for weight or a note), hold a row to drag it, swipe a row left to delete it, set how hard
 * you went and the reminders, then Done (which logs the day if you entered anything). ▶ plays it one move at a time.
 */
export function RoutineView(ctx) {
  const r = ctx.args[0] && ctx.args[0] !== 'new' ? R.routines.get(ctx.args[0]) : null;
  if (ctx.args[0] && ctx.args[0] !== 'new' && !r) return h('div', { class: 'view' }, h('p', {}, 'Routine not found.'), h('a', { href: '#/routines' }, 'Routines'));
  const date = ctx.params.get('date') || localDate();
  const fromCheckin = ctx.params.get('from') === 'checkin';
  const s = sessionFor(r, date, fromCheckin);
  if (!s.items.length) s.items.push({ name: '', dose: '', did: '', done: false });
  const stay = `date=${date}${fromCheckin ? '&from=checkin' : ''}`;
  // The screen stays on on a routine, timers running or not, so the phone doesn't lock mid-set
  ctx.onCleanup(keepAwake());

  // The title is the routine's name, or the group's when it has days
  const title = h('input', {
    type: 'text', class: 'title-input routine-title', value: s.group ?? s.name, placeholder: 'Routine name', 'aria-label': 'Routine name', maxlength: 60,
    oninput: e => { if (s.group !== null) s.group = e.target.value; else s.name = e.target.value; },
    onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
  });

  // Variations: a tab for each (this one's name is editable), and + to add one
  function variationTabs() {
    const add = h('button', {
      type: 'button', class: `chip add day-add${s.group === null ? '' : ' round'}`, 'aria-label': 'Add a variation', onclick: () => {
        if (!s.id && !saveDraftRoutine()) return;
        if (s.group === null) { s.group = s.name.trim(); s.name = 'A'; }
        R.routines.save(s.id, { group: s.group.trim(), name: s.name.trim() || 'A', groupOrder: R.routines.get(s.id).groupOrder ?? 0 });
        const next = R.routines.addVariation(s.id);
        location.replace(`#/routine/${next.id}?${stay}&rename=1`);
      },
    }, s.group === null ? '+ Add a variation' : '+');
    if (s.group === null) return h('div', { class: 'day-tabs' }, add);
    const nameBox = h('input', {
      type: 'text', class: 'chip day-tab on', value: s.name, size: Math.max(2, s.name.length), 'aria-label': 'Variation name', maxlength: 40,
      oninput: e => { s.name = e.target.value; e.target.size = Math.max(2, e.target.value.length); },
      onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
    });
    // A new variation opens with its name selected, ready to type over
    if (ctx.params.get('rename')) setTimeout(() => { nameBox.focus(); nameBox.select(); }, 80);
    return h('div', { class: 'day-tabs', role: 'tablist' },
      R.routines.group(R.routines.get(s.id)).map(d => d.id === s.id ? nameBox
        : h('a', { class: 'chip glass day-tab', role: 'tab', href: `#/routine/${d.id}?${stay}`, onclick: e => { e.preventDefault(); location.replace(e.currentTarget.getAttribute('href')); } }, sessions.get(`${d.id}|${date}`)?.name ?? d.name)),
      add);
  }

  const list = h('div', { class: 'log-list' });
  const rowItem = new Map();
  // Each thing deleted here can be brought back, the latest first; the undo button shows while there's any
  const undos = [];
  const undoBtn = h('button', {
    type: 'button', class: 'icon-btn undo-btn', 'aria-label': 'Undo delete', title: 'Undo', hidden: true,
    onclick: () => { undos.pop()?.(); undoBtn.hidden = !undos.length; vibrate(6); },
  });
  undoBtn.innerHTML = UNDO;
  const deleted = restore => { undos.push(restore); undoBtn.hidden = false; };
  let openRow = null; // the row swiped open to show Delete
  const closeOpen = () => { if (openRow) { openRow.slide(0); openRow = null; } };

  function moveRow(it) {
    const name = tapEdit(h('input', {
      type: 'text', class: 'log-name', value: it.name, placeholder: 'Move', 'aria-label': 'Move name', enterkeyhint: 'next',
      oninput: e => { it.name = e.target.value; paintActions(); },
      onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
    }));
    // Boxes: reps, then up to four more (weight, a hold, a note…), in the same columns on every set. A
    // move done in sets has a line for each set after the first, under its name. When the boxes need more
    // room than beside the name, every line of the move puts them on a line of their own, under its name.
    const cells = x => (x.extra ? x.extra.split(SEP) : []);
    const store = (x, arr) => { const a = [...arr]; while (a.length && !a.at(-1)?.trim()) a.pop(); x.extra = a.join(SEP); };
    const lines = () => [it, ...(it.rows ??= [])];
    let cols = Math.max(0, ...lines().map(x => cells(x).length));
    const scrollers = [];
    let syncing = false;
    const fitAll = () => requestAnimationFrame(() => {
      const byCol = new Map();
      for (const sc of scrollers) [...sc.children].forEach((el, k) => { fitWidth(el); byCol.set(k, [...(byCol.get(k) ?? []), el]); });
      // Each column as wide as its widest box, so sets line up
      let need = 0;
      for (const els of byCol.values()) { const w = Math.max(...els.map(el => parseFloat(el.style.width) || 0)); for (const el of els) el.style.width = `${w}px`; need += w + 8; }
      // Beside the name the boxes get at most 60% of the row; past that, all of the move's lines stack
      const width = main.clientWidth;
      // While typing in one of its boxes a move stays as it is, so the line doesn't jump under the finger
      const typing = row.contains(document.activeElement) && document.activeElement.classList.contains('did-input');
      if (width && !(typing && row.classList.contains('stacked'))) row.classList.toggle('stacked', need - 8 > width * 0.6);
      scrollers.forEach(edges);
    });
    const edges = sc => {
      sc.classList.toggle('more-left', sc.scrollLeft > 2);
      sc.classList.toggle('more-right', sc.scrollLeft + sc.clientWidth < sc.scrollWidth - 2);
    };
    const onScroll = e => {
      edges(e.target);
      if (syncing) return;
      syncing = true;
      for (const sc of scrollers) if (sc !== e.target) { sc.scrollLeft = e.target.scrollLeft; edges(sc); }
      syncing = false;
    };
    const focusNext = from => {
      const all = [...row.querySelectorAll('.log-fields .did-input:not(.extra-input)')];
      const next = all[all.indexOf(from) + 1] ?? row.nextElementSibling?.querySelector('.did-input');
      next ? next.focus() : from.blur();
    };
    function fields(x, i) {
      const did = h('input', {
        type: 'text', class: 'did-input', value: x.did ?? '', inputmode: 'text', enterkeyhint: 'next', placeholder: 'Reps',
        'aria-label': i ? `Set ${i + 1} of ${it.name}` : `Reps: ${it.name}`,
        oninput: e => { x.did = e.target.value; s.touched = true; fitAll(); },
        onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); focusNext(did); } },
      });
      scrubNumber(did, () => it.dose || '0', () => { s.touched = true; markAt(it); fitAll(); });
      const extras = Array.from({ length: cols }, (_, k) => h('input', {
        type: 'text', class: 'did-input extra-input', value: cells(x)[k] ?? '', placeholder: '…', enterkeyhint: 'done',
        'aria-label': `Box ${k + 2} for ${it.name}${i ? `, set ${i + 1}` : ''}, like weight or a note`,
        oninput: e => { const a = cells(x); while (a.length <= k) a.push(''); a[k] = e.target.value; store(x, a); s.touched = true; fitAll(); },
        onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
        // A note is kept short in its box, and opens out to its full width while it's being typed in
        onfocus: fitAll,
        onblur: () => { fitAll(); setTimeout(() => dropEmpty(k), 0); },
      }));
      const sc = h('div', { class: 'log-fields', onscroll: onScroll }, did, ...extras);
      scrollers.push(sc);
      return sc;
    }
    // A box emptied on every set (and not being typed in) goes; the routine keeps the boxes that are left
    function dropEmpty(k) {
      if (k >= cols || lines().some(x => cells(x)[k]?.trim()) || row.contains(document.activeElement) && document.activeElement.classList.contains('extra-input')) return;
      for (const x of lines()) { const a = cells(x); a.splice(k, 1); store(x, a); }
      cols--;
      it.extraDose = undefined;
      paintMove();
    }

    const repeatBtn = h('button', {
      type: 'button', class: 'extra-add sets-add', 'aria-label': `Add a set of ${it.name || 'this move'}`, title: 'Add a set',
      onclick: () => {
        // "3 × 8" becomes three sets of 8. After that a new set starts as a copy of the last, so it's
        // one tap for the same again
        const split = !it.rows.length && /^\s*(\d+)\s*[×x*]\s*(.+)$/i.exec(it.did ?? '');
        if (split && Number(split[1]) > 1) {
          it.did = it.dose = split[2].trim();
          for (let k = 1; k < Number(split[1]); k++) it.rows.push({ did: it.did, extra: it.extra ?? '' });
        } else {
          const last = lines().at(-1);
          it.rows.push({ did: last.did ?? '', extra: last.extra ?? '' });
        }
        s.touched = true;
        vibrate(6);
        paintMove();
      },
    });
    repeatBtn.innerHTML = REPEAT;
    const plus = h('button', {
      type: 'button', class: 'extra-add', 'aria-label': `Add another box for ${it.name || 'this move'}`, title: 'Add a box',
      onclick: () => { cols++; it.extraDose = undefined; paintMove(); main.querySelectorAll('.extra-input')[cols - 1]?.focus(); },
    });
    plus.innerHTML = PLUS;
    const main = h('div', { class: 'log-line' });
    // Each set is named by its wording, numbered from the second time that wording comes up in the move:
    // "Plank", "Side plank", "Plank (2)". A set on the move's own name follows it when it's renamed
    const lineName = j => numberLines([it.name.trim() || 'Set', ...it.rows.map(x => (x.label?.trim() ? stripNumber(x.label.trim()) : it.name.trim() || 'Set'))])[j + 1];
    const renumber = () => setLines.querySelectorAll('.set-label').forEach((el, j) => { if (el !== document.activeElement) el.value = lineName(j); });
    function setLabel(x, j) {
      const input = tapEdit(h('input', {
        type: 'text', class: 'log-gap set-label', value: lineName(j), 'aria-label': `Name of set ${j + 2}`, maxlength: 40,
        oninput: e => {
          const v = stripNumber(e.target.value.trim());
          // The move's own name, or cleared: it follows the move again
          x.label = v && key(v) !== key(it.name) ? v : undefined;
          s.touched = true;
          renumber();
        },
        onblur: () => { input.value = lineName(j); renumber(); },
        onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
      }));
      return input;
    }
    const setLines = h('div', { class: 'log-sets' });
    name.addEventListener('input', renumber);
    function paintMove() {
      scrollers.length = 0;
      plus.hidden = cols >= MAX_BOXES - 1;
      main.replaceChildren(name, h('span', { class: 'log-tools' }, repeatBtn, plus), fields(it, 0));
      setLines.replaceChildren(...it.rows.map((x, j) => carrySet(x, h('div', { class: 'log-line log-set' },
        // Each set is named, lighter than the move: "Push-ups (2)", "(3)" and so on until it's renamed (a
        // different variation that time, or a recording dropped in from the timer)
        setLabel(x, j),
        h('span', { class: 'log-tools' },
          // Drawn like the repeat and + beside it, so they sit at one size
          withIcon(h('button', {
            type: 'button', class: 'extra-add set-remove', 'aria-label': `Remove set ${j + 2} of ${it.name}`, title: 'Remove this set',
            onclick: () => {
              const [x2] = it.rows.splice(j, 1);
              s.touched = true; vibrate(6); paintMove();
              deleted(() => { it.rows.splice(Math.min(j, it.rows.length), 0, x2); s.touched = true; paint(); });
            },
          }), MINUS),
          h('span', { class: 'extra-add ghost', 'aria-hidden': 'true' })),
        fields(x, j + 1)))));
      arrive(it, main);
      it.rows.forEach((x, j) => arrive(x, setLines.children[j]));
      fitAll();
    }
    // Hold a set to carry it out of the move: onto another move, or between moves to be a move of its own
    function carrySet(x, line) {
      holdToCarry(line, {
        skip: '.did-input, .extra-add, .log-fields, input:not([readonly])',
        targetAt: (px, py) => dropAt(px, py, it), hint: showDrop,
        onLift: () => { closeOpen(); list.classList.add('dragging'); },
        onEnd: () => list.classList.remove('dragging'),
        swallow: ms => { swallowUntil = performance.now() + ms; },
        onDrop: t => {
          const from = it.rows.indexOf(x);
          // Moved within its own move: just a new place among the sets
          if (t.slot != null) {
            const to = t.slot > from ? t.slot - 1 : t.slot;
            if (to === from) return null;
            it.rows.splice(from, 1);
            it.rows.splice(to, 0, x);
            arriving.set(x, 0);
            s.touched = true;
            paint();
            return rowsNow().find(el => rowItem.get(el) === it)?.querySelectorAll('.log-set')[to];
          }
          it.rows.splice(from, 1);
          const base = x.label?.trim() ? stripNumber(x.label.trim()) : it.name.trim();
          return placeLine({ did: x.did ?? '', extra: x.extra ?? '' }, base, t);
        },
      });
      return line;
    }
    paintMove();

    const inner = editOnTap(h('div', { class: 'log-inner' }, main, setLines));
    const del = h('button', { type: 'button', class: 'log-del', 'aria-label': `Delete ${it.name || 'move'}`, onclick: () => remove() }, 'Delete');
    const row = h('div', { class: `log-row${it.at ? ' current' : ''}` }, del, inner);
    rowItem.set(row, it);
    // Typing in a move, or adding or taking away a set, makes it the one you're on
    row.addEventListener('input', () => markAt(it));
    row.addEventListener('click', e => { if (e.target.closest('.extra-add')) markAt(it); });
    // Hold the move to carry it, sets and all: into a gap to put it there, or onto another move to join it
    holdToCarry(inner, {
      skip: '.did-input, .extra-add, .log-fields, input:not([readonly])',
      targetAt: (px, py) => dropAt(px, py, it, true), hint: showDrop,
      onLift: () => { closeOpen(); list.classList.add('dragging'); },
      onEnd: () => list.classList.remove('dragging'),
      swallow: ms => { swallowUntil = performance.now() + ms; },
      onDrop: t => {
        if (t.it) return joinMove(it, t.it);
        const from = s.items.indexOf(it), to = t.gap > from ? t.gap - 1 : t.gap;
        s.items.splice(from, 1);
        s.items.splice(to, 0, it);
        s.touched = true;
        paint();
        vibrate(6);
        return rowsNow().find(el => rowItem.get(el) === it)?.querySelector('.log-inner');
      },
    });

    async function remove() {
      // A move with sets or several boxes filled in asks first; a bare one just goes
      const filled = lines().reduce((n, x) => n + (x.did?.trim() ? 1 : 0) + cells(x).filter(c => c.trim()).length, 0);
      if (it.rows?.length || filled >= 3) {
        const body = it.rows?.length ? `Its ${it.rows.length + 1} sets will go too.` : 'What you entered for it will go too.';
        if (!(await confirmSheet(`Delete ${it.name.trim() || 'this move'}?`, body, 'Delete', { danger: true }))) { closeOpen(); return; }
      }
      row.style.height = `${row.offsetHeight}px`;
      row.classList.add('removing');
      requestAnimationFrame(() => { row.style.height = '0px'; });
      const at = s.items.indexOf(it);
      s.items.splice(at, 1);
      openRow = null;
      setTimeout(() => { if (!s.items.includes(it)) row.remove(); paintActions(); }, 240);
      deleted(() => { s.items.splice(Math.min(at, s.items.length), 0, it); s.touched = true; paint(); paintActions(); });
      vibrate(8);
    }

    // Swipe left to reveal Delete; a short swipe springs back
    let sw = null;
    row.slide = x => { inner.style.transform = x ? `translateX(${x}px)` : ''; row.classList.toggle('open', x < 0); };
    let swallowUntil = 0;
    inner.addEventListener('pointerdown', e => {
      if (e.target.closest('.did-input, .extra-add, .log-fields') || e.button > 0) return;
      sw = { x: e.clientX, y: e.clientY, base: openRow === row ? -84 : 0, on: false };
    });
    inner.addEventListener('pointermove', e => {
      if (!sw || list.classList.contains('dragging')) return;
      if (!e.buttons) { sw = null; return; }
      const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
      if (!sw.on) {
        if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        sw.on = true;
        if (openRow && openRow !== row) closeOpen();
        row.classList.add('swiping');
      }
      row.slide(Math.max(-110, Math.min(0, sw.base + dx)));
    });
    const endSwipe = e => {
      if (!sw) return;
      const wasSwipe = sw.on;
      const x = sw.base + (e.clientX - sw.x);
      sw = null;
      row.classList.remove('swiping');
      if (!wasSwipe) return;
      if (x < -42) { row.slide(-84); openRow = row; } else { row.slide(0); if (openRow === row) openRow = null; }
      swallowUntil = performance.now() + 350; // a swipe isn't a tap on the name
    };
    inner.addEventListener('click', e => { if (performance.now() < swallowUntil) { e.stopPropagation(); e.preventDefault(); } }, true);
    inner.addEventListener('pointerup', endSwipe);
    inner.addEventListener('pointercancel', endSwipe);
    return row;
  }

  // The move last changed is lit a shade lighter, so you can see where you're up to
  function markAt(it) {
    if (it.at) return;
    for (const x of s.items) delete x.at;
    it.at = true;
    for (const el of rowsNow()) el.classList.toggle('current', rowItem.get(el) === it);
  }

  const paint = () => {
    list.replaceChildren(...s.items.map(moveRow));
    // Something that's just arrived (a time from the player) is brought into view as it pops in
    const fresh = list.querySelector('.pop-in');
    const wait = parseFloat(fresh?.style.getPropertyValue('--pop-delay')) || 0;
    if (wait) setTimeout(() => { fresh.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); vibrate(8); }, wait);
  };
  // What a carried line (a recording, or a set taken out of its move) would land on: a move it's over,
  // or the gap between two moves (near a row's top or bottom edge), where it becomes a move of its own.
  // Over its own move, a set goes to a new place among the move's other sets.
  const rowsNow = () => [...list.children].filter(el => rowItem.has(el));
  // A whole move (whole) has nowhere new to go over itself or the gaps either side of it
  function dropAt(x, y, from = null, whole = false) {
    const box = list.getBoundingClientRect();
    if (x < box.left - 24 || x > box.right + 24 || y < box.top - 32 || y > box.bottom + 44) return null;
    const rows = rowsNow();
    const own = whole ? rows.findIndex(el => rowItem.get(el) === from) : -1;
    const gap = (i, at) => (own >= 0 && (i === own || i === own + 1) ? null : { gap: i, y: at });
    for (const [i, el] of rows.entries()) {
      const r = el.getBoundingClientRect(), edge = Math.min(16, r.height * 0.3);
      if (y < r.top + edge) return gap(i, r.top);
      if (y > r.bottom - edge) continue;
      const it = rowItem.get(el);
      if (it === from) return whole ? null : slotIn(el, y);
      return it.name.trim() ? { el, it } : null;
    }
    return gap(rows.length, rows.length ? rows.at(-1).getBoundingClientRect().bottom : box.top);
  }
  // Where among a move's sets the finger is: before the first set whose middle it's above, else last
  function slotIn(el, y) {
    const sets = [...el.querySelectorAll('.log-set')];
    const i = sets.findIndex(x => { const r = x.getBoundingClientRect(); return y < r.top + r.height / 2; });
    const at = i < 0 ? sets.at(-1).getBoundingClientRect().bottom + 3 : sets[i].getBoundingClientRect().top - 3;
    return { slot: i < 0 ? sets.length : i, y: at };
  }
  // The move it would land on lights up; a gap shows as a glowing line
  const gapLine = h('div', { class: 'drop-line', 'aria-hidden': 'true' });
  ctx.onCleanup(() => gapLine.remove());
  function showDrop(t) {
    for (const el of rowsNow()) el.classList.toggle('drop-target', el === t?.el);
    if (t?.y == null) { gapLine.classList.remove('on'); return; }
    if (!gapLine.isConnected) document.body.append(gapLine);
    const box = list.getBoundingClientRect();
    Object.assign(gapLine.style, { left: `${box.left}px`, width: `${box.width}px`, transform: `translateY(${t.y - 1}px)` });
    gapLine.classList.add('on');
  }
  /**
   * Puts a carried line where it was dropped: on a move, its box if that's empty, else a set of its own
   * (named by its wording, so a second "Plank" reads "Plank (2)"); in a gap, a new move. Returns the line
   * it became, for the carried copy to land on.
   */
  function placeLine(x, base, t) {
    let line, it = t.it;
    if (it) {
      if (!it.did.trim() && !it.rows?.length) { it.did = x.did; if (x.extra) it.extra = x.extra; line = it; }
      else { line = { did: x.did, extra: x.extra ?? '', ...(base && key(base) !== key(it.name) ? { label: base } : {}) }; (it.rows ??= []).push(line); }
    } else {
      it = line = { name: base, dose: x.did, did: x.did, extra: x.extra ?? '', done: true, rows: [] };
      s.items.splice(t.gap, 0, it);
    }
    it.done = true;
    s.touched = true;
    arriving.set(line, 0);
    paint();
    paintActions();
    const row = rowsNow().find(el => rowItem.get(el) === it);
    // A new move with no name yet is ready to be named
    if (line === it && t.gap != null) row?.classList.add('pop-in-row');
    if (!it.name.trim()) unlock(row?.querySelector('.log-name'));
    return line === it ? row?.querySelector('.log-line') : row?.querySelector('.log-set:last-child');
  }
  /**
   * A move dropped onto another joins it: each of its sets becomes a set there, named for what it was, so
   * "Side plank" dropped on "Curl-up" reads Curl-up, then Side plank. Dragging a set out undoes it.
   */
  function joinMove(from, to) {
    const name = from.name.trim();
    const add = [from, ...(from.rows ?? [])].map(x => {
      const base = x !== from && x.label?.trim() ? stripNumber(x.label.trim()) : name;
      return { did: x.did ?? '', extra: x.extra ?? '', ...(base && key(base) !== key(to.name) ? { label: base } : {}) };
    });
    s.items.splice(s.items.indexOf(from), 1);
    (to.rows ??= []).push(...add);
    add.forEach((line, i) => arriving.set(line, i * 40));
    if (from.done) to.done = true;
    if (name && s.timedMoves?.has(name) && to.name.trim()) s.timedMoves.add(to.name.trim());
    s.touched = true;
    paint();
    paintActions();
    return rowsNow().find(el => rowItem.get(el) === to)?.querySelector('.log-set:last-child');
  }
  // A recording dropped from the timer: kept with the day's session straight away
  function dropRecording(t, target) {
    const base = stripNumber(t.name.trim());
    const landed = placeLine({ did: t.did }, base, target);
    const it = target.it ?? s.items[target.gap];
    if (it.name.trim()) { (s.timedMoves ??= new Set()).add(it.name.trim()); saveRecordings(s, it); } else saveRecordings(s);
    return landed;
  }
  paint();
  const closeOnTapAway = e => { if (openRow && !openRow.contains(e.target)) closeOpen(); };
  document.addEventListener('pointerdown', closeOnTapAway, { capture: true });
  ctx.onCleanup(() => document.removeEventListener('pointerdown', closeOnTapAway, { capture: true }));

  // Adding a move: its name, then how many; Enter goes from one to the other, then adds it
  const addName = h('input', {
    type: 'text', class: 'log-add-input', placeholder: '+ Add a move', 'aria-label': 'New move', enterkeyhint: 'next',
    onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); splitName(); addReps.focus(); } },
  });
  const addReps = h('input', {
    type: 'text', class: 'did-input log-add-reps', placeholder: '', 'aria-label': 'Reps, weight or time for the new move', enterkeyhint: 'done',
    onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); commitAdd(); addName.focus(); } },
  });
  // Say moves as you do them ("20 Bulgarian split squats", "10 more push ups"): a new one gets a row, one
  // already here gets its box filled, or another set
  const voice = voiceSupported ? micButton({ label: 'Say what you did', onSaid: heard, onListen: on => { addName.placeholder = on ? 'Listening…' : '+ Add a move'; } }) : null;
  const add = h('div', { class: 'log-add-row' }, addName, voice, addReps);
  function heard(text) {
    const said = spokenMoves(text);
    if (!said.length) return;
    const touched = [];
    for (const m of said) {
      const it = matchMove(s.items.filter(x => x.name.trim()), m.name);
      if (it) {
        const fresh = !it.done && !it.rows?.length && (!it.did.trim() || it.did === it.dose);
        if (fresh || !it.did.trim()) { it.did = m.did || it.did; if (m.extra) it.extra = m.extra; }
        // Said as part of a move's name ("plank" for "Plank + side plank"): the set is named for what was said
        else {
          const part = normName(m.name).replace(/ /g, '') !== normName(it.name).replace(/ /g, '');
          (it.rows ??= []).push({ did: m.did || '✓', extra: m.extra ?? '', ...(part ? { label: m.name } : {}) });
        }
        it.done = true;
        touched.push(it);
      } else {
        // The first empty row (a new routine starts with one) takes it before a new one is added
        const blank = s.items.find(x => !x.name.trim());
        const item = blank ?? { name: '', dose: '', did: '', done: false };
        Object.assign(item, { name: m.name, dose: m.did, did: m.did, done: true, ...(m.extra ? { extra: m.extra } : {}) });
        if (!blank) s.items.push(item);
        touched.push(item);
      }
    }
    s.touched = true;
    vibrate(8);
    paint();
    paintActions();
    // What changed glows for a moment
    for (const [row, it] of rowItem) if (touched.includes(it) && row.isConnected) row.classList.add('heard');
  }
  ctx.onCleanup(() => voice?.stop());
  // Leaving the pair (not moving between its two boxes) adds what's there
  add.addEventListener('focusout', e => { if (!add.contains(e.relatedTarget)) commitAdd(); });
  // "10 push ups" typed or dictated into the name: the number goes in the box and the name keeps the move
  const splitName = () => {
    const x = !addReps.value.trim() && splitTyped(addName.value);
    if (x) { addName.value = x.name; addReps.value = x.did; }
  };
  addName.addEventListener('change', splitName);
  function commitAdd() {
    splitName();
    const name = addName.value.trim();
    if (!name) return;
    const dose = addReps.value.trim();
    const it = { name, dose, did: dose, done: false };
    s.items.push(it);
    list.append(moveRow(it));
    addName.value = ''; addReps.value = '';
    paintActions();
  }

  // How it went: how hard (Easy to Hard), or how many times today, whichever this routine measures
  const word = h('span', { class: 'effort-word' });
  const field = h('div', { class: 'effort-field' });
  const counted = () => s.measure === 'count';
  const wordFor = v => (counted() ? timesWord(Math.round(v)) : effortWord(v));
  const value = () => (counted() ? s.times : s.intensity);
  const range = h('input', {
    type: 'range', class: 'effort-range', step: 0.01,
    oninput: e => {
      const before = wordFor(value());
      const v = Number(e.target.value);
      if (counted()) s.times = Math.round(v); else s.intensity = Math.round(v * 10) / 10;
      paintHow(v);
      if (wordFor(value()) !== before) vibrate(4); // a tick as the word changes, not on every pixel
    },
  });
  // The fill follows the finger exactly; effort runs green to red, a count stays teal
  const paintHow = (v = value()) => {
    const [lo, hi] = counted() ? [1, MAX_TIMES] : [1, 3];
    const f = (v - lo) / (hi - lo);
    word.textContent = wordFor(v);
    range.setAttribute('aria-valuetext', wordFor(v));
    range.setAttribute('aria-label', counted() ? 'How many times?' : 'How hard did you go?');
    range.style.setProperty('--pct', `${f * 100}%`);
    field.classList.toggle('counted', counted());
    field.style.setProperty('--h', String(counted() ? 168 : Math.round(f < 0.5 ? 135 - 87 * f * 2 : 48 - 46 * (f - 0.5) * 2)));
  };
  // What the slider measures, with a swap button beside it to switch between intensity and a count
  const question = h('span', { class: 'effort-question' });
  const switcher = h('button', { type: 'button', class: 'measure-swap', onclick: () => { setMeasure(counted() ? 'effort' : 'count'); vibrate(4); } });
  switcher.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/></svg>';
  const setMeasure = m => {
    s.measure = m;
    range.min = 1; range.max = counted() ? MAX_TIMES : 3; range.value = value();
    question.textContent = counted() ? 'Times today' : 'Workout intensity';
    const other = counted() ? 'workout intensity' : 'times today';
    switcher.setAttribute('aria-label', `Track ${other} instead`);
    switcher.title = `Track ${other} instead`;
    paintHow();
  };
  field.append(h('div', { class: 'row between' }, h('span', { class: 'row tight' }, question, switcher), word), range);
  setMeasure(s.measure);

  // Reminders, as chips; + adds one
  const times = h('div', { class: 'reminder-list' });
  const paintTimes = () => times.replaceChildren(
    ...s.schedule.map((entry, i) => {
      // Each reminder: its time, the days it's on (all lit means every day), and ✕
      const { time, days } = parseReminder(entry);
      const on = new Set(days ?? [0, 1, 2, 3, 4, 5, 6]);
      const set = (t, d) => { s.schedule[i] = formatReminder(t, d.size ? [...d] : [0, 1, 2, 3, 4, 5, 6]); };
      return h('div', { class: 'reminder-row' },
        h('input', { type: 'time', class: 'reminder-time', value: time, 'aria-label': `Reminder ${i + 1} time`, onchange: e => set(e.target.value, on) }),
        h('div', { class: 'reminder-days', role: 'group', 'aria-label': `Reminder ${i + 1} days` }, [1, 2, 3, 4, 5, 6, 0].map(d => h('button', {
          type: 'button', class: on.has(d) ? 'on' : '', 'aria-pressed': String(on.has(d)), 'aria-label': WEEKDAYS[d],
          onclick: e => { on.has(d) ? on.delete(d) : on.add(d); e.currentTarget.classList.toggle('on', on.has(d)); e.currentTarget.setAttribute('aria-pressed', String(on.has(d))); set(parseReminder(s.schedule[i]).time, on); vibrate(3); },
        }, WEEKDAYS[d][0]))),
        h('button', { type: 'button', class: 'x', 'aria-label': `Remove reminder ${i + 1}`, onclick: () => { s.schedule.splice(i, 1); paintTimes(); } }, '✕'));
    }),
    h('button', { type: 'button', class: 'chip add', onclick: () => { s.schedule.push('18:00'); paintTimes(); } }, '+ Reminder'));
  paintTimes();

  const play = h('button', {
    type: 'button', class: 'icon-btn glass play-btn', 'aria-label': 'Play this routine', title: 'Play',
    onclick: () => {
      if (!s.items.some(it => it.name.trim())) return toast('Add a move first');
      if (!s.id) { const saved = saveDraftRoutine(); if (!saved) return; }
      // The player and the routine page swap in place, so Back leaves the routine rather than bouncing between them
      location.replace(`#/routine/${s.id}/run?date=${date}${fromCheckin ? '&from=checkin' : ''}`);
    },
  });
  play.innerHTML = PLAY;
  const done = h('button', { type: 'button', class: 'icon-btn glass done-btn', onclick: () => saveSession(s, { fromCheckin }) }, 'Done');
  // A routine with no moves yet can't be played or done: Import takes their place until a move is added
  const importBtn = h('button', { type: 'button', class: 'icon-btn glass done-btn import-btn', onclick: () => importSheet(s, imported) }, 'Import');
  function paintActions() {
    const empty = !s.items.some(it => it.name.trim());
    importBtn.hidden = !empty; play.hidden = empty; done.hidden = empty;
    // Unnamed, a new routine shows the name it'll get from its moves, kept unless one is typed
    if (!s.id) title.placeholder = autoName(s) || 'Routine name';
  }
  paintActions();
  // What came in: one day fills this page to look over; several become variations, saved straight away
  function imported({ title: name, days }) {
    const items = d => d.items.map(it => ({ name: it.name, dose: it.dose, did: it.dose, done: false, extra: it.extra ?? '', extraDose: it.extra ?? '' }));
    if (days.length === 1) {
      s.items.splice(0, s.items.length, ...items(days[0]));
      const named = name ?? days[0].name ?? autoName(s);
      if (!title.value.trim() && named) { title.value = named; if (s.group !== null) s.group = named; else s.name = named; }
      paint(); paintActions();
      return;
    }
    const group = title.value.trim() || name || freshName(nameForSplit(days) ?? 'Imported routine', R.routines.all().map(r => r.group ?? r.name));
    const dayNames = nameDays(days);
    const made = days.map((d, i) => R.routines.save(null, {
      group, name: dayNames[i], groupOrder: i, schedule: [], items: items(d).map(templateOf), ...(s.icon ? { icon: s.icon } : {}),
    }));
    sessions.delete(s.key);
    dropDraft(s.key);
    pending.delete(s);
    toast(`${days.length} variations added`);
    location.replace(`#/routine/${made[0].id}?${stay}`);
  }

  // A new routine has to exist before the player can open it
  function saveDraftRoutine() {
    if (!s.name.trim()) { s.name = autoName(s); title.value = s.name; }
    if (!s.name.trim()) { toast('Give the routine a name'); title.focus(); return null; }
    const r2 = R.routines.save(null, { name: s.name.trim(), items: s.items.filter(it => it.name.trim()).map(templateOf), schedule: s.schedule, ...(s.icon ? { icon: s.icon } : {}) });
    sessions.delete(s.key);
    dropDraft(s.key);
    s.id = r2.id;
    s.key = `${r2.id}|${date}`;
    sessions.set(s.key, s);
    return r2;
  }

  if (!r) setTimeout(() => title.focus(), 50);
  // A routine from the library links back to its page: what it's for and the research behind it
  const lib = r?.libraryId ? libraryRoutine(r.libraryId) : null;
  const info = lib ? h('a', { class: 'info-btn', href: `#/routines/browse/${lib.id}`, 'aria-label': `About ${lib.name}`, title: 'About this routine' }) : null;
  if (info) info.innerHTML = INFO;
  // Progress: once there are two sessions, a chart button swaps the moves for how each has changed
  const past = r ? R.routines.history(r.id) : [];
  const body = h('div', { class: 'routine-body' });
  const progress = h('div', { class: 'routine-progress', hidden: true });
  const chartBtn = past.length >= 2 ? h('button', {
    type: 'button', class: 'icon-btn glass chart-btn', 'aria-pressed': 'false', 'aria-label': 'Show progress', title: 'Progress',
    onclick: () => {
      const on = progress.hidden;
      if (on) progress.replaceChildren(progressView(s, past));
      progress.hidden = !on; body.hidden = on;
      chartBtn.classList.toggle('on', on);
      chartBtn.setAttribute('aria-pressed', String(on));
      chartBtn.setAttribute('aria-label', on ? 'Back to the routine' : 'Show progress');
      vibrate(4);
    },
  }) : null;
  if (chartBtn) chartBtn.innerHTML = CHART;
  return keepOn(h('div', { class: 'view routine-page' },
    h('header', { class: 'top-bar' },
      iconButton('‹', 'Back', () => history.back()),
      date === localDate() ? h('span') : h('span', { class: 'eyebrow' }, dayLabel(date)),
      h('div', { class: 'row tight' }, undoBtn, chartBtn, importBtn, play, done)),
    h('div', { class: 'title-row' }, title, info),
    variationTabs(),
    progress,
    fillBody()), s);

  // The routine itself: moves, how it went, the timer, reminders
  function fillBody() {
    body.append(
    list,
    add,
    stopwatch(s, ctx, { targetAt: (x, y) => dropAt(x, y), hint: showDrop, onDrop: dropRecording, onRemove: deleted }),
    field,
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Reminders'), times),
    ...[r ? h('button', {
      type: 'button', class: 'link-danger', onclick: async () => {
        if (await confirmSheet(`Delete ${R.routineLabel(r)}?`, 'Past sessions stay in your history.', 'Delete', { danger: true })) {
          sessions.delete(s.key);
          dropDraft(s.key);
          pending.delete(s);
          R.routines.archive(r.id);
          // Deleting a variation goes to the next one left in the group
          const left = r.group ? R.routines.group(r) : [];
          location.hash = left.length ? `#/routine/${left[0].id}?${stay}` : '#/routines';
        }
      },
    }, r.group ? 'Delete this variation' : 'Delete routine') : null].filter(Boolean));
    return body;
  }
}

/**
 * Import: paste a routine (from Notes, Messages, an email, a web page) or open a file (a document, a
 * spreadsheet, a PDF, an export from another workout app). What it reads shows as it's read, so it can be
 * checked before it's added.
 */
function importSheet(s, onImport) {
  let found = null;
  sheet(close => {
    const text = h('textarea', { class: 'notes glass import-text', rows: 6, placeholder: 'Paste it here', 'aria-label': 'Routine to import', oninput: () => show(readRoutine(text.value)) });
    const preview = h('div', { class: 'import-preview', 'aria-live': 'polite' });
    const add = h('button', { type: 'button', class: 'btn primary', disabled: true, onclick: () => { if (found) { close(); onImport(found); } } }, 'Add');
    const file = h('input', {
      type: 'file', hidden: true, accept: '.txt,.text,.md,.csv,.tsv,.json,.html,.htm,.rtf,.eml,.docx,.xlsx,.pdf,text/*,application/pdf,application/json',
      onchange: async () => {
        const f = file.files[0];
        file.value = '';
        if (!f) return;
        try {
          const t = await readRoutineFile(f);
          const read = t && readRoutine(t, { fileName: f.name });
          if (!read) return toast(/\.pdf$/i.test(f.name) ? 'Couldn’t read this PDF. Copy its text and paste it instead.' : 'No moves found in that file');
          text.value = t.trim();
          show(read);
        } catch { toast('Couldn’t open that file'); }
      },
    });
    const paste = h('button', {
      type: 'button', class: 'chip glass', onclick: async () => {
        try {
          const t = await navigator.clipboard.readText();
          if (t?.trim()) { text.value = t; show(readRoutine(t)); return; }
        } catch { /* not allowed: paste by hand */ }
        text.focus();
      },
    }, 'Paste');
    const open = h('button', { type: 'button', class: 'chip glass', onclick: () => file.click() }, 'Open a file');

    function show(read) {
      found = read;
      add.disabled = !read;
      // Once something's read, the text steps back to a few lines and what was found takes the room
      text.classList.toggle('read', !!read);
      if (!read) { preview.replaceChildren(text.value.trim() ? h('p', { class: 'hint' }, 'No moves found yet') : ''); add.textContent = 'Add'; return; }
      const moves = read.days.reduce((n, d) => n + d.items.length, 0);
      add.textContent = read.days.length > 1 ? `Add ${read.days.length} variations` : `Add ${moves} move${moves === 1 ? '' : 's'}`;
      // Named as it will be: its own title, else from what's in it; days the same way
      const name = s.group ?? s.name;
      const title = name?.trim() || read.title || (read.days.length > 1 ? nameForSplit(read.days) : nameForMoves(read.days[0].items));
      const days = nameDays(read.days);
      preview.replaceChildren(
        title ? h('p', { class: 'import-title' }, title) : '',
        ...read.days.map((d, i) => h('div', { class: 'import-day' },
          read.days.length > 1 ? h('h3', { class: 'section-label' }, days[i]) : '',
          h('ul', { class: 'import-moves' }, d.items.map(it => h('li', {},
            h('span', { class: 'import-name' }, it.name),
            h('span', { class: 'import-dose' }, [it.dose, it.extra].filter(Boolean).join(' · ')))))))
      );
    }
    setTimeout(() => text.focus(), 300);
    return h('div', { class: 'stack import-sheet' },
      h('h2', {}, 'Import a routine'),
      h('div', { class: 'row tight' }, paste, open, file),
      text, preview,
      // Always in reach, however long the list
      h('div', { class: 'row end import-actions' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, 'Cancel'), add));
  }, { full: true });
}

/**
 * See form sits exactly halfway between the progress bar and the highest point the figure reaches as it
 * moves (a figure lying on a bench sits low in its box; one hanging from a bar reaches the top).
 */
function centreForm(name, figure, video, bar, tries = 20) {
  // The first move is drawn before the player is on screen: wait for it
  if (!figure.isConnected) { if (tries) setTimeout(() => centreForm(name, figure, video, bar, tries - 1), 30); return; }
  const units = figureTop(name);
  if (units == null) return;
  // From the layout, not the screen, so the slide-in as the move arrives doesn't throw it off
  const top = el => { let y = 0; for (let e = el; e; e = e.offsetParent) y += e.offsetTop; return y; };
  const art = figure.closest('.move-art'), room = video.parentElement;
  const box = figure.getBoundingClientRect(), artBox = art.getBoundingClientRect();
  const scale = Math.min(box.width / 200, box.height / 140);
  const figureTopPx = top(art) + (box.top - artBox.top) + (box.height - 140 * scale) / 2 + units * scale;
  const want = (top(bar) + bar.offsetHeight + figureTopPx) / 2;
  video.style.transform = `translateY(${Math.round(want - (top(room) + room.offsetHeight / 2))}px)`;
}

/**
 * A small round mic. Tap to listen, tap again to stop. onSaid gets each finished phrase as it's heard
 * (with once, it stops after the first). onListen(on) tells when it starts and stops.
 */
/**
 * See form: shows it's been pressed straight away and spins until the video app takes over (or for a few
 * seconds, if it doesn't), then opens the search, in the YouTube app itself where there is one.
 */
function openForm(e) {
  e.preventDefault();
  const el = e.currentTarget;
  if (el.classList.contains('opening')) return;
  el.classList.add('opening');
  vibrate(6);
  const done = () => { el.classList.remove('opening'); document.removeEventListener('visibilitychange', back); };
  const back = () => { if (document.visibilityState === 'visible') done(); };
  document.addEventListener('visibilitychange', back);
  setTimeout(done, 4000);
  openVideo(el.href);
}

function micButton({ label, onSaid, onListen = () => {}, once = false }) {
  let stop = null;
  const b = h('button', {
    type: 'button', class: 'extra-add mic-btn', 'aria-label': label, 'aria-pressed': 'false', title: label,
    onclick: e => {
      e.preventDefault();
      if (stop) { stop(); return; }
      let used = 0;
      b.classList.add('rec'); b.setAttribute('aria-pressed', 'true');
      onListen(true);
      vibrate(6);
      stop = startDictation({
        onText: final => {
          if (final.length <= used) return;
          const phrase = final.slice(used);
          used = final.length;
          onSaid(phrase);
          if (once) stop?.();
        },
        onEnd: err => {
          stop = null;
          b.classList.remove('rec'); b.setAttribute('aria-pressed', 'false');
          onListen(false);
          if (err === 'not-allowed' || err === 'service-not-allowed') toast('Microphone access is off for Back Story');
        },
      });
    },
  });
  b.innerHTML = MIC;
  b.stop = () => stop?.();
  return b;
}

/**
 * A name box that only takes the keyboard once it's tapped. Until then it's read-only and lets touches
 * through to its row, so holding the row to drag it never brings the keyboard up (editOnTap opens it).
 */
function tapEdit(input) {
  input.readOnly = true;
  input.classList.add('tap-edit');
  input.addEventListener('blur', () => { input.readOnly = true; });
  // Touches pass through it while it's read-only, so a box that gets focus anyway came from the keyboard
  // (Tab): it's ready to type in
  input.addEventListener('focus', () => { input.readOnly = false; });
  return input;
}
function unlock(input) {
  if (!input) return;
  input.readOnly = false;
  input.focus();
  const n = input.value.length;
  input.setSelectionRange?.(n, n);
}
/** A tap on a row (not a drag, a swipe or one of its buttons) opens the box under the finger, else the line's name. */
function editOnTap(area, swallowed = () => false) {
  area.addEventListener('click', e => {
    if (swallowed() || e.target.closest('button, .log-fields, .log-tools, input:not([readonly])')) return;
    const line = e.target.closest('.log-line');
    const boxes = [...(line ?? area).querySelectorAll('input.tap-edit')];
    const near = b => { const r = b.getBoundingClientRect(); return e.clientX >= r.left - 8 && e.clientX <= r.right + 8; };
    unlock(boxes.find(near) ?? boxes[0]);
  });
  return area;
}

const CARRY_EASE = 'cubic-bezier(.2, .9, .25, 1)';
/**
 * A line picked up and carried. A floating copy follows the finger; whatever it would land on is shown
 * (hint), and the page scrolls while the finger rests near the top or bottom of the screen. Letting go,
 * onDrop(target) places it and returns the line it became, and the copy settles onto that line; with no
 * target it glides back home. onEnd runs once it's all over.
 */
function carried(src, x, y, { targetAt, hint = () => {}, onDrop, onEnd = () => {} }) {
  const box = src.getBoundingClientRect();
  // A move laid out with its boxes under its name keeps that look in the hand
  const ghost = src.cloneNode(true);
  if (src.closest('.log-row.stacked')) ghost.classList.add('stacked');
  ghost.classList.remove('carried');
  ghost.classList.add('sw-ghost');
  Object.assign(ghost.style, { position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, margin: 0, zIndex: 50, pointerEvents: 'none' });
  // Inside the page, so it's drawn by the page's own styles
  (src.closest('.routine-page') ?? document.body).append(ghost);
  ghost.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.04)' }], { duration: 200, easing: CARRY_EASE, fill: 'forwards' });
  const dx = x - box.left, dy = y - box.top;
  let target = null, at = { x, y }, raf = 0;
  const same = (a, b) => a?.el === b?.el && a?.gap === b?.gap && a?.slot === b?.slot;
  const aim = () => {
    const next = targetAt(at.x, at.y);
    if (!same(next, target) && (next?.el || next?.y != null)) vibrate(4);
    target = next;
    hint(target);
  };
  const edge = () => {
    const e = 80, speed = at.y < e ? -(e - at.y) / 5 : at.y > innerHeight - e ? (at.y - (innerHeight - e)) / 5 : 0;
    if (speed) { scrollBy(0, speed); aim(); }
    raf = requestAnimationFrame(edge);
  };
  raf = requestAnimationFrame(edge);
  return {
    move(px, py) {
      at = { x: px, y: py };
      ghost.style.left = `${px - dx}px`;
      ghost.style.top = `${py - dy}px`;
      aim();
    },
    drop() {
      cancelAnimationFrame(raf);
      const t = target;
      hint(null);
      const landed = t ? onDrop(t) : null;
      if (landed) {
        const to = landed.getBoundingClientRect();
        vibrate(10);
        ghost.animate([{ transform: 'scale(1.04)', opacity: 1 }, { transform: `translate(${to.left - ghost.offsetLeft}px, ${to.top - ghost.offsetTop}px) scale(1)`, opacity: 0 }],
          { duration: 280, easing: CARRY_EASE, fill: 'forwards' }).finished.then(() => { ghost.remove(); onEnd(); });
        return;
      }
      const home = src.getBoundingClientRect();
      ghost.animate([{ left: ghost.style.left, top: ghost.style.top, transform: 'scale(1.04)' }, { left: `${home.left}px`, top: `${home.top}px`, transform: 'scale(1)' }],
        { duration: 300, easing: CARRY_EASE, fill: 'forwards' }).finished.then(() => { ghost.remove(); onEnd(); });
    },
  };
}

/** Hold a line (not the parts of it in skip) to pick it up and carry it, as carried() describes. */
function holdToCarry(el, { skip, onLift = () => {}, swallow = () => {}, onEnd = () => {}, ...opts }) {
  const HOLD = 380, SLOP = 8;
  let press = null, lifted = null;
  el.addEventListener('pointerdown', e => {
    // Holds nest (a set inside its move): the innermost one takes it
    if (e.button > 0 || e.dragClaimed || e.target.closest(skip)) return;
    e.dragClaimed = true;
    press = { x: e.clientX, y: e.clientY, id: e.pointerId, mouse: e.pointerType === 'mouse' };
    press.timer = setTimeout(lift, HOLD);
  });
  function lift() {
    if (!press) return;
    try { el.setPointerCapture(press.id); } catch { /* gone */ }
    el.classList.add('carried');
    onLift();
    vibrate(12);
    lifted = carried(el, press.x, press.y, { ...opts, onEnd: () => { el.classList.remove('carried'); onEnd(); } });
    press = null;
  }
  el.addEventListener('pointermove', e => {
    if (lifted) { e.preventDefault(); lifted.move(e.clientX, e.clientY); return; }
    if (!press || Math.hypot(e.clientX - press.x, e.clientY - press.y) <= SLOP) return;
    clearTimeout(press.timer);
    // A mouse pulling up or down picks it up straight away (sideways is still the move's swipe); a finger
    // has to hold first, so it can still scroll
    if (press.mouse && Math.abs(e.clientY - press.y) > Math.abs(e.clientX - press.x)) { lift(); lifted.move(e.clientX, e.clientY); } else press = null;
  });
  const up = () => {
    if (press) { clearTimeout(press.timer); press = null; }
    if (!lifted) return;
    swallow(400);
    const l = lifted;
    lifted = null;
    l.drop();
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('touchmove', e => { if (lifted) e.preventDefault(); }, { passive: false });
  el.addEventListener('contextmenu', e => e.preventDefault());
}

/**
 * A recording's touch: swipe left to show Delete (a short swipe springs back), and, with drag, hold to
 * pick it up and carry it onto a move, or between moves to make it one (see carried()).
 */
function gestures(row, inner, { onDelete, drag = null, swallow = () => {} }) {
  const HOLD = 380, SLOP = 8;
  let sw = null, hold = 0, lifted = null;
  row.slide = x => { inner.style.transform = x ? `translateX(${x}px)` : ''; row.classList.toggle('open', x < 0); };
  const end = () => { clearTimeout(hold); hold = 0; };
  inner.addEventListener('pointerdown', e => {
    if (e.button > 0 || e.target.closest('.log-del') || document.activeElement?.closest?.('.sw-row') === row && e.target === document.activeElement) return;
    sw = { x: e.clientX, y: e.clientY, base: row.classList.contains('open') ? -84 : 0, on: false, id: e.pointerId, mouse: e.pointerType === 'mouse' };
    if (drag) hold = setTimeout(() => { if (sw && !sw.on) lift(); }, HOLD);
  });
  function lift() {
    try { inner.setPointerCapture(sw.id); } catch { /* gone */ }
    row.classList.add('carried');
    vibrate(12);
    lifted = carried(inner, sw.x, sw.y, { ...drag, onEnd: () => row.classList.remove('carried') });
  }
  const move = e => {
    if (lifted) { e.preventDefault(); lifted.move(e.clientX, e.clientY); return; }
    if (!sw) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (!sw.on) {
      if (Math.hypot(dx, dy) > SLOP) end();
      // A mouse pulling up or down picks it up straight away (a finger holds first); sideways is still a swipe
      if (drag && sw.mouse && Math.abs(dy) > SLOP && Math.abs(dy) > Math.abs(dx)) { lift(); lifted.move(e.clientX, e.clientY); return; }
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      sw.on = true;
      row.classList.add('swiping');
    }
    row.slide(Math.max(-110, Math.min(0, sw.base + dx)));
  };
  const up = e => {
    end();
    if (lifted) {
      swallow(400);
      const l = lifted;
      lifted = null; sw = null;
      l.drop();
      return;
    }
    if (!sw) return;
    const wasSwipe = sw.on, x = sw.base + (e.clientX - sw.x);
    sw = null;
    row.classList.remove('swiping');
    if (!wasSwipe) return;
    if (x < -42) row.slide(-84); else row.slide(0);
    swallow(350);
  };
  inner.addEventListener('pointermove', move);
  inner.addEventListener('pointerup', up);
  inner.addEventListener('pointercancel', e => { if (lifted) up(e); else { end(); sw = null; row.classList.remove('swiping'); } });
  inner.addEventListener('touchmove', e => { if (lifted) e.preventDefault(); }, { passive: false });
  inner.addEventListener('contextmenu', e => e.preventDefault());
  // Tapping away closes Delete again (and the listener goes once the row has)
  const away = e => { if (!row.isConnected) return document.removeEventListener('pointerdown', away, true); if (row.classList.contains('open') && !row.contains(e.target)) row.slide(0); };
  document.addEventListener('pointerdown', away, true);
}

/** Pops a line in when it has just arrived: the line opens and its box springs in with a soft glow. */
function arrive(x, line) {
  if (!line || !arriving.has(x)) return;
  const wait = arriving.get(x);
  arriving.delete(x);
  for (const el of [line, line.querySelector('.did-input')]) {
    if (!el) continue;
    el.classList.add('pop-in');
    el.style.setProperty('--pop-delay', `${wait}ms`);
  }
}

const SCRUB_STEP = 14; // px of finger travel per step

/**
 * Swipe up or down on a log box to change its number; a plain tap still opens the keyboard to type.
 * An empty box starts from seed() (last time's value, or the target).
 */
// Boxes are as wide as their text (or placeholder), within limits, measured in the box's own font
const measure = document.createElement('canvas').getContext('2d');
function fitWidth(input) {
  if (!input.isConnected) return;
  const cs = getComputedStyle(input);
  measure.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const text = input.value || input.placeholder || '';
  const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 2;
  // An extra box (a weight, a note) is kept to a short width unless it's being typed in
  const most = input.classList.contains('extra-input') && document.activeElement !== input ? 112 : 190;
  const w = Math.min(most, Math.max(48, Math.ceil(measure.measureText(text).width + pad)));
  input.style.width = `${w}px`;
  // The boxes use even-width digits, which the measuring doesn't: widen by whatever still doesn't fit
  const over = input.scrollWidth - input.clientWidth;
  if (over > 0) input.style.width = `${Math.min(most, w + over + 2)}px`;
}

function scrubNumber(input, seed, onChange = () => {}) {
  let start = null;
  input.addEventListener('pointerdown', e => {
    if (e.button > 0 || document.activeElement === input) return; // already typing: leave it alone
    e.preventDefault(); // no keyboard yet: this might be a swipe
    try { input.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    start = { y: e.clientY, x: e.clientX, steps: 0, text: input.value || seed(), moved: false };
  });
  input.addEventListener('pointermove', e => {
    if (!start) return;
    const dy = start.y - e.clientY;
    if (!start.moved && Math.abs(dy) < 6) return;
    start.moved = true;
    input.classList.add('scrubbing');
    const steps = Math.trunc(dy / SCRUB_STEP);
    if (steps === start.steps) return;
    start.steps = steps;
    input.value = bumpLastNumber(start.text, steps);
    input.dispatchEvent(new Event('input'));
    vibrate(3);
  });
  const end = () => {
    if (!start) return;
    const tapped = !start.moved;
    start = null;
    input.classList.remove('scrubbing');
    if (tapped) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  };
  input.addEventListener('pointerup', end);
  input.addEventListener('pointercancel', end);
}

/** One move at a time, with its animation. − and + adjust what you did, shared with the routine page. */
export function RoutineRunView(ctx) {
  const r = R.routines.get(ctx.args[0]);
  if (!r) return h('div', { class: 'view' }, h('p', {}, 'Routine not found.'));
  const date = ctx.params.get('date') || localDate();
  const fromCheckin = ctx.params.get('from') === 'checkin';
  const s = sessionFor(r, date, fromCheckin);
  const moves = s.items.filter(it => it.name.trim());
  let i = startIndex(moves), dir = 0;
  const clocks = new Map(); // a running or paused timer per move, so stepping away and back keeps it
  let tick = 0;
  ctx.onCleanup(() => clearInterval(tick));
  // Leaving with a timer still running stops it there, and its time is kept like any other
  ctx.onCleanup(() => clocks.forEach((c, it) => { if (c.start) keepTime(s, it.name, fmtClock(Date.now() - c.start)); }));
  // The screen stays on while you follow along, so the phone doesn't lock mid-move
  ctx.onCleanup(keepAwake());
  const root = keepOn(h('div', { class: 'flow run-flow' }), s);
  const back = () => { location.replace(`#/routine/${r.id}?date=${date}${fromCheckin ? '&from=checkin' : ''}`); };
  const go = to => { if (to < 0 || to >= moves.length || to === i) return; dir = Math.sign(to - i); i = to; vibrate(4); render(); };
  // The move last changed here is the one the routine page shows you're up to
  const markAt = it => { if (it.at) return; for (const x of s.items) delete x.at; it.at = true; };

  // A swipe sideways on the move steps through the routine, like turning a page
  let swipe = null, swipedAt = 0;
  root.addEventListener('pointerdown', e => { if (!e.target.closest('input, textarea, button, a')) swipe = { x: e.clientX, y: e.clientY }; });
  root.addEventListener('pointerup', e => {
    if (!swipe) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { swipedAt = performance.now(); go(i + (dx < 0 ? 1 : -1)); }
  });

  /** The form notes under the reps: tap them to edit, one point a line. Changes are kept as the person's own
   *  notes for that move, and Reset brings back the built-in ones. */
  function notesBlock(name, page) {
    const key = notesKey(name), builtIn = formNotes(name) ?? [];
    const mine = () => R.settings().formNotes ?? {};
    const edited = () => Object.hasOwn(mine(), key);
    const save = lines => {
      const all = { ...mine() };
      if (lines.join('\n') === builtIn.join('\n')) delete all[key]; else all[key] = lines;
      R.setSettings({ formNotes: all }, { quiet: true });
    };
    const wrap = h('div', { class: 'notes-block' });
    const ends = () => page.classList.toggle('at-end', page.scrollTop + page.clientHeight >= page.scrollHeight - 2);
    page.addEventListener('scroll', ends, { passive: true });

    function show() {
      page.classList.remove('editing');
      const list = notesFor(name, mine());
      const open = e => { if (performance.now() - swipedAt > 400) edit(e); };
      wrap.replaceChildren(list.length
        ? h('ul', {
          class: 'form-notes', tabindex: 0, role: 'button', 'aria-label': `Form notes for ${name}. Edit`,
          onclick: open, onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); edit(); } },
        }, list.map(t => h('li', {}, t)))
        : h('button', { type: 'button', class: 'notes-add', onclick: open }, 'Add notes'));
      requestAnimationFrame(ends);
    }

    // Editing keeps the list: each point is its own box with its dot. Return starts a new point after the
    // caret, Backspace at the start of one joins it to the point above, and pasted lines become points
    function edit(e) {
      const tapped = e?.target?.closest?.('li');
      const at = tapped ? [...tapped.parentNode.children].indexOf(tapped) : -1;
      const list = h('div', { class: 'notes-edit', role: 'list', 'aria-label': `Form notes for ${name}` });
      const fields = () => [...list.querySelectorAll('textarea')];
      const keepAll = () => save(notesFromText(fields().map(f => f.value.replace(/\n/g, ' ')).join('\n')));
      const fit = f => { f.style.height = 'auto'; f.style.height = `${f.scrollHeight}px`; };
      const place = (f, pos) => { f.focus({ preventScroll: true }); f.setSelectionRange(pos, pos); };
      function line(text, after) {
        const f = h('textarea', { class: 'note-field', rows: 1, autocapitalize: 'sentences', enterkeyhint: 'enter', 'aria-label': 'Point' });
        f.value = text;
        f.addEventListener('input', () => {
          // A paste with several lines: one point each
          if (f.value.includes('\n')) {
            const [first, ...rest] = f.value.split('\n');
            f.value = first;
            let prev = f.parentNode;
            for (const t of rest) prev = line(t, prev);
            fit(f); place(prev.firstChild, prev.firstChild.value.length);
          }
          fit(f); keepAll(); reset.hidden = !edited() || !builtIn.length;
        });
        f.addEventListener('keydown', ev => {
          if (ev.isComposing) return;
          const start = f.selectionStart, end = f.selectionEnd, row = f.parentNode;
          if (ev.key === 'Enter') {
            ev.preventDefault();
            const next = line(f.value.slice(end), row);
            f.value = f.value.slice(0, start); fit(f);
            place(next.firstChild, 0); keepAll();
          } else if (ev.key === 'Backspace' && start === 0 && end === 0 && row.previousSibling) {
            ev.preventDefault();
            const prev = row.previousSibling.firstChild, len = prev.value.length;
            prev.value += f.value; row.remove(); fit(prev); place(prev, len); keepAll();
            reset.hidden = !edited() || !builtIn.length;
          } else if (ev.key === 'ArrowUp' && start === 0 && row.previousSibling) {
            ev.preventDefault(); place(row.previousSibling.firstChild, row.previousSibling.firstChild.value.length);
          } else if (ev.key === 'ArrowDown' && end === f.value.length && row.nextSibling) {
            ev.preventDefault(); place(row.nextSibling.firstChild, 0);
          }
        });
        const row = h('div', { class: 'note-line', role: 'listitem' }, f);
        if (after) after.after(row); else list.append(row);
        requestAnimationFrame(() => fit(f));
        return row;
      }
      // A tap on these keeps the keyboard up, rather than closing the notes first
      const keep = ev => ev.preventDefault();
      const reset = h('button', {
        type: 'button', class: 'notes-act', onpointerdown: keep, onmousedown: keep,
        onclick: () => { list.replaceChildren(); for (const t of builtIn) line(t); save(builtIn); reset.hidden = true; const last = fields().at(-1); if (last) place(last, last.value.length); },
      }, 'Reset');
      const done = h('button', { type: 'button', class: 'notes-act done', onpointerdown: keep, onmousedown: keep, onclick: () => document.activeElement?.blur() }, 'Done');
      reset.hidden = !edited() || !builtIn.length;
      const now = notesFor(name, mine());
      for (const t of now.length ? now : ['']) line(t);
      // Leaving the notes (Done, or a tap anywhere else) shows them as a list again
      list.addEventListener('focusout', ev => { if (!list.contains(ev.relatedTarget)) setTimeout(() => { if (!list.contains(document.activeElement)) show(); }); });
      wrap.replaceChildren(list, h('div', { class: 'notes-actions' }, reset, done));
      page.classList.add('editing', 'at-end');
      const f = fields()[at] ?? fields().at(-1);
      for (const x of fields()) fit(x);
      place(f, f.value.length);
      requestAnimationFrame(() => wrap.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }

    show();
    return wrap;
  }

  /** A small timer for holds: tap to start, tap to stop, and the time goes in the move's box. */
  function timer(it, amount) {
    const c = clocks.get(it) ?? { start: null };
    clocks.set(it, c);
    const el = h('div', { class: 'stopwatch run-timer' });
    const ms = () => (c.start ? Date.now() - c.start : 0);
    const paint = () => {
      clearInterval(tick);
      let b;
      if (c.start) {
        b = h('button', { type: 'button', class: 'sw-pill glass running', 'aria-label': 'Stop the timer', onclick: () => {
          keepTime(s, it.name, fmtClock(ms())); amount.value = it.did; c.start = null; vibrate(8); paint();
        } }, h('span', { class: 'sw-dot', 'aria-hidden': 'true' }), h('span', { class: 'sw-time' }, fmtClock(ms())));
        tick = setInterval(() => { const t = el.querySelector('.sw-time'); if (t) t.textContent = fmtClock(ms()); }, 250);
      } else {
        b = h('button', { type: 'button', class: 'sw-pill glass idle', 'aria-label': 'Time this move', onclick: () => { c.start = Date.now(); vibrate(6); paint(); } },
          h('span', { class: 'sw-icon' }), h('span', {}, 'Time it'));
        b.querySelector('.sw-icon').innerHTML = CLOCK;
      }
      // Timed more than once: every time taken, in order, each kept on its own line
      const again = (it.rows ?? []).filter(x => x.timed);
      el.replaceChildren(b, again.length ? h('div', { class: 'run-times' }, [it, ...again].map(x => h('span', {}, x.did))) : '');
    };
    paint();
    return el;
  }

  function render() {
    clearInterval(tick);
    const it = moves[i];
    const last = i === moves.length - 1;
    // The same box as the routine page: swipe up or down to change it, or tap to type
    const amount = h('input', {
      type: 'text', class: 'did-input did-big', value: it.did || it.dose || '', placeholder: 'Reps', enterkeyhint: 'done',
      'aria-label': `What you did: ${it.name}`,
      oninput: e => { it.did = e.target.value; markAt(it); },
      onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
    });
    scrubNumber(amount, () => it.dose || '0', () => markAt(it));
    // The second box (a hold, a weight) when the move has one, beside the first
    const extra = it.extra || it.extraDose ? h('input', {
      type: 'text', class: 'did-input did-big extra-input', value: it.extra || it.extraDose || '', enterkeyhint: 'done',
      'aria-label': `Second box for ${it.name}`,
      oninput: e => { it.extra = e.target.value; markAt(it); },
      onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
    }) : null;
    if (extra) scrubNumber(extra, () => it.extraDose || '0');
    // Its figure (or, for breathing and meditation, a calm guide), with a way to watch it above
    const calm = calmFor(it.name);
    const video = h('a', { class: 'glass form-video', href: formVideoUrl(it.name), target: '_blank', rel: 'noopener', 'aria-label': calm ? `Guided ${it.name} videos` : `See form videos for ${it.name}` },
      h('span', { class: 'fv-icon', 'aria-hidden': 'true' }), h('span', {}, calm ? 'Guided' : 'See form'));
    video.firstChild.innerHTML = WATCH;
    video.addEventListener('click', openForm);
    // With no figure for the move, the circle itself is the way to see how it's done
    const figure = MoveFigure(it.name);
    let art;
    if (figure) art = h('div', { class: 'move-art' }, figure);
    else {
      const orb = h('a', { class: 'move-orb orb-form', href: formVideoUrl(it.name), target: '_blank', rel: 'noopener', 'aria-label': `See form videos for ${it.name}` },
        h('span', { class: 'fv-icon', 'aria-hidden': 'true' }), h('span', { class: 'orb-label' }, 'See form'));
      orb.addEventListener('click', openForm);
      orb.firstChild.innerHTML = WATCH;
      art = h('div', { class: 'move-art' }, orb);
    }
    // A line on how to do it, for the calm activities that come with one
    const how = r.items.find(x => x.name === it.name)?.how;
    // Story-style progress: done, this one, still to come; tap one to go to it
    const bar = h('div', { class: 'progress run-progress', role: 'tablist', 'aria-label': 'Moves' }, moves.map((m, k) => h('button', {
      type: 'button', class: k < i ? 'done' : k === i ? 'now' : '', role: 'tab', 'aria-selected': String(k === i), 'aria-label': `${k + 1}. ${m.name}`, onclick: () => go(k),
    })));
    // See form sits centred in the space above the figure, with the same space below the move, so the
    // move stays in the middle of the screen
    const stage = h('div', { class: `flow-body move-stage${dir ? ` enter-${dir > 0 ? 'next' : 'prev'}` : ''}` },
      h('div', { class: 'stage-room' }, figure ? video : null),
      art, h('h1', { tabindex: -1 }, it.name), how ? h('p', { class: 'run-how' }, how) : null,
      (() => {
        // A mic in the reps box: say the number and it goes in
        const mic = voiceSupported ? micButton({ label: `Say reps for ${it.name}`, once: true, onSaid: text => { const v = spokenNumber(text); if (v) { amount.value = it.did = v; amount.dispatchEvent(new Event('input', { bubbles: true })); vibrate(8); } } }) : null;
        if (mic) ctx.onCleanup(() => mic.stop());
        const box = mic ? h('div', { class: 'did-mic' }, amount, mic) : amount;
        return extra ? h('div', { class: 'did-pair' }, box, extra) : box;
      })(), isTimed(it.name, it.dose, it.did) ? timer(it, amount) : null,
      h('div', { class: 'stage-room', 'aria-hidden': 'true' }));
    // How to do it well, under the reps: its first line shows at the foot of the page and fades away,
    // and the page scrolls up to read the rest
    // Calm activities with a line on how have no notes; every other move has them, or a way to add some
    const page = h('div', { class: `run-scroll${how ? '' : ' has-notes'}${dir ? ` enter-${dir > 0 ? 'next' : 'prev'}` : ''}` }, stage);
    if (!how) page.append(notesBlock(it.name, page));
    root.replaceChildren(
      h('header', { class: 'flow-head' }, iconButton('✕', 'Back to the routine', back), h('span', { class: 'eyebrow' }, R.routineLabel(r)), h('span', { class: 'timer' }, `${i + 1}/${moves.length}`)),
      bar, page,
      h('div', { class: 'flow-footer' },
        i > 0 ? iconButton('‹', 'Previous move', () => go(i - 1)) : h('span'),
        h('button', {
          type: 'button', class: 'btn primary wide', onclick: () => {
            it.done = true;
            markAt(it);
            if (last) saveSession(s, { fromCheckin }); else go(i + 1);
          },
        }, last ? 'Finish' : 'Next')));
    root.querySelector('h1').focus({ preventScroll: true });
    if (figure && !calm) centreForm(it.name, figure, video, bar);
  }
  render();
  return root;
}
