// The summary for a clinician: what it says (from the pattern engine) and how it sits on the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { clinicianModel, clinicianPdf, clinicianFilename, DISCLAIMER } from '../web/lib/clinician.js';
import { pdfDoc, measure, wrap } from '../web/lib/pdf.js';
import { analyse, seeded } from '../web/lib/engine.js';

const day = i => new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10);

/** A diary of n days: pain around 3, sitting most days, flares where asked, notes and markers as given. */
function diary(n, { flares = [], notes = {}, markers = [], health = true } = {}) {
  const rand = seeded(`clin|${n}`);
  const dailyEntries = Array.from({ length: n }, (_, i) => ({
    id: `e${i}`, date: day(i), painScore: flares.some(([a, b]) => i >= a && i <= b) ? 6 : Math.max(0, Math.min(10, Math.round(2 + rand() * 2 + (i % 7 === 5 ? 1 : 0)))),
    stressScore: Math.round(rand() * 10), sleepQuality: Math.round(rand() * 10), notes: notes[i] ?? '',
  }));
  const factors = [{ id: 'sit', name: 'Long sitting', role: 'trigger', measureType: 'minutes' }, { id: 'surf', name: 'Surfing', role: 'helper', measureType: 'minutes', category: 'exercise' }];
  const factorLogs = [];
  for (let i = 0; i < n; i++) {
    if (rand() < 0.7) factorLogs.push({ id: `s${i}`, factorId: 'sit', date: day(i), value: 120 + Math.round(rand() * 300) });
    if (rand() < 0.25) factorLogs.push({ id: `u${i}`, factorId: 'surf', date: day(i), value: 45 });
  }
  const painMarkers = markers.map(([i, regionId], k) => ({ id: `m${k}`, dailyEntryId: `e${i}`, regionId, intensity: 5 }));
  const healthDays = health ? dailyEntries.map((e, i) => ({ date: e.date, steps: 4000 + Math.round(rand() * 6000) })) : [];
  const routines = [{ id: 'r1', name: 'Mobility', isArchived: false, items: [{ name: 'Cat-cow' }, { name: 'Bird dog' }] }];
  return { data: { dailyEntries, factorLogs, painMarkers, healthDays, routines, routineCompletions: [], reminderEvents: [], settings: {} }, factors, today: day(n - 1) };
}

/** Lays the summary out with every piece of text recorded, so the margins and pages can be checked. */
function laidOut(model, paper = 'a4') {
  const texts = [];
  let page = -1;
  const makeDoc = opts => {
    const d = pdfDoc(opts);
    const add = d.addPage.bind(d), text = d.text.bind(d), on = d.onPage.bind(d);
    d.addPage = () => { page = d.pageCount; return add(); };
    d.onPage = (k, draw) => { const was = page; page = k; on(k, draw); page = was; return d; };
    d.text = (x, y, s, o = {}) => { texts.push({ page, x, y, s, size: o.size ?? 9, w: measure(s, o.size ?? 9, o.bold), align: o.align ?? 'left' }); return text(x, y, s, o); };
    return d;
  };
  const bytes = clinicianPdf(model, { paper, makeDoc });
  return { bytes, texts };
}

function checkPage({ bytes, texts }, paper = 'a4') {
  const [W, H] = paper === 'letter' ? [612, 792] : [595.28, 841.89];
  const M = 18 * 72 / 25.4;
  const pdf = String.fromCharCode(...bytes);
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.trimEnd().endsWith('%%EOF'));
  // Each object starts where the cross-reference table says it does
  const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
  const offsets = pdf.slice(xref).match(/(\d{10}) 00000 n/g).map(x => Number(x.slice(0, 10)));
  offsets.forEach((o, k) => assert.ok(pdf.startsWith(`${k + 1} 0 obj`, o), `object ${k + 1}`));
  for (const t of texts) {
    const left = t.align === 'right' ? t.x - t.w : t.align === 'center' ? t.x - t.w / 2 : t.x;
    assert.ok(left >= M - 0.5 && left + t.w <= W - M + 0.5, `"${t.s}" runs past the margin`);
    assert.ok(t.y >= M - 1 && t.y <= H - M + 8, `"${t.s}" runs off the page`);
    assert.ok(!/[—]|%/.test(t.s), `"${t.s}" has an em dash or a percentage`);
  }
  // A section heading is never the last thing on its page
  const pages = Math.max(...texts.map(t => t.page)) + 1;
  for (let p = 0; p < pages; p++) {
    const body = texts.filter(t => t.page === p && !/^Generated |^Page \d/.test(t.s)).sort((a, b) => a.y - b.y);
    assert.ok(body.length, `page ${p + 1} is empty`);
    assert.notEqual(body.at(-1).size, 10.5, `"${body.at(-1).s}" sits alone at the foot of page ${p + 1}`);
  }
  return pages;
}

