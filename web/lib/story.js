// What the immersive chart tells: the diary's days, the few things that move most with pain, and the
// moments worth stopping at (flares, unusual days, the calmest stretch, today). Pure functions over the
// diary, tested in test/story.test.js; the 3D view (views/lens.js) only draws what comes out of here.
import { addDays, daysBetween, parseDate, fmtMinutes, localDate } from './dates.js';
import { flareEpisodes, amountsByDate, painByDate, DERIVED } from './analysis.js';
import { subjectTitle, subjectSentence } from './engine-words.js';
import { seriesCorrelate, autocorrelation, adjustMany, sureness } from './stats.js';
import { fmtAmount, sitNudge, sitHours } from './labels.js';
import { HEALTH_LINES } from './health-days.js';
import { regionById } from './regions.js';

export const MAX_DAYS = 365;
// How to say "more of it" for the built-in measures
const MORE = { sleep: 'better sleep', stress: 'higher stress', 'derived-exercise': 'more exercise', 'derived-steps': 'more steps', 'derived-sleephours': 'more sleep' };
const LINES = 4; // at most this many things are drawn beside pain
const LINK_MIN = 0.15; // weaker than this isn't worth drawing, however sure
const LINK_P = 0.1; // and anything more likely than this to be chance is left out

const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const round1 = v => Math.round(v * 10) / 10;
const lower = n => (/^[A-Z][a-z]*(?![A-Za-z]*[A-Z])\b/.test(n) ? n[0].toLowerCase() + n.slice(1) : n);

/** How strongly, in words, from a correlation. */
export const strength = r => (Math.abs(r) >= 0.6 ? 'closely' : Math.abs(r) >= 0.4 ? 'clearly' : 'loosely');

/**
 * Everything that could sit beside pain, each as { id, name, value(date) → number | null, fmt }: the
 * things you log (0 on a check-in day without them), the check-in's own scores, and steps and sleep.
 */
function candidates(data, factors, checked) {
  const out = [];
  for (const f of factors) {
    if (f.isArchived) continue;
    const amounts = amountsByDate(data.factorLogs, f.id);
    if ([...amounts.values()].filter(v => v > 0).length < 3) continue;
    out.push({ id: f.id, name: f.name, factor: f, goodHigh: f.role === 'helper', value: d => (checked.has(d) ? amounts.get(d) ?? 0 : null), fmt: v => (v ? fmtAmount(f, v) : 'None') });
  }
  const score = (id, name, get, goodHigh, more) => {
    const by = new Map(data.dailyEntries.filter(e => get(e) != null).map(e => [e.date, get(e)]));
    if (by.size >= 5) out.push({ id, name, score: true, goodHigh, more, value: d => by.get(d) ?? null, fmt: v => `${v}/10` });
  };
  // Routines done: sessions finished that day (0 on a check-in day without one)
  const sessions = new Map();
  for (const c of data.routineCompletions ?? []) if (c.completed) { const d = c.date ?? (c.timestamp && localDate(new Date(c.timestamp))); if (d) sessions.set(d, (sessions.get(d) ?? 0) + 1); }
  if (sessions.size >= 3) out.push({ id: 'routines', name: 'Routines', goodHigh: true, more: 'more routines', less: 'fewer routines', value: d => (checked.has(d) ? sessions.get(d) ?? 0 : sessions.get(d) ?? null), fmt: v => (v ? `${v} done` : 'None') });
  score('stress', 'Stress', e => e.stressScore, false, 'higher stress');
  score('sleep', 'Sleep', e => e.sleepQuality, true, 'better sleep');
  score('food', 'Eating', e => e.dietScore, true, 'eating better');
  // Your own sliders, each with which end is good
  for (const c of data.settings?.customSliders ?? []) score(`c:${c.id}`, c.name, e => e.custom?.[c.id], c.good !== 'low', `${c.good === 'low' ? 'lower' : 'higher'} ${lower(c.name)}`);
  // Moving when nudged: on a day with a nudge, how many were answered by moving
  const nudged = new Map();
  for (const e of data.reminderEvents ?? []) {
    if (!e.firedAt) continue;
    const d = localDate(new Date(e.firedAt));
    nudged.set(d, (nudged.get(d) ?? 0) + (e.outcome === 'moved' || e.outcome === 'already_moved' ? 1 : 0));
  }
  if (nudged.size >= 5 && [...nudged.values()].some(Boolean)) out.push({ id: 'nudges', name: 'Moved when nudged', goodHigh: true, more: 'moving when nudged', value: d => nudged.get(d) ?? null, fmt: v => `${v} time${v === 1 ? '' : 's'}` });
  // The rest of Apple Health: workouts, walking, stand hours, exercise minutes, heart rate
  const healthOn = new Map((data.healthDays ?? []).map(d => [d.date, d]));
  for (const hl of HEALTH_LINES.filter(x => x.key !== 'workouts')) { // workouts already count as Exercise
    const vals = new Map([...healthOn].map(([d, row]) => [d, hl.value(row)]).filter(([, v]) => v != null));
    if (vals.size < 5) continue;
    out.push({ id: `h-${hl.key}`, name: hl.title, goodHigh: !hl.warm, more: `${hl.warm ? 'a higher' : 'more'} ${lower(hl.title)}`, value: d => vals.get(d) ?? null, fmt: v => hl.fmt(v, {}) });
  }
  for (const d of DERIVED.filter(x => x.id !== 'derived-intensity')) {
    const vals = d.values(data);
    if (vals.size < 5) continue;
    out.push({ id: d.id, name: d.name, goodHigh: true, more: d.phrase, value: x => (vals.has(x) ? vals.get(x) : d.sparse ? null : checked.has(x) ? 0 : null), fmt: v => d.fmt(v) });
  }
  return out;
}

