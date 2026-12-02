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
 * A move's name reduced to what makes it that move: no set number, case, punctuation or plural.
 * "Squats (2)", "squat" and "Squat." all read "squat"; "Push-ups" reads "pushup".
 */
export const exerciseKey = name => stripNumber(String(name ?? ''))
  .toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim()
  .split(' ').map(w => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)).join(' ');

/** Edits between two words, a swapped pair of letters counting as one. */
function edits(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** The same exercise, written a little differently: equal once reduced, or one slip apart in a longer name. */
export const sameExercise = (a, b) => {
  const x = exerciseKey(a), y = exerciseKey(b);
  return x === y || (Math.min(x.length, y.length) >= 5 && edits(x, y) <= 1);
};

/** Names into clusters of the same exercise, in first-seen order; each named by its first, without a number. */
function cluster(names) {
  const out = [];
  for (const name of names) {
    const c = out.find(g => sameExercise(g.name, name));
    if (c) c.names.push(name); else out.push({ name: stripNumber(name.trim()), names: [name] });
  }
  return out;
}

/**
 * The progress chart's rows: one per exercise, in the routine's order. Moves named alike ("Squat",
 * "Squats", "Squat (2)") are one row, and so are a move's sets of the same exercise: each session's reps
 * and time are added up across all of them (the heaviest weight is kept), so the line shows how much of
 * it was done in all. A move whose sets are different exercises ("Push-ups", then "Wide push-ups") opens
 * a line for each, with values only where it was done.
 */
export function progressGroups(names, sessions) {
  const rows = progressRows(names, sessions);
  return cluster(rows.map(r => r.name)).map(c => {
    const members = rows.filter(r => c.names.includes(r.name));
    // Every set done in the session, across the moves in this row, each named by its own exercise
    const per = sessions.map((_, i) => {
      const lines = members.flatMap(r => {
        const e = r.entries[i];
        if (!e) return [];
        const sets = e.sets?.length > 1 ? e.sets : [e];
        return sets.map((x, k) => ({ name: k && x.label?.trim() ? stripNumber(x.label.trim()) : c.name, entry: x }));
      });
      return lines.length ? lines.map(l => ({ ...l, stats: lineStats(l.entry) })) : null;
    });
    const kinds = cluster(per.flatMap(ls => (ls ?? []).map(l => l.name)));
    const entries = per.map(ls => (!ls ? null : ls.length === 1 ? ls[0].entry : { name: c.name, did: ls.map(l => l.entry.did).join(', '), sets: ls.map(l => l.entry) }));
    return {
      name: c.name, entries,
      totals: per.map(ls => (ls ? { ...totalOf(ls.map(l => l.stats)), sets: ls.length } : null)),
      lines: kinds.map(k => ({
        name: k.name,
        at: per.map(ls => {
          const mine = (ls ?? []).filter(l => sameExercise(l.name, k.name));
          if (!mine.length) return null;
          return { name: k.name, entry: mine.length === 1 ? mine[0].entry : { did: mine.map(l => l.entry.did).join(', '), sets: mine.map(l => l.entry) }, stats: { ...totalOf(mine.map(l => l.stats)), sets: mine.length } };
        }),
      })),
    };
  });
}
