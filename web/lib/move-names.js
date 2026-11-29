// Matching a move as people write it ("Pull-ups", "pullup", "Childs pose", "glute brdige", "RDL") to the
// animation for it. Pure, unit-tested in test/move-names.test.js.

/** Lower case, punctuation and plurals gone: "Child's Poses" → "child pose", "Pull-Ups" → "pull up". */
export function normName(text) {
  return String(text ?? '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').map(w => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)).join(' ');
}

/** Fewest edits (a swapped pair of letters counts as one) to turn `pattern` into some stretch of `text`. */
function nearest(pattern, text) {
  let before = null, prev = new Array(text.length + 1).fill(0);
  for (let i = 1; i <= pattern.length; i++) {
    const row = [i];
    for (let j = 1; j <= text.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (pattern[i - 1] === text[j - 1] ? 0 : 1));
      if (before && i > 1 && j > 1 && pattern[i - 1] === text[j - 2] && pattern[i - 2] === text[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = prev;
    prev = row;
  }
  return Math.min(...prev);
}

// Shorthand for kit, spelled out before matching ("DB row" is a dumbbell row)
const SHORT = { db: 'dumbbell', dbs: 'dumbbell', bb: 'barbell', kb: 'kettlebell', kbs: 'kettlebell', bw: 'bodyweight', sa: 'single arm', sl: 'single leg' };

/**
 * Whether a name's words cover a move's, in order, each word whole or cut short ("sun sal a" for "sun
 * salutation a"). The move's name needs two words or more, one of them whole, so "press" isn't "pressdown".
 */
function shortFor(words, alias) {
  if (alias.length < 2) return false;
  for (let i = 0; i + alias.length <= words.length; i++) {
    if (!alias.some((a, k) => words[i + k] === a)) continue;
    if (alias.every((a, k) => { const w = words[i + k]; return w === a || (w.length >= 3 && a.startsWith(w)); })) return true;
  }
  return false;
}

/**
 * The entry whose names best fit `name`, or null. Each entry has `names`. An exact name (as a whole
 * word, or run together: "pullup") wins, the longest first, so "side plank" beats "plank"; failing
 * that or when longer, one written short ("sun sal a", "bulg split squat"); failing that, a name within a typo or two of part
 * of it ("glute brdige").
 */
export function findByName(entries, name) {
  const n = normName(name).split(' ').map(w => SHORT[w] ?? w).join(' ');
  if (!n) return null;
  const words = ` ${n} `, joined = n.replace(/ /g, '');
  let best = null, bestLen = 0;
  for (const entry of entries) {
    for (const alias of entry.names) {
      const a = normName(alias), aj = a.replace(/ /g, '');
      const hit = words.includes(` ${a} `) || (aj.length >= 5 && joined.includes(aj));
      if (hit && aj.length > bestLen) { best = entry; bestLen = aj.length; }
    }
  }
  // A longer name written short beats a shorter exact one: "bulg split squat" is a Bulgarian, not a split squat
  const nw = n.split(' ');
  for (const entry of entries) {
    for (const alias of entry.names) {
      const a = normName(alias), aj = a.replace(/ /g, '');
      if (aj.length > bestLen && shortFor(nw, a.split(' '))) { best = entry; bestLen = aj.length; }
    }
  }
  // A longer name a typo or two away beats a shorter exact one ("bulgarain split squat" is a Bulgarian, not a
  // split squat), so the near misses are still checked, but only against names longer than the exact hit
  const exact = best, exactLen = bestLen;
  let bestDist = Infinity;
  for (const entry of entries) {
    for (const alias of entry.names) {
      const aj = normName(alias).replace(/ /g, '');
      if (aj.length < 6 || aj.length <= exactLen + 2) continue;
      const allowed = aj.length >= 10 ? 2 : 1;
      const d = nearest(aj, joined);
      if (d <= allowed && (d < bestDist || (d === bestDist && aj.length > bestLen))) { best = entry; bestDist = d; bestLen = aj.length; }
    }
  }
  return best ?? exact;
}