/**
 * The diary as the immersive chart draws it.
 * days: [{ date, pain }] from the first check-in (or a year back) to today.
 * context: the rest of what's recorded, in the same shape, for drawing (not tested as links).
 * lines: up to four things that rise or fall with pain, strongest first, as { id, name, r, bad, values }
 *   with values 0 to 1 a day (scaled to their own highest) or null, and a sentence about each.
 * stops: the moments, oldest first, as { id, i, kind, kicker, title, body, tone, lineId? }.
 */
export function storyOf(data, factors, today, engine = null) {
  const entries = data.dailyEntries.filter(e => e.painScore != null && e.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  if (!entries.length) return null;
  const first = [entries[0].date, addDays(today, 1 - MAX_DAYS)].sort()[1];
  const n = daysBetween(first, today) + 1;
  const dates = Array.from({ length: n }, (_, i) => addDays(first, i));
  const pain = painByDate(entries);
  const days = dates.map(date => ({ date, pain: pain.get(date) ?? null }));
  const checked = new Set(data.dailyEntries.map(e => e.date));
  const inView = entries.filter(e => e.date >= first);

  // The things that move with pain, tested on the same day, the day after and two days after (pain can
  // follow a long day by a day or two). Each keeps the delay that tells it best: the same day unless a
  // later one is clearly stronger. Kept only when it's unlikely to be chance (p under 0.2, labelled by how
  // sure), the surest first. Each line is scaled to its own busiest day so the shapes compare.
  // Days run in streaks, so each test counts days as fewer than they are (seriesCorrelate); trying three
  // delays triples the p-value; and with many things tested at once, the p-values are adjusted so few
  // of the links shown are flukes (Benjamini–Hochberg).
  const painAt = days.map(d => d.pain);
  const rhoPain = autocorrelation(painAt);
  const tested = candidates(data, factors, checked)
    .map(c => {
      const raw = dates.map(d => c.value(d)), rho = autocorrelation(raw);
      const lags = [0, 1, 2].map(lag => seriesCorrelate(raw.flatMap((v, k) => (v == null || painAt[k + lag] == null ? [] : [[v, painAt[k + lag]]])), rho, rhoPain));
      if (!lags[0] && !lags[1]) return null;
      let lag = 0;
      for (const l of [1, 2]) if (lags[l] && (!lags[lag] || (lags[l].p < lags[lag].p / 2 && Math.abs(lags[l].r) > Math.abs(lags[lag].r)))) lag = l;
      const best = lags[lag];
      return best ? { ...c, raw, lag, r: best.r, p: Math.min(1, best.p * 3), n: best.n } : null;
    })
    .filter(Boolean);
  adjustMany(tested.map(c => c.p)).forEach((p, i) => { tested[i].p = p; });
  const asLine = c => {
      const max = Math.max(...c.raw.filter(v => v != null), 1e-9);
      // Where to read more about it: its own page
      const href = c.factor ? `#/factor/${c.id}` : c.id === 'stress' ? '#/score/stressScore' : c.id === 'sleep' ? '#/score/sleepQuality' : `#/insight/lag.${c.id}.0`;
      return {
        id: c.id, name: c.name, more: c.more ?? MORE[c.id] ?? lower(c.name), less: c.less, goodHigh: c.goodHigh, r: c.r, p: c.p, lag: c.lag, sure: sureness(c.p), bad: c.r > 0, measure: c.factor?.measureType ?? (c.score ? 'score' : 'derived'),
        values: c.raw.map(v => (v == null ? null : v / max)), raw: c.raw, fmt: c.fmt, href, ...linkWords(c, painAt),
      };
    };
  const linked = c => Math.abs(c.r) >= LINK_MIN && c.p < LINK_P;
  // With the pattern engine's results, the links are its findings (Moderate or Strong), in its order, with
  // its delay and words, so this view says what Patterns says; without them, the correlations above
  const found = engine && new Map(engine.findings.filter(f => f.kind === 'subject').map((f, k) => [f.r.id, { r: f.r, k }]));
  const lines = found
    ? tested.filter(c => found.has(c.id)).sort((a, b) => found.get(a.id).k - found.get(b.id).k).slice(0, LINES).map(c => {
      const { r } = found.get(c.id), x = r.headline;
      return { ...asLine({ ...c, lag: x.lag }), sure: x.confidence, bad: x.diff > 0, title: subjectTitle(r, x), body: subjectSentence(r, x), href: r.href };
    })
    : tested.filter(linked).sort((a, b) => a.p - b.p).slice(0, LINES).map(asLine);
  // Everything else recorded stays on the chart as context: drawn softly, brought forward on a day it was
  // out of the ordinary, but never called a link (sure: null). Closest to pain first, up to twelve in all; the view shows six unless more are switched on.
  const context = tested.filter(c => !lines.some(l => l.id === c.id)).sort((a, b) => a.p - b.p).slice(0, Math.max(0, 12 - lines.length))
    .map(c => ({ ...asLine(c), sure: null }));
  const all = [...lines, ...context];

  const i = d => daysBetween(first, d);
  const stops = [];
  // Where it hurt that day (the two worst places marked) and the day's note, in your own words
  const entryOn = new Map(data.dailyEntries.map(e => [e.date, e]));
  const marksOn = new Map();
  const entryById = new Map(data.dailyEntries.map(e => [e.id, e]));
  for (const m of data.painMarkers ?? []) {
    const e = entryById.get(m.dailyEntryId);
    if (e && regionById[m.regionId]) marksOn.set(e.date, [...(marksOn.get(e.date) ?? []), m]);
  }
  const where = d => {
    const ms = (marksOn.get(d) ?? []).sort((a, b) => (b.intensity ?? 0) - (a.intensity ?? 0));
    // "Lower back, left" and "Lower back, right" read as "Lower back, both sides"
    const parts = new Map();
    for (const m of ms) {
      const [part, side] = regionById[m.regionId].displayName.split(', ');
      parts.set(part, [...new Set([...(parts.get(part) ?? []), side].filter(Boolean))]);
    }
    const names = [...parts].slice(0, 2).map(([part, sides]) => (sides.length > 1 ? `${part}, both sides` : sides[0] && sides[0] !== 'centre' ? `${part}, ${sides[0]}` : part));
    return names.length ? `${names.join(' and ')}. ` : '';
  };
  const quote = d => {
    const t = (entryOn.get(d)?.notes ?? '').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    const first = t.match(/^.{12,}?[.!?](?=\s|$)/)?.[0] ?? t;
    return first.length > 90 ? `${first.slice(0, 88).replace(/\s+\S*$/, '')}…` : first;
  };
  // Flares: the worst day of each, with what was above its usual on that day or the one before
  // The worst four, then in order, so a run of middling flares doesn't crowd out the ones that mattered
  const flares = flareEpisodes(inView, (data.flares ?? []).filter(f => f.timestamp?.slice(0, 10) >= first))
    .map((f, k) => ({ ...f, k })).sort((a, b) => b.peakPain - a.peakPain || b.k - a.k).slice(0, 4).sort((a, b) => a.k - b.k);
  const peaks = new Set();
  for (const f of flares) {
    let at = f.start;
    for (let d = f.start; d <= f.end; d = addDays(d, 1)) if ((pain.get(d) ?? 0) > (pain.get(at) ?? 0)) at = d;
    peaks.add(at);
    // Named in the headline only when it's a tested link; anything else that stood out goes in the sentence
    // ...and never something done to help (a stretch, a routine): those tend to follow pain, not cause it.
    // Looked for on the day, the day before, and two days before for a link that runs two days late.
    const back = l => [0, 1, ...(l.lag === 2 ? [2] : [])];
    const before = lines.filter(l => l.bad && !l.goodHigh).find(l => back(l).some(b => aboveUsual(l, i(at) - b)));
    const p = pain.get(at) ?? f.peakPain;
    const from = before ? i(at) - back(before).find(b => aboveUsual(before, i(at) - b)) : null;
    const extra = standout(all, i(at), 1, before?.id);
    const lead = before ? { line: before.id, i: from } : extra.items[0] ? { line: extra.items[0].id, i: extra.items[0].day } : null;
    stops.push({
      id: `flare.${at}`, i: i(at), kind: 'flare', tone: 'bad', kicker: f.days > 1 ? `Flare-up · ${f.days} days` : 'Flare-up',
      title: before ? `A flare-up after ${lower(before.name)}` : `A flare-up to ${p}/10`,
      body: `${f.days > 1 ? `The worst of ${f.days} days. ` : ''}${where(at)}${before ? `Pain reached ${p}/10, ${when(i(at) - from, before)}. ` : ''}${extra.text || 'Nothing else you logged stood out.'}`,
      lineId: lead?.line, relevant: extra.items.map(x => x.id), quote: quote(at) ?? quote(addDays(at, -1)),
      callout: lead
        ? { from: lead, to: { i: i(at) }, text: `${nameOf(all, lead.line)} ${fmtOf(all, lead)}${dayWord(i(at) - lead.i, lead.line)}` }
        : { to: { i: i(at) }, text: `${p}/10` },
    });
  }
  // Unusual days: far from the week around them, either way
  const odd = [];
  inView.forEach((e, k) => {
    if (peaks.has(e.date)) return;
    const near = inView.slice(Math.max(0, k - 3), k).concat(inView.slice(k + 1, k + 4)).map(x => x.painScore);
    if (near.length < 4) return;
    const m = mean(near), gap = e.painScore - m;
    if (Math.abs(gap) >= 2.5) odd.push({ e, m, gap });
  });
  for (const { e, m, gap } of odd.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).slice(0, 4)) {
    const k = i(e.date), extra = standout(all, k, Math.sign(gap));
    const tested = oddLine(lines, k, gap);
    const lead = tested ? { line: tested.id, i: k } : extra.items[0] ? { line: extra.items[0].id, i: extra.items[0].day } : null;
    stops.push({
      id: `odd.${e.date}`, i: k, kind: 'odd', tone: gap > 0 ? 'bad' : 'good', kicker: gap > 0 ? 'Unusually hard day' : 'Unusually good day',
      title: gap > 0 ? 'A much harder day than those around it' : 'A much better day than those around it',
      quote: quote(e.date),
      body: `${e.painScore}/10, against about ${round1(m)} either side. ${gap > 0 ? where(e.date) : ''}${extra.text || 'Nothing else you logged stood out.'}`,
      lineId: lead?.line, relevant: extra.items.map(x => x.id),
      callout: lead ? { from: lead, to: { i: k }, text: `${nameOf(all, lead.line)} ${fmtOf(all, lead)}${dayWord(k - lead.i, lead.line)}` } : { to: { i: k }, text: `${e.painScore}/10` },
    });
  }
  // The calmest five days in a row with at least four check-ins, once there are a few weeks
  if (inView.length >= 14) {
    let best = null;
    for (let k = 0; k + 4 < n; k++) {
      const ps = days.slice(k, k + 5).map(d => d.pain).filter(p => p != null);
      if (ps.length >= 4 && (!best || mean(ps) < best.m)) best = { k, m: mean(ps) };
    }
    if (best && !stops.some(s => s.i >= best.k && s.i <= best.k + 4 && s.tone === 'bad')) {
      const helper = lines.find(l => !l.bad && days.slice(best.k, best.k + 5).some((_, j) => aboveUsual(l, best.k + j)));
      stops.push({
        id: `calm.${dates[best.k]}`, i: best.k + 2, span: [best.k, best.k + 4], kind: 'calm', tone: 'good', kicker: 'Calmest stretch',
        title: helper ? `Your calmest days came with ${lower(helper.name)}` : 'Your calmest five days',
        body: `Five days averaging ${round1(best.m)}.`, lineId: helper?.id,
        callout: { to: { i: best.k + 2 }, text: `Averaged ${round1(best.m)}/10` },
      });
    }
  }
  stops.sort((a, b) => a.i - b.i);
  return { days, lines, context, stops, first, today };
}

