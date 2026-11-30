// A routine's moves over time: what to chart for each, read from how it was logged. Pure, unit-tested
// in test/progress.test.js.

const NUM = '(\\d+(?:[.,]\\d+)?)';
const n = v => Number(v.replace(',', '.'));

/**
 * The one number worth charting for a logged move, or null: weight if there is one ("75 kg"), else a
 * time ("0:45", "30 s", "2 min" as seconds), else reps ("3 × 8" is 24, "× 6 each side" is 6).
 */
export function moveValue(entry = {}) {
  // In sets: the heaviest weight, else every set's reps or time added up
  if (entry.sets?.length > 1) {
    const vals = entry.sets.map(x => moveValue(x)).filter(Boolean);
    if (!vals.length) return null;
    const heavy = vals.filter(v => v.unit === 'kg' || v.unit === 'lb');
    if (heavy.length) return heavy.reduce((a, b) => (b.value > a.value ? b : a));
    return { value: vals.filter(v => v.unit === vals[0].unit).reduce((t, v) => t + v.value, 0), unit: vals[0].unit };
  }
  const { did = '', extra = '' } = entry;
  const both = `${did} ${extra}`;
  const weight = new RegExp(`${NUM}\\s*(kg|lbs?)\\b`, 'i').exec(both);
  if (weight) return { value: n(weight[1]), unit: weight[2].toLowerCase().startsWith('lb') ? 'lb' : 'kg' };
  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(did.trim());
  if (clock) return { value: (Number(clock[1] ?? 0) * 60 + Number(clock[2])) * 60 + Number(clock[3]), unit: 's' };
  const secs = new RegExp(`${NUM}\\s*(s|secs?|seconds?)\\b`, 'i').exec(did);
  if (secs) return { value: n(secs[1]), unit: 's' };
  const mins = new RegExp(`${NUM}\\s*(m|mins?|minutes?)\\b`, 'i').exec(did);
  if (mins) return { value: n(mins[1]) * 60, unit: 's' };
  const sets = /(\d+)\s*[×x*]\s*(\d+)/i.exec(did);
  if (sets) return { value: Number(sets[1]) * Number(sets[2]), unit: 'reps' };
  const plain = new RegExp(NUM).exec(did);
  return plain ? { value: n(plain[1]), unit: 'reps' } : null;
}

/** How a logged move reads for one day: "3 × 8 · 75 kg", "Done" for a plain tick, or each set in turn ("10 · 20 kg, 8 · 22 kg"). */
export const moveText = x => (x.sets?.length > 1 ? x.sets.map(moveText).join(', ')
  : [x.label, x.did === '✓' ? 'Done' : x.did, x.extra].filter(Boolean).join(' · '));

/**
 * One row per move, in the routine's order, then anything else logged (like a timed hang), leaving out
 * moves no longer in the routine that never had a value. Each row has every session's entry (or null
 * where it wasn't done) and the values to chart.
 * sessions: oldest first, each { date, log: [{ name, did, extra }] }.
 */
export function progressRows(names, sessions) {
  const key = s => s.trim().toLowerCase();
  const order = [...names.filter(Boolean)];
  for (const s of sessions) for (const x of s.log ?? []) if (!order.some(o => key(o) === key(x.name))) order.push(x.name);
  const current = new Set(names.filter(Boolean).map(key));
  return order.map(name => {
    const entries = sessions.map(s => (s.log ?? []).find(x => key(x.name) === key(name)) ?? null);
    const values = entries.map(x => (x ? moveValue(x) : null));
    return { name, entries, values };
  // A move that's gone from the routine and never had anything to chart is left out: there's no line to show
  }).filter(r => current.has(key(r.name)) || r.values.some(v => v));
}

/** "Plank (2)" back to "Plank". */
export const stripNumber = s => s.replace(/\s*\(\d+\)\s*$/, '');

/**
 * A move's lines named by their wording, numbered from the second time the same wording comes up:
 * ["Plank", "Side plank", "Plank"] reads "Plank", "Side plank", "Plank (2)".
 */
export function numberLines(names) {
  const seen = new Map();
  return names.map(b => {
    const k = b.trim().toLowerCase(), n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n > 1 ? `${b} (${n})` : b;
  });
}

/**
 * Reps, time (seconds) and weight in one logged line, each null when it isn't there. "3 × 8" is 24 reps,
 * "3 × 20 s" is 60 s, "8" with "60 kg" is 8 reps at 60 kg. A plain tick has none.
 */
export function lineStats({ did = '', extra = '' } = {}) {
  const out = { reps: null, secs: null, weight: null, unit: null };
  const heavy = new RegExp(`${NUM}\\s*(kg|lbs?)\\b`, 'i');
  const w = heavy.exec(`${did} ${extra}`);
  if (w) { out.weight = n(w[1]); out.unit = w[2].toLowerCase().startsWith('lb') ? 'lb' : 'kg'; }
  const d = did.replace(new RegExp(heavy.source, 'gi'), '').trim();
  const times = /^(\d+)\s*[×x*]\s*/i.exec(d);
  const k = times ? Number(times[1]) : 1;
  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(d);
  const secs = new RegExp(`${NUM}\\s*(s|secs?|seconds?)\\b`, 'i').exec(d);
  const mins = new RegExp(`${NUM}\\s*(m|mins?|minutes?)\\b`, 'i').exec(d);
  if (clock) out.secs = (Number(clock[1] ?? 0) * 60 + Number(clock[2])) * 60 + Number(clock[3]);
  else if (secs) out.secs = n(secs[1]) * k;
  else if (mins) out.secs = n(mins[1]) * 60 * k;
  else {
    const sets = /(\d+)\s*[×x*]\s*(\d+)/i.exec(d);
    const plain = new RegExp(NUM).exec(d);
    if (sets) out.reps = Number(sets[1]) * Number(sets[2]);
    else if (plain) out.reps = n(plain[1]);
  }
  return out;
}

/** Several lines as one: reps and time added up, the heaviest weight. */
function totalOf(stats) {
  const sum = k => (stats.some(x => x[k] != null) ? stats.reduce((t, x) => t + (x[k] ?? 0), 0) : null);
  const heavy = stats.filter(x => x.weight != null);
  const top = heavy.length ? heavy.reduce((a, b) => (b.weight > a.weight ? b : a)) : null;
  return { reps: sum('reps'), secs: sum('secs'), weight: top?.weight ?? null, unit: top?.unit ?? null };
}

/**
 * The progress chart's rows: one per move, as progressRows, each with every session's total (all its
 * sets together) and its lines, matched across sessions by their numbered names ("Plank (2)"), so a set
 * done some weeks and not others has a value only where it was done.
 */
export function progressGroups(names, sessions) {
  const key = s => s.trim().toLowerCase();
  return progressRows(names, sessions).map(row => {
    const per = row.entries.map(e => {
      if (!e) return null;
      const sets = e.sets?.length > 1 ? e.sets : [e];
      const named = numberLines(sets.map((x, i) => (i && x.label?.trim() ? stripNumber(x.label.trim()) : row.name)));
      return sets.map((x, i) => ({ name: named[i], entry: x, stats: lineStats(x) }));
    });
    const order = [];
    for (const ls of per) for (const l of ls ?? []) if (!order.some(o => key(o) === key(l.name))) order.push(l.name);
    return {
      name: row.name, entries: row.entries,
      totals: per.map(ls => (ls ? totalOf(ls.map(l => l.stats)) : null)),
      lines: order.map(name => ({ name, at: per.map(ls => ls?.find(l => key(l.name) === key(name)) ?? null) })),
    };
  });
}
