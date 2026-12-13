// The summary for a physio or doctor: one or two pages, every figure read from the pattern engine, every
// sentence a template filled from it, in the third person. clinicianModel works out what to say;
// clinicianPdf sets it on the page. Pure, tested in test/clinician.test.js.
import { engineFor } from './engine.js';
import { pts, signed, LAG_WORDS, subjectSentence } from './engine-words.js';
import { addDays, daysBetween, parseDate } from './dates.js';
import { pdfDoc, wrap, measure } from './pdf.js';

export const DISCLAIMER = 'All figures are self-reported. Differences are associations only and do not establish cause. This summary contains no diagnosis.';
const SYMPTOMS = [[/tingl/i, 'tingling'], [/numb/i, 'numbness'], [/pins and needles/i, 'pins and needles'], [/\bweak(ness)?\b/i, 'weakness'], [/bladder/i, 'bladder changes'], [/bowel/i, 'bowel changes']];
const RANK = { Strong: 4, Moderate: 3, 'Worth watching': 2, Weak: 1 };
const listWords = xs => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const lower = n => (/^[A-Z][a-z]*(?![A-Za-z]*[A-Z])\b/.test(n) ? n[0].toLowerCase() + n.slice(1) : n);
const days = n => `${n} ${n === 1 ? 'day' : 'days'}`;

/** The file's name: no names, just the day it was made. */
export const clinicianFilename = today => `back-pain-summary-${today}.pdf`;

/**
 * Everything the summary says, section by section, each left out when it has nothing in it.
 * opts: { today, from, name, dob, health, notes, locale }.
 */
