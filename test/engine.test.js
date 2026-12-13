import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { analyse, seeded, readableCut, cutWords, quantile, spearman } from '../web/lib/engine.js';

// ---------- Synthetic diaries ----------
// 60 days from a Monday, pain around 3 with some noise, and items planted with known effects.

const START = '2026-01-05'; // a Monday
const day = i => new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10);
const weekday = i => (1 + i) % 7; // 0 Sunday

/**
 * items: [{ id, measureType, on(i, rand) → amount (0 for none) }]; effect(i, amounts) → pain shift for day i.
 * amounts is a Map id → array of amounts by day.
 */
function diary(seed, items, effect, { days = 60, noise = 1 } = {}) {
  const rand = seeded(`diary|${seed}`);
  const amounts = new Map(items.map(it => [it.id, Array.from({ length: days }, (_, i) => it.on(i, rand))]));
  const gauss = () => { let s = 0; for (let k = 0; k < 6; k++) s += rand(); return (s - 3) / Math.sqrt(0.5); };
  const dailyEntries = Array.from({ length: days }, (_, i) => {
    const p = 3 + effect(i, amounts) + gauss() * noise * 0.8;
    return { id: `e${i}`, date: day(i), painScore: Math.max(0, Math.min(10, Math.round(p))) };
  });
  const factorLogs = [];
  for (const it of items) amounts.get(it.id).forEach((v, i) => { if (v > 0) factorLogs.push({ id: `${it.id}${i}`, factorId: it.id, date: day(i), value: v }); });
  const factors = items.map(it => ({ id: it.id, name: it.name ?? it.id, role: it.role ?? 'trigger', measureType: it.measureType ?? 'yesno' }));
  return { data: { dailyEntries, factorLogs, painMarkers: [], healthDays: [], routineCompletions: [], reminderEvents: [], settings: {} }, factors };
}
const run = ({ data, factors }) => analyse(data, factors, { today: day(59) });
const subject = (r, id) => r.subjects.find(s => s.id === id);
const half = rand => (rand() < 0.5 ? 1 : 0);
const atLeast = (c, level) => ['Not enough data', 'Weak', 'Moderate', 'Strong'].indexOf(c) >= ['Not enough data', 'Weak', 'Moderate', 'Strong'].indexOf(level);

test('a same-day effect of a point is found, on the same day', () => {
  let hits = 0;
  for (let seed = 0; seed < 8; seed++) {
    const r = run(diary(seed, [{ id: 'x', on: (i, rand) => half(rand) }], (i, a) => a.get('x')[i] * 1.0));
    const s = subject(r, 'x');
    if (s.headline && s.headline.lag === 0 && s.headline.diff > 0.5 && atLeast(s.headline.confidence, 'Moderate')) hits++;
  }
  assert.ok(hits >= 7, `found in ${hits} of 8`);
});

test('a next-day effect is found on the next day, not the same day', () => {
  let hits = 0;
  for (let seed = 0; seed < 8; seed++) {
    const r = run(diary(seed, [{ id: 'x', on: (i, rand) => half(rand) }], (i, a) => (i > 0 ? a.get('x')[i - 1] * 1.2 : 0)));
    const s = subject(r, 'x');
    if (s.headline?.lag === 1 && s.headline.diff > 0.5) hits++;
    assert.ok(Math.abs(s.lags[0].diff) < Math.abs(s.lags[1].diff));
  }
  assert.ok(hits >= 6, `found in ${hits} of 8`);
});

test('an effect only above the top third shows as a threshold', () => {
  let hits = 0;
  for (let seed = 0; seed < 8; seed++) {
    const r = run(diary(seed, [{ id: 'sit', measureType: 'minutes', on: (i, rand) => (rand() < 0.85 ? 60 * (2 + Math.floor(rand() * 7)) : 0) }],
      (i, a) => (a.get('sit')[i] > 360 ? 1.4 : 0)));
    const s = subject(r, 'sit');
    if (s.threshold && s.threshold.cut >= 300 && s.threshold.cut <= 420 && s.threshold.diff > 0.5) hits++;
  }
  assert.ok(hits >= 6, `found in ${hits} of 8`);
});

test('an effect that is all weekends is marked as such and not left Strong', () => {
  let flagged = 0;
  for (let seed = 0; seed < 8; seed++) {
    // Done mostly at weekends; pain is higher at weekends whatever was done
    const r = run(diary(seed, [{ id: 'x', on: (i, rand) => (rand() < ([0, 6].includes(weekday(i)) ? 0.85 : 0.15) ? 1 : 0) }],
      i => ([0, 6].includes(weekday(i)) ? 1.5 : 0)));
    const s = subject(r, 'x');
    if (s.notes.some(n => n.kind === 'weekend') || !s.headline) flagged++;
    if (s.headline) assert.notEqual(s.headline.confidence, 'Strong');
  }
  assert.ok(flagged >= 7, `flagged or dropped in ${flagged} of 8`);
});