/** A sentence for a line: how pain ran on its higher days against its lower ones. */
function linkWords(c, painAt) {
  const pairs = c.raw.flatMap((v, k) => (v == null || painAt[k + c.lag] == null ? [] : [[v, painAt[k + c.lag]]]));
  const vals = pairs.map(p => p[0]).sort((a, b) => a - b);
  const cut = c.score || c.id.startsWith('derived') ? vals[Math.floor(vals.length / 2)] : 0;
  const hi = pairs.filter(([v]) => v > cut).map(p => p[1]), lo = pairs.filter(([v]) => v <= cut).map(p => p[1]);
  const name = lower(c.name);
  // "More pain with long sitting", "Less pain with better sleep": scores and counts read as more or better
  const what = c.more ?? MORE[c.id] ?? name, after = ['', 'the day after ', 'two days after '][c.lag];
  const title = `${c.r > 0 ? 'More' : 'Less'} pain ${after || 'with '}${what}`;
  // Too few days either side to put numbers on it: the title says it all
  if (hi.length < 2 || lo.length < 2) return { title, body: null };
  const [a, b] = [round1(mean(hi)), round1(mean(lo))];
  const more = c.score || c.id.startsWith('derived');
  const body = !c.lag
    ? (more ? `Pain averages ${a} on days with more ${name} and ${b} on days with less.` : `Pain averages ${a} on days with ${name} and ${b} without.`)
    : `${c.lag === 1 ? 'The day after' : 'Two days after'} ${more ? `more ${name}` : name}, pain averages ${a}, against ${b} otherwise.`;
  return { title, body };
}

