// Pain on the diary's own scale, a smooth run of rich colours: the least it's ever hurt is green, through
// gold and amber, to red for the most. The check-in's body, the map of where it hurt and its strip share it.
import * as S from './store.js';

const RAMP = [[56, 180, 139], [217, 189, 74], [238, 139, 58], [229, 72, 77]];
// Until there's a little history, the scale is the full 0 to 10, so a first bad day isn't green
const ENOUGH = 5;
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const hex = c => `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`;

/** A colour for a pain score from lo (green) to hi (red): a light and a deep shade of it. */
export const relativeColour = (lo, hi) => p => {
  const t = Math.max(0, Math.min(1, hi > lo ? (p - lo) / (hi - lo) : 0)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(t)), c = mix(RAMP[i], RAMP[i + 1], t - i);
  return { light: hex(mix(c, [255, 255, 255], 0.22)), deep: hex(c) };
};

/** The diary's range: the lowest pain ever scored or marked on the body to the highest. */
export function painRange() {
  // Read in place: a snapshot copies the whole diary, and long lists ask once per row
  const scores = [...S.table('dailyEntries').map(e => e.painScore), ...S.table('painMarkers').map(m => m.intensity)].filter(v => v != null);
  const lo = Math.min(...scores), hi = Math.max(...scores);
  return scores.length < ENOUGH || hi <= lo ? { lo: 0, hi: 10 } : { lo, hi };
}

/** The colour scale for this diary, from its range. */
export function painColour() {
  const { lo, hi } = painRange();
  return relativeColour(lo, hi);
}

/** The scale's stops, green to red, evenly spaced from lo to hi. */
export const PAIN_STOPS = RAMP.map(hex);