test('an effect that belongs to another item logged on the same days is noted', () => {
  let noted = 0;
  for (let seed = 0; seed < 8; seed++) {
    const r = run(diary(seed, [
      { id: 'cause', on: (i, rand) => half(rand) },
      // Logged on four in five of cause's days, and rarely otherwise
      { id: 'tag', on: () => 0 },
    ], (i, a) => a.get('cause')[i] * 1.3));
    // Build the tag from cause, then rerun
    const { data, factors } = diary(seed, [{ id: 'cause', on: (i, rand) => half(rand) }], (i, a) => a.get('cause')[i] * 1.3);
    const rand = seeded(`tag|${seed}`);
    const causeDays = new Set(data.factorLogs.map(l => l.date));
    data.dailyEntries.forEach((e, i) => { if (causeDays.has(e.date) ? rand() < 0.8 : rand() < 0.1) data.factorLogs.push({ id: `t${i}`, factorId: 'tag', date: e.date, value: 1 }); });
    factors.push({ id: 'tag', name: 'Tag', role: 'trigger', measureType: 'yesno' });
    const s = subject(analyse(data, factors, { today: day(59) }), 'tag');
    if (!s.headline || s.notes.some(n => n.kind === 'colog')) noted++;
    assert.ok(r);
  }
  assert.ok(noted >= 6, `noted or dropped in ${noted} of 8`);
});

test('a factor with no effect reaches Moderate in no more than a tenth of diaries', () => {
  let moderate = 0;
  const seeds = 60;
  for (let seed = 0; seed < seeds; seed++) {
    const r = run(diary(`null${seed}`, [
      { id: 'yes', on: (i, rand) => half(rand) },
      { id: 'mins', measureType: 'minutes', on: (i, rand) => (rand() < 0.7 ? 30 * (1 + Math.floor(rand() * 8)) : 0) },
    ], () => 0));
    for (const id of ['yes', 'mins']) if (subject(r, id).headline) moderate++;
  }
  assert.ok(moderate / (seeds * 2) <= 0.1, `${moderate} of ${seeds * 2} null factors reached Moderate`);
});

test('a factor logged three times says not enough data', () => {
  const r = run(diary(1, [{ id: 'x', on: i => ([5, 20, 40].includes(i) ? 1 : 0) }], (i, a) => a.get('x')[i] * 3));
  const s = subject(r, 'x');
  assert.equal(s.confidence, 'Not enough data');
  assert.equal(s.headline, null);
  assert.ok(r.thin.some(t => t.id === 'x'));
});

test('the same diary always gives the same answer', () => {
  const a = run(diary(3, [{ id: 'x', on: (i, rand) => half(rand) }], (i, m) => m.get('x')[i] * 0.6));
  const b = run(diary(3, [{ id: 'x', on: (i, rand) => half(rand) }], (i, m) => m.get('x')[i] * 0.6));
  assert.deepEqual(subject(a, 'x').lags, subject(b, 'x').lags);
});

test('days without a check-in are never counted as without', () => {
  const { data, factors } = diary(2, [{ id: 'x', on: (i, rand) => half(rand) }], () => 0);
  data.dailyEntries = data.dailyEntries.filter((_, i) => i % 3);
  const r = analyse(data, factors, { today: day(59) });
  const s = subject(r, 'x');
  assert.equal(s.lags[0].nWith + s.lags[0].nWithout, r.dates.length);
});

test('high-pain days are judged against the user, not a fixed number', () => {
  const low = { dailyEntries: Array.from({ length: 20 }, (_, i) => ({ id: `${i}`, date: day(i), painScore: i % 10 === 0 ? 4 : i % 3 === 0 ? 3 : 2 })), factorLogs: [], painMarkers: [], settings: {} };
  const r = analyse(low, [], { today: day(30) });
  assert.equal(r.high.cut, 4);
  const high = { ...low, dailyEntries: low.dailyEntries.map(e => ({ ...e, painScore: e.painScore + 4 })) };
  assert.equal(analyse(high, [], { today: day(30) }).high.cut, 8);
});

test('readable cuts and words', () => {
  assert.equal(readableCut(412, 'minutes'), 420);
  assert.equal(readableCut(52, 'minutes'), 50);
  assert.equal(cutWords(420, { unit: 'minutes' }), 'over 7 h');
  assert.equal(cutWords(2, { unit: 'count' }), '3 or more');
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.ok(Math.abs(spearman([1, 2, 3, 4], [10, 20, 30, 40]) - 1) < 1e-9);
});

test('a new leg or foot region in the second half is flagged', () => {
  const dailyEntries = Array.from({ length: 20 }, (_, i) => ({ id: `e${i}`, date: day(i), painScore: 3 }));
  const painMarkers = [
    ...dailyEntries.map((e, i) => ({ id: `m${i}`, dailyEntryId: e.id, regionId: 'lower_back_centre', intensity: 3 })),
    { id: 'foot', dailyEntryId: 'e15', regionId: 'sole_left', intensity: 4 },
  ];
  const r = analyse({ dailyEntries, factorLogs: [], painMarkers, settings: {} }, [], { today: day(30) });
  assert.deepEqual(r.newRegions.map(x => x.id), ['sole_left']);
  assert.ok(r.newRegions[0].leg);
});