test('a new diary of five days: most sections left out, and no associations yet', () => {
  const { data, factors, today } = diary(5);
  const m = clinicianModel(data, factors, { today, locale: 'en-GB' });
  const acts = m.sections.find(s => s.heading === 'Activities and exposures vs pain');
  assert.equal(acts.kind, 'text');
  assert.equal(acts.lines[0], 'No clear associations yet (5 days recorded).');
  assert.ok(!m.sections.some(s => s.heading?.startsWith('Pain location')));
  assert.equal(m.sections.at(-1).lines[0], DISCLAIMER);
  assert.equal(checkPage(laidOut(m)), 1);
});

test('120 days with three flares, on Letter paper', () => {
  const { data, factors, today } = diary(120, { flares: [[20, 22], [60, 61], [100, 103]] });
  const m = clinicianModel(data, factors, { today, locale: 'en-US' });
  assert.equal(m.figures[2][1], '3');
  const fl = m.sections.find(s => s.kind === 'flares');
  assert.equal(fl.items.length, 3);
  assert.match(fl.items[0].lead, /peak 6\/10\.$/);
  assert.match(m.chart.caption, /No flare since/);
  checkPage(laidOut(m, 'letter'), 'letter');
});

test('without Apple Health the header and observations leave it out', () => {
  const { data, factors, today } = diary(40, { health: false });
  const m = clinicianModel(data, factors, { today, locale: 'en-GB' });
  assert.ok(!m.header.join(' ').includes('Apple Health'));
  assert.ok(!JSON.stringify(m.sections).includes('steps'));
  const off = clinicianModel(diary(40).data, factors, { today, locale: 'en-GB', health: false });
  assert.ok(!off.header.join(' ').includes('Apple Health'));
  checkPage(laidOut(m));
});

test('leg and foot symptoms come first, stated with their dates', () => {
  const { data, factors, today } = diary(30, { notes: { 12: 'Pins and needles and some numbness down the leg' }, markers: [[12, 'sole_left'], [3, 'lower_back_centre']] });
  const m = clinicianModel(data, factors, { today, locale: 'en-GB' });
  assert.equal(m.sections[0].heading, 'Flares and neurological symptoms');
  const text = m.sections[0].items.map(i => i.text).join(' ');
  assert.match(text, /sole of foot, left on 17 Jan/i);
  assert.match(text, /numbness and pins and needles on 17 Jan|pins and needles and numbness on 17 Jan/);
  // Notes only go in when asked, and only from high-pain and flare days
  assert.ok(!JSON.stringify(m).includes('down the leg'));
  checkPage(laidOut(m));
});

test('the filename carries the date and nothing else', () => {
  assert.equal(clinicianFilename('2026-12-13'), 'back-pain-summary-2026-12-13.pdf');
});

test('long words and lines wrap inside their width', () => {
  for (const line of wrap('Supercalifragilisticexpialidocious and more words besides, set in a narrow column', 60, 9)) assert.ok(measure(line, 9) <= 60.01);
});

const EXPORT = new URL('../audit/context/back-story-data-2026-12-13.json', import.meta.url);
test('the 46-day export matches the reference summary and the Patterns screens', { skip: !existsSync(EXPORT) }, () => {
  const data = JSON.parse(readFileSync(EXPORT, 'utf8'));
  data.settings ??= {};
  const today = '2026-12-12';
  const m = clinicianModel(data, data.factors, { today, locale: 'en-GB' });
  assert.deepEqual(m.figures.map(f => f[1]), ['2.2 / 10', '1 to 5', '1', '5 of 46']);
  assert.equal(m.chart.caption, 'Average pain fell from 2.5 (28 Oct to 19 Nov) to 2.0 (20 Nov to 12 Dec). No flare since 7 Nov.');
  const loc = m.sections.find(s => s.heading?.startsWith('Pain location'));
  assert.deepEqual(loc.rows[1], ['Lower back, left', '5 days, avg 3.4', '4 days, avg 1.8']);
  assert.match(m.sections[0].items.map(i => i.text).join(' '), /tingling and numbness on 7 Nov/);
  // Every activity row shows the engine's own numbers, as the Patterns screens do
  const r = analyse(data, data.factors, { today });
  const acts = m.sections.find(s => s.heading === 'Activities and exposures vs pain');
  for (const row of acts.rows) {
    const s = r.subjects.find(x => x.name === row[0]);
    assert.ok(s?.headline, row[0]);
    assert.equal(row[1], String(s.n));
    // The same tier as the app, the middle one said plainly
    assert.ok(row[5].startsWith(s.headline.confidence === 'Worth watching' ? 'Worth watching, not yet confirmed' : s.headline.confidence), row[5]);
  }
  assert.ok(acts.rows.some(x => x[0] === 'Long sitting'));
  assert.match(acts.sub, /Worth watching is a consistent difference/);
  assert.equal(checkPage(laidOut(m)), 2);
});