const nameOf = (lines, id) => lines.find(l => l.id === id)?.name ?? '';
const fmtOf = (lines, { line, i }) => { const l = lines.find(x => x.id === line); return l ? l.fmt(l.raw[i]) : ''; };
// A check-in's sleep score is about the night before it, so sleep reads a night further back
const dayWord = (back, id) => (id === 'sleep' ? [' the night before', ' two nights before', ' three nights before'][back] : ['', ' the day before', ' two days before'][back]);
const when = (back, l) => `${['on a day with', 'the day after', 'two days after'][back]} more ${lower(l.name)} than usual`;

/**
 * What else was out of the ordinary on day k, the day before, or two days before for something whose link
 * with pain runs two days late: up to two things, each in the direction that went with the day's pain
 * (dir 1 for a bad day: more of what goes with pain, less sleep or steps; -1 for a good day, the other way).
 * Returns { text, items: [{ id, day }] }: the sentence says which way each went and when, and the view
 * brings forward exactly the lines it names. skip: a line already named in the headline.
 */
export function standout(lines, k, dir, skip) {
  const items = [];
  for (const l of lines) {
    if (l.id === skip || items.length >= 2) continue;
    const vs = l.raw.filter(x => x != null && (l.measure === 'score' || l.measure === 'derived' || x > 0)).sort((a, b) => a - b);
    if (vs.length < 6) continue;
    const lo = vs[Math.floor(vs.length / 4)], hi = vs[Math.floor((3 * vs.length) / 4)];
    if (lo === hi) continue;
    // Which way counts as worse for this line: by its link with pain if it has a clear one, else by its kind
    const worseHigh = l.sure ? l.bad : !l.goodHigh;
    // Its own delay first, if it has a tested one, then the others
    const backs = [...new Set([l.sure ? l.lag : 0, 0, 1, ...(l.lag === 2 ? [2] : [])])];
    for (const back of backs) {
      const x = l.raw[k - back];
      if (x == null) continue;
      const high = x > hi, low = x < lo && (l.measure === 'score' || l.measure === 'derived');
      if ((high || low) && (high === worseHigh) === (dir > 0)) { items.push({ id: l.id, day: k - back, up: high, text: `${lower(l.name)} (${l.fmt(x)}${dayWord(back, l.id)})` }); break; }
    }
  }
  const up = items.filter(x => x.up).map(x => x.text), down = items.filter(x => !x.up).map(x => x.text);
  const parts = [up.length ? `more ${up.join(' and ')} than usual` : '', down.length ? `${up.length ? 'and ' : ''}less ${down.join(' and ')}${up.length ? '' : ' than usual'}` : ''].filter(Boolean);
  const text = parts.length ? `${parts.join(', ')}.` : '';
  return { text: text && `${text[0].toUpperCase()}${text.slice(1)}`, items };
}

