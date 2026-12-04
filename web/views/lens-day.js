// A day, in full, for the panel that rises over the full-screen chart: the pain and where it hurt, the
// check-in's scores as slim bars, what you logged and did (things that go with pain warm, helpers cool),
// routines done, Apple Health's numbers, flares logged, and your meals and note in your own words.
import { h } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { localDate, parseDate, fmtTime } from '../lib/dates.js';
import { fmtAmount } from '../lib/labels.js';
import { regionById } from '../lib/regions.js';
import { painColour } from '../lib/pain-colour.js';
import { GLYPHS } from './controls.js';

// The check-in's glass sliders, small and still: filled to the score, green at the good end through
// yellow to red, with the same glyph, the name and the number under it
const hueAt = (f, highIsGood) => { const bad = highIsGood ? 1 - f : f; return bad <= 0.5 ? 135 - bad * 2 * 87 : 48 - (bad - 0.5) * 2 * 46; };
function pill(label, v, highIsGood, glyph = 'dot') {
  const f = Math.max(0, Math.min(1, v / 10));
  const icon = h('span', { class: 'dp-glyph', 'aria-hidden': 'true' });
  icon.innerHTML = GLYPHS[glyph];
  return h('div', { class: 'dp-pill-wrap', role: 'img', 'aria-label': `${label} ${v} out of 10` },
    h('div', { class: 'dp-pill', style: `--f:${f};--h:${hueAt(f, highIsGood).toFixed(1)}` }, h('i', { class: 'dp-fill' }), icon),
    h('strong', {}, `${v}`), h('span', {}, label));
}

const section = (title, ...kids) => (kids.flat().filter(Boolean).length ? h('section', { class: 'dp-section' }, h('h3', {}, title), ...kids) : null);