// ---------- The user's own export (kept out of the repo; skipped where it isn't) ----------

const FILE = new URL('../audit/context/back-story-data-2026-12-13.json', import.meta.url);
test('regression: the 46-day export', { skip: !existsSync(FILE) && 'export not present' }, () => {
  const d = JSON.parse(readFileSync(FILE, 'utf8'));
  const r = analyse(d, d.factors, { today: '2026-12-12' });
  const by = name => r.subjects.find(s => s.name === name);
  assert.equal(r.dates.length, 46);
  assert.equal(Math.round(r.stats.mean * 10) / 10, 2.2);

  // Long sitting: a threshold around 7 hours, about 3.0 against 2.0, and before every high-pain day
  const sit = by('Long sitting');
  assert.ok(sit.threshold && sit.threshold.cut >= 390 && sit.threshold.cut <= 450, JSON.stringify(sit.threshold));
  assert.equal(Math.round(sit.threshold.meanWith * 10) / 10, 3.0);
  assert.ok(Math.abs(sit.threshold.meanWithout - 2.0) <= 0.2);
  assert.ok(sit.notes.some(n => n.kind === 'before' && /5 of 5/.test(n.text)));
  assert.deepEqual([0, 1, 2].map(l => Math.round(sit.lags[l].diff * 10) / 10), [0.1, 0.1, 0.6]);

  // Driving: about -0.75 the next day; a relabel offered only if it reaches Moderate
  const drive = by('Driving');
  assert.ok(Math.abs(drive.lags[1].diff + 0.75) < 0.05);
  assert.equal(drive.notes.some(n => n.kind === 'relabel'), !!drive.headline && drive.headline.diff < 0);

  // Drinking: 3 or more the same day about 2.6 against 1.9, and weekend-heavy
  const drink = by('Drinking');
  assert.equal(drink.threshold.words, '3 or more');
  assert.equal(drink.threshold.lag, 0);
  assert.equal(Math.round(drink.threshold.meanWith * 10) / 10, 2.6);
  assert.equal(Math.round(drink.threshold.meanWithout * 10) / 10, 1.9);
  assert.ok(drink.notes.some(n => n.kind === 'weekend'));

  // Where it hurt: the left lower back eases between halves; the left foot only in the first half
  const left = r.regions.find(x => x.id === 'lower_back_left');
  assert.ok(left.halves[1].mean < left.halves[0].mean);
  const foot = r.regions.find(x => x.id === 'sole_left');
  assert.ok(foot.halves[0].days >= 1 && foot.halves[1].days === 0 && foot.leg);

  // 5 min mobility: mostly early on
  assert.ok(by('5 min mobility').notes.some(n => n.kind === 'lapse') || by('Daily stretching & mobility').notes.some(n => n.kind === 'lapse'));

  // Reminders, flares, high-pain days
  assert.deepEqual(r.reminders, { fired: 20, acted: 2 });
  assert.equal(r.flares.length, 1);
  assert.equal(r.high.dates.length, 5);
});

test('every screen draws the same numbers: list rows, the card and the words come from one result', async () => {
  const { findingRows, subjectSentence, subjectTitle, pairTitle, pairSides, meta } = await import('../web/lib/engine-words.js');
  const { data, factors } = diary('screens', [
    { id: 'sit', name: 'Long sitting', on: (i, r) => (r() < 0.5 ? 1 : 0) },
    { id: 'walk', name: 'Walking', role: 'helper', on: (i, r) => (r() < 0.5 ? 1 : 0) },
  ], (i, a) => a.get('sit')[i] * 1.6 - a.get('walk')[i] * 1.2);
  const r = run({ data, factors });
  const rows = findingRows(r);
  for (const s of r.subjects.filter(x => x.headline)) {
    // What the card draws is the headline itself, not another lag or cut
    assert.equal(s.shown, s.headline);
    const row = rows.find(x => x.id === `subject.${s.id}`);
    assert.equal(row.title, subjectTitle(s));
    assert.equal(row.meta, meta(s.headline.nWith, s.headline.lag));
    assert.ok(subjectSentence(s).includes((Math.round(s.headline.meanWith * 10) / 10).toFixed(1)));
  }
  assert.ok(rows.some(x => x.id === 'subject.sit' && x.bad) && rows.some(x => x.id === 'subject.walk' && !x.bad));
  // A pair is told from the side whose gap runs the same way as the extra
  const c = { a: { name: 'Long sitting' }, b: { name: 'Yoga' }, means: { both: 2.9, aOnly: 3.3, bOnly: 2.7, neither: 2.1 }, extra: -1.2, confidence: 'Strong', cells: { both: 9 } };
  assert.deepEqual(pairSides(c).slice(0, 2), ['Long sitting', 'Yoga']);
  assert.equal(pairTitle(c), 'Long sitting goes with less pain on days with yoga');
});