/** On an unusual day, the line that was most out of the ordinary in the same direction as pain, if any. */
function oddLine(lines, k, gap) {
  return lines.find(l => (gap > 0) === l.bad && aboveUsual(l, k)) ?? null;
}

/** Whether a line was above its usual (its median on days it was there) on day k. */
function aboveUsual(line, k) {
  const v = line.raw[k];
  if (v == null || v <= 0) return false;
  const present = line.raw.filter(x => x != null && x > 0).sort((a, b) => a - b);
  return v >= present[Math.floor(present.length / 2)];
}

/** Rolling average pain over the week up to each day, for the trend drawn under the line. */
export function weekTrend(days) {
  return days.map((_, k) => {
    const ps = days.slice(Math.max(0, k - 6), k + 1).map(d => d.pain).filter(p => p != null);
    return ps.length >= 3 ? mean(ps) : null;
  });
}

// Things that read as sitting still, by name
// "2 h 18 min" kept on one line
const keep = t => t.replace(/ /g, '\u00a0');

const SITTING = /\b(sit|sitting|sat|desk|chair|computer|screen|laptop|driv|commut|couch|sofa|gaming|tv)\w*/i;

/**
 * One thing to act on now, or null: still for a long while when sitting goes with more pain, something
 * that goes with pain above its usual two check-ins running, or pain climbing three check-ins in a row.
 * { key, title, body, lineId? }: the key changes when the situation does, so a dismissed one can come back.
 */
