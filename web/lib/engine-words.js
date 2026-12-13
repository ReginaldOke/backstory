// The engine's results in words, one template per kind of finding, so every screen says the same thing.
// Strong results use plain wording ("goes with"), Moderate and Worth watching ones hedge ("may go with"),
// Weak ones never make a claim. Gaps read as a share of the other side's pain ("+27%"), or in points where
// that side is under 1 and a share would run away. Pure, tested in test/engine.test.js.

export const LAG_WORDS = ['same day', 'next day', 'two days later'];
const LAG_TAIL = ['', ' the next day', ' two days later'];

const lower = n => (/^[A-Z][a-z]*(?![A-Za-z]*[A-Z])\b/.test(n) ? n[0].toLowerCase() + n.slice(1) : n);
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
export const pts = v => (v == null ? '–' : (Math.round(v * 10) / 10).toFixed(1));
/** "+0.6", "−0.8", "0.0". */
export const signed = v => (v == null ? '–' : `${Math.round(v * 10) / 10 > 0 ? '+' : Math.round(v * 10) / 10 < 0 ? '−' : ''}${Math.abs(Math.round(v * 10) / 10).toFixed(1)}`);
export const days = n => `${n} ${n === 1 ? 'day' : 'days'}`;
export const verb = c => (c === 'Strong' ? 'goes with' : 'may go with');
/** The quiet label: "Strong", "Moderate", "Worth watching", "No clear link", "Not enough data yet". */
export const confidenceWord = c => (c === 'Not enough data' ? 'Not enough data yet' : c === 'Weak' ? 'No clear link' : c);
/** A gap as a share of the pain it's measured against: "+27%", "−40%"; in points ("+0.6") where that's under 1. */
export function gapWords(diff, base) {
  if (diff == null) return '–';
  if (base == null || base < 1) return signed(diff);
  const v = Math.round((diff / base) * 100);
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}%`;
}
/** A comparison's gap: gapWords on its own two sides. */
export const gap = x => gapWords(x?.diff, x?.meanWithout);

/** The row name, saying which way: "Long sitting", "Better sleep", "More steps"; Health values by name. */
export const rowName = r => ((r.kind === 'factor' && r.measure !== 'score') || r.kind === 'health' ? r.name : r.up);

/** What the gap is about, as a phrase: "over 7 h of long sitting", "drinking 3 or more times", "better sleep". */
export function about(r, x = r.shown) {
  const name = lower(r.name);
  if (x?.type === 'threshold') {
    if (r.kind === 'factor' && r.unit === 'minutes') return `${x.words} of ${name}`;
    if (r.kind === 'factor' && r.measure === 'amount') return `${name} ${x.words} ${r.subject?.unitWord && r.subject.unitWord !== '×' ? r.subject.unitWord : 'times'}`;
    if (r.unit === 'score') return `${name} at ${x.words}`;
    return `${name} ${x.words}`.replace(/steps (over [\d,]+) steps/, 'steps $1');
  }
  if (x?.type === 'dose') return r.kind === 'factor' ? `more ${name}` : lower(r.up);
  return r.kind === 'factor' && r.measure !== 'score' ? name : lower(r.up);
}

/** A finding's title: "Driving may go with less pain the next day", "Over 7 h of long sitting goes with more pain". */
export function subjectTitle(r, x = r.headline ?? r.shown) {
  if (!x || x.diff == null) return null;
  return `${cap(about(r, x))} ${verb(x.confidence)} ${x.diff > 0 ? 'more' : 'less'} pain${LAG_TAIL[x.lag] ?? ''}`;
}

/** The two sides being compared, in words, for bars and sentences: ["Over 7 h", "Less"] etc. */
export function sides(r, x = r.shown) {
  if (x?.type === 'threshold') return [cap(x.words), x.against === 'less' ? 'Less' : 'Other days'];
  if (x?.type === 'dose') return ['Top third', 'Bottom third'];
  if (r.kind === 'factor' && r.measure !== 'score') return ['With', 'Without'];
  return [cap(r.up), cap(r.down)];
}

/**
 * One sentence with the numbers: "Pain averaged 3.0 on days with over 7 h of long sitting, against 2.1 on
 * days with less." / "Pain averaged 1.6 the day after driving, against 2.4 after days without."
 */
export function subjectSentence(r, x = r.shown) {
  if (!x || x.diff == null) return null;
  const a = pts(x.meanWith), b = pts(x.meanWithout);
  const on = ['on days with', 'the day after', 'two days after'][x.lag];
  if (x.type === 'dose') return `Pain averaged ${a} on the days with most ${lower(r.name)} and ${b} on the days with least${x.lag ? `, ${LAG_WORDS[x.lag]}` : ''}.`;
  const plain = r.kind === 'factor' && r.measure !== 'score';
  const what = x.type === 'threshold' ? about(r, x) : plain ? lower(r.name) : lower(r.up);
  const other = x.lag ? 'otherwise'
    : x.type === 'threshold' ? (x.against === 'less' ? 'on days with less' : 'on other days')
      : plain ? 'on days without it' : lower(r.down) === 'less' ? 'on days with less' : `on days with ${lower(r.down)}`;
  return `Pain averaged ${a} ${on} ${what}, against ${b} ${other}.`;
}

/** The small line under a finding: "Worth watching · 23 days · next day". */
export const meta = (n, lag, confidence = null) => [confidence, days(n), lag != null ? LAG_WORDS[lag] : null].filter(Boolean).join(' · ');
/** Notes as short clauses for a list, two at most: "often on Fridays and Saturdays". Moving it to helpers isn't one. */
export const noteClauses = r => r.notes.filter(n => n.kind !== 'relabel' && n.text && n.short !== null)
  .map(n => n.short ?? n.text[0].toLowerCase() + n.text.slice(1)).slice(0, 2);

/**
 * A pair, read from whichever side shows the extra: "Long sitting may go with less pain on days with yoga".
 * pairSides gives [the thing alone, the thing added, pain with both, pain with the first alone].
 */
export function pairSides(c) {
  const vsA = c.means.both - c.means.aOnly, vsB = c.means.both - c.means.bOnly;
  const useA = Math.sign(vsA) === Math.sign(c.extra) && (Math.sign(vsB) !== Math.sign(c.extra) || Math.abs(vsA) >= Math.abs(vsB));
  return useA ? [c.a.name, c.b.name, c.means.both, c.means.aOnly] : [c.b.name, c.a.name, c.means.both, c.means.bOnly];
}
export function pairTitle(c) {
  const [alone, added] = pairSides(c);
  return `${alone} ${verb(c.confidence)} ${c.extra > 0 ? 'more' : 'less'} pain on days with ${lower(added)}`;
}
export const pairMeta = c => { const [, , both, alone] = pairSides(c); return `${pts(both)} against ${pts(alone)} · ${days(c.cells.both)}`; };
/** What came before high-pain days: "Long sitting came before 4 of 5 high-pain days". */
export const beforeTitle = b => `${b.name} came before ${b.k} of ${b.n} high-pain days`;
export const NEW_LEG = 'New leg or foot location. Worth mentioning to your physio or GP.';
/** A new place it hurt. */
export const regionTitle = g => (g.leg ? NEW_LEG : `New place marked: ${lower(g.name)}`);

/**
 * Every finding the engine has, in order, as rows for lists: { id, title, href, bad, kind, meta, confidence }.
 * kind picks the row's little sketch.
 */
export function findingRows(result) {
  const rows = [];
  for (const f of result.findings) {
    if (f.kind === 'subject') {
      const r = f.r, x = r.headline;
      rows.push({ id: f.id, title: subjectTitle(r, x), href: r.href, bad: x.diff > 0, kind: x.lag ? 'lag' : x.diff > 0 ? 'together' : 'apart', meta: meta(x.nWith, x.lag, x.confidence), confidence: x.confidence, notes: noteClauses(r) });
    } else if (f.kind === 'pair') {
      const c = f.c;
      rows.push({ id: f.id, title: pairTitle(c), href: `#/insight/${c.id}`, bad: c.extra > 0, kind: 'combo', meta: `${c.confidence} · ${pairMeta(c)}`, confidence: c.confidence });
    }
  }
  for (const b of result.before) {
    const r = result.subjects.find(s => s.id === b.id);
    rows.push({ id: `before.${b.id}`, title: beforeTitle(b), href: r?.href ?? '#/patterns', bad: true, kind: 'flare', meta: days(b.n), confidence: null });
  }
  for (const g of result.newRegions.filter(g => g.leg || g.halves[1].days >= 2)) rows.push({ id: `region.${g.id}`, title: regionTitle(g), href: '#/?open=where', bad: !!g.leg, kind: null, meta: days(g.halves[1].days), confidence: null });
  return rows;
}