export function clinicianModel(data, factors, { today, from = null, name = '', dob = '', health = true, notes = false, locale } = {}) {
  const day = d => parseDate(d).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const dayYear = d => parseDate(d).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const span = (a, b) => (a === b ? day(a) : a.slice(0, 7) === b.slice(0, 7) && locale?.startsWith?.('en-US') !== true
    ? `${parseDate(a).getDate()} to ${day(b)}` : `${day(a)} to ${day(b)}`);
  const src = health ? data : { ...data, healthDays: [] };
  const r = engineFor(src, factors, today, from);
  const n = r.dates.length;
  const model = { title: 'Lower back pain: patient-recorded summary', generated: dayYear(today), sections: [] };
  const healthIn = (src.healthDays ?? []).filter(d => d.date >= r.from && d.date <= r.to);
  model.header = [
    name || dob ? [name, dob ? `DOB ${dob}` : ''].filter(Boolean).join(' · ') : null,
    n ? [`${day(r.from)} to ${dayYear(r.to)}`, days(n) + ' recorded', `Self-reported daily via the Back Story app${healthIn.length ? ', with data from Apple Health' : ''}`].join(' · ') : 'No check-ins recorded in this period',
  ].filter(Boolean);
  if (!n) { model.sections.push({ kind: 'text', lines: [DISCLAIMER], quiet: true }); return model; }

  // Key figures
  const flares = r.flares.filter(f => f.days >= 2);
  model.figures = [
    ['Mean pain', `${pts(r.stats.mean)} / 10`],
    ['Range', `${r.stats.min} to ${r.stats.max}`],
    ['Flares (5+ for 2+ days)', String(flares.length)],
    r.high.cut != null ? [`Days at ${r.high.cut}+`, `${r.high.dates.length} of ${n}`] : null,
  ].filter(Boolean);

  // The chart, and a sentence under it
  const [h1, h2] = r.stats.halves;
  const moved = h2.length ? (r.stats.secondHalf < r.stats.firstHalf - 0.25 ? 'fell' : r.stats.secondHalf > r.stats.firstHalf + 0.25 ? 'rose' : 'level') : null;
  const lastFlare = flares.at(-1);
  model.chart = {
    from: r.from, to: r.to, pain: r.dates.map(d => [d, r.pain.get(d)]), flares: flares.map(f => [f.start, f.end]),
    caption: [
      moved && (moved === 'level'
        ? `Average pain was about the same in both halves: ${pts(r.stats.firstHalf)} (${span(h1[0], h1.at(-1))}) and ${pts(r.stats.secondHalf)} (${span(h2[0], h2.at(-1))}).`
        : `Average pain ${moved} from ${pts(r.stats.firstHalf)} (${span(h1[0], h1.at(-1))}) to ${pts(r.stats.secondHalf)} (${span(h2[0], h2.at(-1))}).`),
      lastFlare ? `No flare since ${day(lastFlare.end)}.` : 'No flares recorded.',
    ].filter(Boolean).join(' '),
  };

  // Flares, and symptoms worth a clinician's attention: leg or foot markers, words in the notes
  const entries = data.dailyEntries.filter(e => e.date >= r.from && e.date <= r.to);
  const legs = r.regions.filter(g => g.leg);
  const found = new Map();
  for (const e of entries) for (const [re, word] of SYMPTOMS) if (re.test(e.notes ?? '')) { if (!found.has(word)) found.set(word, []); found.get(word).push(e.date); }
  const symptomLines = [
    ...legs.map(g => `Pain marked in the ${lower(g.name)} on ${listWords([...g.halves[0].dates, ...g.halves[1].dates].map(day))}${!g.halves[1].days && h2.length ? ', not recorded since' : ''}.`),
    ...groupByDates(found).map(([words, ds]) => `The patient noted ${listWords(words)} on ${listWords(ds.map(day))}.`),
  ];
  const flareLines = flares.map(f => ({ lead: `${span(f.start, f.end)}, peak ${f.peakPain}/10.`, text: f.before.length ? `Logged in the 48 hours before: ${listWords(f.before.map(lower))}.` : 'Nothing logged in the 48 hours before.' }));
  if (symptomLines.length || flareLines.length) {
    model.sections.push({ kind: 'flares', heading: symptomLines.length ? 'Flares and neurological symptoms' : 'Flares', items: [...flareLines, ...symptomLines.map(text => ({ lead: null, text }))], first: symptomLines.length > 0 });
  }

  // Notes, when asked for: high-pain and flare days only, 200 characters each
  if (notes) {
    const flareDays = new Set(flares.flatMap(f => Array.from({ length: daysBetween(f.start, f.end) + 1 }, (_, k) => addDays(f.start, k))));
    const picked = entries.filter(e => e.notes?.trim() && (r.high.dates.includes(e.date) || flareDays.has(e.date)))
      .map(e => ({ lead: `${day(e.date)}:`, text: `“${e.notes.trim().replace(/\s+/g, ' ').slice(0, 200)}${e.notes.trim().length > 200 ? '…' : ''}”` }));
    if (picked.length) model.sections.push({ kind: 'flares', heading: 'Patient notes on high-pain days', items: picked });
  }

  // Where it hurt, in each half
  if (r.regions.length) {
    const cell = hf => (hf.days ? `${days(hf.days)}, avg ${pts(hf.mean)}` : 'None');
    model.sections.push({
      kind: 'table', heading: 'Pain location (body map entries)',
      columns: [['Region', 0.36], [span(h1[0], h1.at(-1)), 0.32], [h2.length ? span(h2[0], h2.at(-1)) : '', 0.32]],
      rows: r.regions.map(g => [g.name, cell(g.halves[0]), h2.length ? `${cell(g.halves[1])}${!g.halves[0].days && g.halves[1].days ? ' (new)' : ''}` : '']),
    });
  }

  // Activities against pain: the engine's tiers (Strong, Moderate, Worth watching), surest first, then most days
  const acts = r.subjects.filter(s => s.kind !== 'score' && !/sleep/i.test(s.id) && s.headline && !s.mergedInto)
    .sort((a, b) => RANK[b.headline.confidence] - RANK[a.headline.confidence] || b.n - a.n).slice(0, 8);
  model.sections.push(acts.length ? {
    kind: 'table', heading: 'Activities and exposures vs pain', sub: `Difference in mean pain on days with the factor vs days without. Positive means higher pain. ${acts.some(s => RANK[s.headline.confidence] >= 3) ? 'Strong and Moderate passed a test for chance across everything tracked. ' : ''}${acts.some(s => s.headline.confidence === 'Worth watching') ? 'Worth watching is a consistent difference that has not passed it yet.' : ''}`.trim(),
    columns: [['Factor', 0.2], ['Days logged', 0.09], ['Typical amount', 0.16], ['Same day', 0.09], ['Next day', 0.09], ['Notes', 0.37]],
    rows: acts.map(s => [s.name, String(s.n), typical(s), signed(s.lags[0].diff), signed(s.lags[1].diff), activityNote(s)]),
  } : { kind: 'text', heading: 'Activities and exposures vs pain', lines: [`No clear associations yet (${days(n)} recorded).`] });

  // The routine as it stands, and other things done
  const routines = (data.routines ?? []).filter(x => !x.isArchived && x.items?.length);
  const linked = new Set((data.routines ?? []).map(x => x.linkedFactorId).filter(Boolean));
  const loggedIn = new Set((data.factorLogs ?? []).filter(l => Number(l.value) > 0 && l.date >= r.from && l.date <= r.to).map(l => l.factorId));
  const other = factors.filter(f => f.category === 'exercise' && !f.routineId && !linked.has(f.id) && loggedIn.has(f.id)).map(f => f.name);
  if (routines.length || other.length) {
    model.sections.push({
      kind: 'table', heading: 'Current exercise routine', columns: [['Session', 0.26], ['Exercises', 0.74]],
      rows: [...routines.map(x => [x.name, x.items.map(i => i.name).join(', ')]), ...(other.length ? [['Other activity', other.join(', ')]] : [])],
    });
  }

  // Other observations, three at most
  const obs = [];
  const scores = r.subjects.filter(s => s.kind === 'score');
  const scoreFound = scores.filter(s => s.headline);
  for (const s of scoreFound.slice(0, 2)) obs.push(`${subjectSentence(s, s.headline)} (${s.headline.confidence.toLowerCase()}, ${LAG_WORDS[s.headline.lag]})`.replace(/\. \(/, ' (') + '.');
  if (!scoreFound.length && scores.length) obs.push(`Self-rated ${listWords(scores.map(s => lower(s.name === 'Sleep' ? 'sleep quality' : s.name)))} showed no clear association with pain.`);
  const steps = r.subjects.find(s => s.id === 'derived-steps');
  if (steps?.typical && steps.n >= 5 && !acts.includes(steps)) obs.push(`Median daily steps were about ${(Math.round(steps.typical / 100) * 100).toLocaleString(locale)}.`);
  if (r.reminders?.fired) obs.push(`Of ${r.reminders.fired} automated prompts to break up sitting, ${r.reminders.acted} ${r.reminders.acted === 1 ? 'was' : 'were'} acted on.`);
  if (r.painTypes?.length) obs.push(`Pain was most often described as ${listWords(r.painTypes.slice(0, 3).map(t => `${lower(t.name)} (${days(t.days)})`))}.`);
  if (obs.length) model.sections.push({ kind: 'text', heading: 'Other observations', lines: [obs.slice(0, 3).join(' ')] });

  model.sections.push({ kind: 'text', lines: [DISCLAIMER], quiet: true });
  // Symptoms come first when there are any: clinicians look there first
  const fl = model.sections.find(s => s.first);
  if (fl) model.sections = [fl, ...model.sections.filter(s => s !== fl)];
  return model;
}

/** Symptom words that fell on the same days, together: [[['tingling', 'numbness'], ['2026-11-07']]]. */
function groupByDates(found) {
  const by = new Map();
  for (const [word, ds] of found) { const k = ds.join(); if (!by.has(k)) by.set(k, [[], ds]); by.get(k)[0].push(word); }
  return [...by.values()];
}

/** "6 h (max 8)", "6,700 steps (max 14,500)", "Moderate effort", "Session". */
function typical(s) {
  if (s.measure === 'yesno') return 'Session';
  if (s.typical == null) return '–';
  const t = s.subject.fmt(Math.round(s.typical * 10) / 10);
  if (s.unit === 'effort') return `${t} effort`;
  if (s.max == null || s.max <= s.typical * 1.3) return t;
  // The unit once: "6,702 steps (max 14,521)"
  const unit = t.match(/ [a-z]+$/i)?.[0] ?? '', max = s.subject.fmt(s.max);
  return `${t} (max ${unit && max.endsWith(unit) ? max.slice(0, -unit.length) : max})`;
}

/** One line from the engine: how sure and when, a threshold, then the first note that adds something. */
function activityNote(s) {
  const x = s.headline, bits = [`${x.confidence === 'Worth watching' ? 'Worth watching, not yet confirmed' : x.confidence}${x.lag === 2 ? `, two days later ${signed(x.diff)}` : ''}.`];
  const t = s.threshold;
  if (t && Math.abs(t.diff) >= 0.5 && Math.min(t.nWith, t.nWithout) >= 6) bits.push(`${t.words[0].toUpperCase()}${t.words.slice(1)}: ${pts(t.meanWith)} vs ${pts(t.meanWithout)}${t.lag ? ` ${LAG_WORDS[t.lag]}` : ''}.`);
  const note = s.notes.find(o => o.kind !== 'relabel' && o.text);
  if (note) bits.push(`${note.text}.`);
  return bits.join(' ');
}

// ---------- On the page ----------

const MM = 72 / 25.4;
const INK = [0.1, 0.1, 0.1], GREY = [0.45, 0.45, 0.45], RULE = [0.82, 0.82, 0.82], DARK_RULE = [0.25, 0.25, 0.25];
const ACCENT = [0.72, 0.29, 0.16], BAND = [0.98, 0.91, 0.88];
const BODY = 8.75, LH = 12.2;

/** The summary as a PDF. paper: 'a4' or 'letter'. */
export function clinicianPdf(model, { paper = 'a4', locale, makeDoc = pdfDoc } = {}) {
  const [W, H] = paper === 'letter' ? [612, 792] : [595.28, 841.89];
  const M = 18 * MM, X = M, R = W - M, CW = R - X, BOTTOM = H - M - 14;
  const doc = makeDoc({ width: W, height: H, title: model.title });
  let y = 0;
  const page = () => { doc.addPage(); y = M; };
  const room = h => { if (y + h > BOTTOM) page(); };
  const para = (s, { size = BODY, bold = false, color = INK, width = CW, x = X } = {}) => {
    for (const line of wrap(s, width, size, bold)) { doc.text(x, y + size, line, { size, bold, color }); y += size * 1.4; }
  };
  const paraHeight = (s, size = BODY, width = CW, bold = false) => wrap(s, width, size, bold).length * size * 1.4;
  const heading = (s, next) => { room(22 + next); y += 8; doc.text(X, y + 10.5, s, { size: 10.5, bold: true }); y += 18; };

  page();
  doc.text(X, y + 17, model.title, { size: 17, bold: true }); y += 26;
  for (const line of model.header) para(line, { size: 8, color: GREY });
  y += 4;

  if (model.figures) {
    doc.line(X, y, R, y, { width: 0.6, color: DARK_RULE });
    const w = CW / model.figures.length;
    model.figures.forEach(([label, value], k) => {
      doc.text(X + k * w, y + 11, label, { size: 7.5, color: GREY });
      doc.text(X + k * w, y + 28, value, { size: 13, bold: true });
    });
    y += 40;
  }

  if (model.chart) {
    heading('Daily pain score (0 to 10)', 150);
    drawChart(doc, model.chart, X, y, CW, 130, locale);
    y += 146;
    para(model.chart.caption);
  }

  for (const s of model.sections) {
    if (s.kind === 'text') {
      const first = paraHeight(s.lines[0], s.quiet ? 7.5 : BODY);
      if (s.heading) heading(s.heading, first); else { room(first + 10); y += 8; }
      for (const line of s.lines) { room(paraHeight(line, s.quiet ? 7.5 : BODY)); para(line, { size: s.quiet ? 7.5 : BODY, color: s.quiet ? GREY : INK }); }
    } else if (s.kind === 'flares') {
      const blocks = s.items.map(it => ({ it, h: paraHeight(`${it.lead ?? ''} ${it.text}`) + 3 }));
      heading(s.heading, blocks[0].h);
      for (const { it, h } of blocks) {
        room(h);
        // The lead in bold, the rest following on the same line
        const lines = wrap(`${it.lead ? `${it.lead} ` : ''}${it.text}`, CW, BODY);
        lines.forEach((line, k) => {
          if (k === 0 && it.lead && line.startsWith(it.lead)) {
            doc.text(X, y + BODY, it.lead, { size: BODY, bold: true });
            doc.text(X + measure(`${it.lead} `, BODY, true), y + BODY, line.slice(it.lead.length + 1), { size: BODY });
          } else doc.text(X, y + BODY, line, { size: BODY });
          y += BODY * 1.4;
        });
        y += 3;
      }
    } else if (s.kind === 'table') {
      const widths = s.columns.map(([, f]) => f * CW);
      const cells = row => row.map((c, k) => wrap(c, widths[k] - 8, BODY));
      const headCells = s.columns.map(([t], k) => wrap(t, widths[k] - 8, 7.5, true));
      const headH = Math.max(...headCells.map(c => c.length)) * 10 + 8;
      const rows = s.rows.map(cells).map(c => ({ c, h: Math.max(...c.map(x => x.length)) * LH + 8 }));
      const subH = s.sub ? paraHeight(s.sub, 7.5) + 4 : 0;
      // A short table stays in one piece; a long one keeps at least its heading with its first row
      const whole = subH + headH + rows.reduce((t, row) => t + row.h, 0);
      heading(s.heading, whole <= 220 ? whole : subH + headH + rows[0].h);
      if (s.sub) { para(s.sub, { size: 7.5, color: GREY }); y += 4; }
      const head = () => {
        let x = X;
        headCells.forEach((lines, k) => { lines.forEach((l, j) => doc.text(x, y + 8 + j * 10, l, { size: 7.5, bold: true, color: GREY })); x += widths[k]; });
        y += headH; doc.line(X, y, R, y, { width: 0.6, color: DARK_RULE });
      };
      head();
      for (const row of rows) {
        // A row never splits across pages; a new page repeats the column names
        if (y + row.h > BOTTOM) { page(); head(); }
        let x = X;
        row.c.forEach((lines, k) => { lines.forEach((l, j) => doc.text(x, y + 4 + BODY + j * LH, l, { size: BODY })); x += widths[k]; });
        y += row.h; doc.line(X, y, R, y, { width: 0.4, color: RULE });
      }
    }
  }

  // The footer on every page
  const n = doc.pageCount;
  for (let k = 0; k < n; k++) footer(doc, k, `Generated ${model.generated} from Back Story`, `Page ${k + 1}`, X, R, H - M + 6);
  return doc.bytes();
}

function footer(doc, k, left, right, X, R, y) {
  doc.onPage(k, () => { doc.text(X, y, left, { size: 7, color: GREY }); doc.text(R, y, right, { size: 7, color: GREY, align: 'right' }); });
}

/** Daily pain as a line with dots, a dashed 7-day mean, flares as bands, 0 to 10 up the side, weeks along the foot. */
function drawChart(doc, c, x0, y0, w, h, locale) {
  const left = x0 + 16, right = x0 + w - 4, top = y0 + 6, bottom = y0 + h - 12;
  const total = Math.max(1, daysBetween(c.from, c.to));
  const X = d => left + (daysBetween(c.from, d) / total) * (right - left);
  const Y = v => bottom - (v / 10) * (bottom - top);
  for (const [a, b] of c.flares) {
    const xa = X(a) - 3, xb = X(b) + 3;
    doc.rect(xa, top, xb - xa, bottom - top, { fill: BAND });
    doc.text((xa + xb) / 2, top + 8, 'Flare', { size: 6.5, color: ACCENT, align: 'center' });
  }
  for (let v = 0; v <= 10; v += 2) {
    doc.line(left, Y(v), right, Y(v), { width: 0.3, color: v ? [0.9, 0.9, 0.9] : [0.6, 0.6, 0.6] });
    doc.text(left - 5, Y(v) + 2.3, String(v), { size: 6.5, color: GREY, align: 'right' });
  }
  // A tick each Monday (each fourth one over long spans)
  const step = total > 120 ? 28 : total > 60 ? 14 : 7;
  let d = c.from;
  while (parseDate(d).getDay() !== 1) d = addDays(d, 1);
  for (; d <= c.to; d = addDays(d, step)) {
    doc.line(X(d), bottom, X(d), bottom + 2.5, { width: 0.4, color: GREY });
    doc.text(X(d), bottom + 10, parseDate(d).toLocaleDateString(locale, { day: 'numeric', month: 'short' }), { size: 6.5, color: GREY, align: 'center' });
  }
  // The 7-day mean of the days recorded in the week up to each day
  const by = new Map(c.pain);
  const mean7 = c.pain.map(([day]) => { const vs = Array.from({ length: 7 }, (_, k) => by.get(addDays(day, -k))).filter(v => v != null); return [X(day), Y(vs.reduce((a, b) => a + b, 0) / vs.length)]; });
  if (c.pain.length >= 7) doc.polyline(mean7.slice(6), { width: 0.8, color: [0.5, 0.5, 0.5], dash: [3, 2] });
  // The daily line breaks where a day was missed
  let run = [];
  c.pain.forEach(([day, v], k) => {
    if (k && daysBetween(c.pain[k - 1][0], day) > 1) { doc.polyline(run, { width: 1.1, color: ACCENT }); run = []; }
    run.push([X(day), Y(v)]);
  });
  doc.polyline(run, { width: 1.1, color: ACCENT });
  if (c.pain.length <= 120) for (const [day, v] of c.pain) doc.dot(X(day), Y(v), 1.5, { fill: ACCENT });
  // Key, on the heading's line, clear of the plot
  const ky = y0 - 9, kx = right - 150;
  doc.line(kx, ky, kx + 12, ky, { width: 0.8, color: [0.5, 0.5, 0.5], dash: [3, 2] });
  doc.text(kx + 16, ky + 2.3, '7-day average', { size: 6.5, color: GREY });
  doc.line(kx + 78, ky, kx + 90, ky, { width: 1.1, color: ACCENT });
  doc.dot(kx + 84, ky, 1.5, { fill: ACCENT });
  doc.text(kx + 94, ky + 2.3, 'Daily pain', { size: 6.5, color: GREY });
}