export function liveSignal({ story, risks = [], stillMin = null, movedAt = null, today, sit = null }) {
  if (!story) return null;
  const sitLine = story.lines.find(l => l.bad && SITTING.test(l.name));
  // A day's sitting near the limit your check-ins point to (sit: { factor, limitMin, lag, sat })
  if (sit) {
    const line = story.lines.find(l => l.id === sit.factor.id) ?? sitLine;
    const { title, body } = sitNudge({ limitMin: sit.limitMin, sat: sit.sat, lag: sit.lag });
    return { key: `sit.${today}`, kind: 'still', lineId: line?.id, title, body, note: `About ${keep(sitHours(sit.sat))} today` };
  }
  const moveLine = story.lines.find(l => !l.bad && /exercise|steps|walk|routine|stretch|move/i.test(l.name));
  if (stillMin != null && stillMin >= 60 && (sitLine || moveLine)) {
    return {
      key: `still.${movedAt ?? today}`, kind: 'still', lineId: (sitLine ?? moveLine).id,
      title: sitLine ? 'Your pain tends to rise as you sit longer' : 'Your pain tends to ease when you move',
      body: `You’ve been still for ${keep(fmtMinutes(stillMin))}. A routine now can help.`, note: `Still for ${keep(fmtMinutes(stillMin))}`,
    };
  }
  const risk = risks[0];
  if (risk) {
    const line = story.lines.find(l => l.id === risk.factor.id);
    return {
      key: `risk.${risk.factor.id}.${today}`, kind: 'risk', lineId: line?.id, factorId: risk.factor.id,
      title: `${risk.factor.name} is above your usual`, body: 'Two check-ins running. That’s come before worse pain for you.', note: 'Up two check-ins running',
    };
  }
  const logged = story.days.filter(d => d.pain != null).slice(-3);
  if (logged.length === 3 && logged.at(-1).date >= addDays(today, -1) && logged[0].pain < logged[1].pain && logged[1].pain < logged[2].pain && logged[2].pain - logged[0].pain >= 2) {
    return { key: `climb.${logged.at(-1).date}`, kind: 'climb', title: 'Your pain is starting to climb', body: 'Up three check-ins in a row. A routine today can help.', note: `Up from ${logged[0].pain} to ${logged[2].pain}` };
  }
  return null;
}
