// What the pain feels like: a short word saved with each check-in. Pure, unit-tested in test/pain-types.test.js.
// The list is the user's own: they can add words, put them in their own order, or take any out. The top one
// is what a new check-in starts on, so most people never touch it.

export const DEFAULT_PAIN_TYPES = ['Ache', 'Stiff', 'Sharp', 'Shooting', 'Burning'];
export const MAX_TYPE = 24;
const MAX_TYPES = 12;

/** A word as saved: trimmed, one space between words, first letter capital. Empty if there's nothing. */
export function cleanType(word) {
  const w = String(word ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TYPE).trim();
  return w ? w[0].toLocaleUpperCase() + w.slice(1) : '';
}

const same = (a, b) => cleanType(a).toLocaleLowerCase() === cleanType(b).toLocaleLowerCase();

/** The user's list, in their order, with no blanks or repeats. Never empty: an emptied list comes back as the starters. */
export function painTypes(settings = {}) {
  const out = [];
  for (const w of Array.isArray(settings.painTypes) ? settings.painTypes : []) {
    const c = cleanType(w);
    if (c && !out.some(x => same(x, c))) out.push(c);
  }
  return out.length ? out.slice(0, MAX_TYPES) : [...DEFAULT_PAIN_TYPES];
}

/** What a new check-in starts on: the top of the list. */
export const defaultPainType = settings => painTypes(settings)[0];

/** The list with a word added at the end. If it's there already (any case), the list is unchanged. */
export function addPainType(list, word) {
  const c = cleanType(word);
  if (!c || list.some(x => same(x, c))) return list;
  return [...list, c].slice(0, MAX_TYPES);
}

/** The list without a word. The last word can't go, so there's always something to pick. */
export function removePainType(list, word) {
  const out = list.filter(x => !same(x, word));
  return out.length ? out : list;
}

/** The saved word that matches, ignoring case, so "sharp" typed again picks "Sharp". */
export const findPainType = (list, word) => list.find(x => same(x, word)) ?? null;

/** Whether a set of check-ins says anything about pain type: at least two different words were used. */
export function typesInUse(entries) {
  const seen = new Set();
  for (const e of entries) if (e?.painType) seen.add(cleanType(e.painType).toLocaleLowerCase());
  return seen.size >= 2;
}