/** The panel's content for one date. */
export function dayContent(date, body = null) {
  const today = localDate();
  const e = R.checkins.entryFor(date);
  const pc = painColour();
  const title = parseDate(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const head = h('header', { class: 'dp-head' },
    h('div', {}, h('span', { class: 'dp-eyebrow' }, date === today ? 'Today' : date === localDate(new Date(Date.now() - 864e5)) ? 'Yesterday' : 'Check-in'), h('h2', { class: 'dp-date' }, title)),
    e?.painScore != null ? h('div', { class: 'dp-pain', style: `--c:${pc(e.painScore).deep}` }, h('strong', {}, `${e.painScore}`), h('span', {}, '/10')) : null);

  if (!e) {
    return h('div', { class: 'dp-body' }, head,
      h('p', { class: 'dp-empty' }, 'No check-in this day.'),
      date <= today ? h('a', { class: 'lens-action', href: `#/checkin?date=${date}` }, 'Check in', h('span', { 'aria-hidden': 'true' }, '›')) : null);
  }

  // Where it hurt: each place once, at its worst
  const worst = new Map();
  for (const m of R.checkins.markersFor(e.id)) {
    const name = regionById[m.regionId]?.displayName;
    if (name) worst.set(name, Math.max(worst.get(name) ?? 0, m.intensity ?? 0));
  }
  const where = [...worst].sort((a, b) => b[1] - a[1]).map(([name, v]) => h('span', { class: 'dp-chip', style: `--c:${pc(v || e.painScore || 5).deep}` }, h('i'), name, v ? h('b', {}, ` ${v}`) : null));
  // The small figure with the day's spots on it, beside their names
  const marks = R.checkins.markersFor(e.id).filter(m => regionById[m.regionId]);
  if (body && marks.length) {
    const seen = new Map();
    body.showMarkers(marks.map(m => {
      const k = m.modelPoint ? null : (seen.get(m.regionId) ?? 0);
      if (k != null) seen.set(m.regionId, k + 1);
      const v = m.intensity ?? 5;
      return { regionId: m.regionId, side: m.side, modelPoint: m.modelPoint ?? null, nth: k, intensity: v, count: 1, scale: 1.5 + 0.07 * v, label: `${regionById[m.regionId].displayName} · ${v}/10`, color: pc(v).deep };
    }));
  }

  // The check-in's scores, and your own sliders
  const sliders = R.settings().customSliders ?? [];
  const scores = [
    e.stressScore != null ? pill('Stress', e.stressScore, false, 'wave') : null,
    e.sleepQuality != null ? pill('Sleep', e.sleepQuality, true, 'moon') : null,
    e.dietScore != null ? pill('Eating', e.dietScore, true, 'leaf') : null,
    ...sliders.map(s => (e.custom?.[s.id] != null ? pill(s.name, e.custom[s.id], s.good !== 'low') : null)),
  ].filter(Boolean);

  // What you logged, then routines done
  // A routine ticked in the check-in shows once, as a routine
  const routineItems = new Set(R.routines.all().map(r => r.linkedFactorId).filter(Boolean));
  const did = [...R.checkins.factorValues(date)].flatMap(([id, v]) => {
    const f = R.factors.get(id);
    if (!f || !v || routineItems.has(id)) return [];
    return [h('span', { class: `dp-chip ${f.role === 'helper' ? 'cool' : 'warm'}` }, h('i'), f.name, f.measureType === 'yesno' ? null : h('b', {}, ` ${fmtAmount(f, v)}`))];
  });
  const ticked = R.checkins.factorValues(date);
  const routines = R.routines.all().flatMap(r => {
    const done = R.routines.completionsOn(date, r.id);
    if (!done.length && !ticked.get(r.linkedFactorId)) return [];
    const times = done.length ? done.reduce((k, c) => k + (c.times ?? 1), 0) : ticked.get(r.linkedFactorId);
    return [h('span', { class: 'dp-chip cool' }, h('i'), R.routineLabel(r), times > 1 ? h('b', {}, ` ×${times}`) : null)];
  });

  // Apple Health, where it has the day
  const hd = R.health.day(date);
  const stat = (label, value) => (value == null ? null : h('div', { class: 'dp-stat' }, h('strong', {}, value), h('span', {}, label)));
  const health = hd ? [
    stat('steps', hd.steps != null ? Math.round(hd.steps).toLocaleString() : null),
    stat(R.health.sleepWord() === 'In bed' ? 'in bed' : 'asleep', hd.sleepHours != null ? `${Math.round(hd.sleepHours * 10) / 10} h` : null),
    stat('workout', hd.workouts?.length ? `${hd.workouts.reduce((t, w) => t + (w.minutes ?? 0), 0)} min` : null),
    stat('stood', hd.standHours != null ? `${hd.standHours} h` : null),
  ].filter(Boolean) : [];

  const flares = R.flares.onDate(date).map(f => h('p', { class: 'dp-line' }, `Flare at ${fmtTime(f.timestamp)}${f.intensity != null ? `, ${f.intensity}/10` : ''}`));

  return h('div', { class: 'dp-body' }, head,
    where.length ? h('div', { class: `dp-where${body && marks.length ? ' with-body' : ''}` }, body && marks.length ? h('div', { class: 'dp-body3d' }, body) : null, h('div', { class: 'dp-chips' }, where)) : null,
    e.notes ? h('blockquote', { class: 'dp-note' }, e.notes) : null,
    section('How it went', scores.length ? h('div', { class: 'dp-pills' }, scores) : null),
    section('What you did', did.length || routines.length ? h('div', { class: 'dp-chips' }, did, routines) : null),
    section('Apple Health', health.length ? h('div', { class: 'dp-stats' }, health) : null),
    section('Flares', flares),
    section('Meals', e.meals ? h('p', { class: 'dp-text' }, e.meals) : null),
    h('a', { class: 'lens-action dp-edit', href: `#/checkins/${date}` }, 'Open this check-in', h('span', { 'aria-hidden': 'true' }, '›')));
}
