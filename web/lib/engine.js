// The pattern engine: one place that works out how pain goes with everything recorded, so Home's Patterns,
// each item's own page, the immersive view and the clinician PDF all show the same numbers. Pure, tested in
// test/engine.test.js. Associations in the user's own data, never causes.
//
// Data rules
//   Analysis days are days with a check-in that has a pain score. On those days an item with no log counts
//   as none of it; days without a check-in are left out, never counted as "without". For a delay of L days,
//   the item on day d is paired with pain on day d + L, and pairs whose later day has no check-in are dropped.
//   Apple Health values and check-in scores only count on days that have them.
//
// For each item: presence at lag 0, 1 and 2 (same day, next day, two days later), each readable cut of its
// amounts at each lag, and the dose trend at each lag. Presence is mean pain on days with it against days
// without (scores and Health values: their higher half of days against the lower). Each comparison gets a
// seeded shuffle test (1,000 runs) with two p-values: its own, and one adjusted for every lag and cut tried
// for that item (max-T). See analyseSubject.
//
// Across items: the false discovery rate is controlled with Benjamini–Hochberg on each item's adjusted p
// (and each pair's and each high-pain run-up's), so twenty items tried at once can't make one look sure by
// luck. Tiers (judge): Strong q < 0.05, Moderate q < 0.10, then a hedged Worth watching for a consistent
// gap at unadjusted p < 0.15. Checks for weekends and things logged together can lower a tier.
// Items that move together day to day (Spearman 0.7+) are judged as one, under the one with more days.

import { addDays, daysBetween, parseDate } from './dates.js';
import { DERIVED, flareEpisodes } from './analysis.js';
import { HEALTH_LINES } from './health-days.js';
import { regionById } from './regions.js';
import { fmtAmount } from './labels.js';
import { typesInUse, cleanType } from './pain-types.js';

export const LAGS = [0, 1, 2];
export const SHUFFLES = 1000;
export const CONFIDENCE = ['Not enough data', 'Weak', 'Worth watching', 'Moderate', 'Strong'];
const rank = c => CONFIDENCE.indexOf(c);
const MIN_SIDE = 4, MODERATE_SIDE = 6, STRONG_SIDE = 10;
// From 5 days each side something is compared and can be rated Low; Moderate still needs 6, High 10
export const COMPARE_SIDE = 5;
// q-values: Strong at 0.05, the usual bar, so about one Strong finding in twenty could be chance; Moderate
// at 0.10, one in ten, said with a hedge. Worth watching is unadjusted and needs consistency instead
// (judge), and is held to a null rate in the tests.
const STRONG_Q = 0.05, MODERATE_Q = 0.10, WATCH_P = 0.15, STRONG_GAP = 0.5, WATCH_GAP = 0.5;
const MERGE_RHO = 0.7, MERGE_DAYS = 10;
const BEFORE_Q = 0.10;
const THRESHOLD_GAP = 0.5;
const WEEKEND_GAP = 0.4;
const COLOG_SHARE = 0.6;
const COMBO_FROM = 6, COMBO_CELL = 4, COMBO_GAP = 0.5;
const LIFT_MIN = 3;

const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
export const median = xs => { const s = [...xs].sort((a, b) => a - b), k = s.length >> 1; return s.length ? (s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2) : null; };
/** The value at a share of the way through, interpolated (R type 7, as spreadsheets do). */
export function quantile(xs, q) {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  const at = (s.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at);
  return s[lo] + (s[hi] - s[lo]) * (at - lo);
}
const round1 = v => Math.round(v * 10) / 10;

// ---------- Seeded shuffles ----------

const hash = s => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 2166136261);
/** mulberry32 from a text key, so the same diary always gives the same answers. */
export function seeded(key) {
  let a = hash(String(key));
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * How often shuffling the item across the paired days gives a gap at least as big as the real one,
 * counting the real one. on: booleans, ys: pain, paired by index.
 */
export function shuffleP(on, ys, key, runs = SHUFFLES) {
  const n = ys.length, k = on.filter(Boolean).length;
  if (!k || k === n) return 1;
  const total = ys.reduce((a, b) => a + b, 0);
  const gapOf = sumWith => sumWith / k - (total - sumWith) / (n - k);
  const real = Math.abs(gapOf(ys.reduce((a, y, i) => a + (on[i] ? y : 0), 0)));
  const rand = seeded(key), idx = ys.map((_, i) => i);
  let as = 0;
  for (let r = 0; r < runs; r++) {
    // A partial Fisher-Yates: the first k places are a random set of "with" days
    let s = 0;
    for (let i = 0; i < k; i++) {
      const j = i + Math.floor(rand() * (n - i));
      [idx[i], idx[j]] = [idx[j], idx[i]];
      s += ys[idx[i]];
    }
    if (Math.abs(gapOf(s)) >= real - 1e-9) as++;
  }
  return (as + 1) / (runs + 1);
}

/** Spearman's rank correlation, ties given their average rank. */
export function spearman(xs, ys) {
  if (xs.length < 3) return null;
  const ranks = v => {
    const order = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), r = new Array(v.length);
    for (let i = 0; i < order.length;) {
      let j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      for (let k = i; k <= j; k++) r[order[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return r;
  };
  const rx = ranks(xs), ry = ranks(ys), mx = mean(rx), my = mean(ry);
  let sxy = 0, sxx = 0, syy = 0;
  rx.forEach((x, i) => { sxy += (x - mx) * (ry[i] - my); sxx += (x - mx) ** 2; syy += (ry[i] - my) ** 2; });
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** The tier for a pair: from its q-value, days in its smallest cell and the size of its extra. */
export function confidenceOf(nWith, nWithout, q, gap) {
  const small = Math.min(nWith, nWithout);
  if (small < MIN_SIDE) return 'Not enough data';
  if (q != null && q < STRONG_Q && small >= STRONG_SIDE && Math.abs(gap) >= STRONG_GAP) return 'Strong';
  if (q != null && q < MODERATE_Q && small >= MODERATE_SIDE && Math.abs(gap) >= STRONG_GAP) return 'Moderate';
  return 'Weak';
}
// One step down, but a check never takes Worth watching away: the note beside it says why it may not hold
const lower = c => (rank(c) <= rank('Worth watching') ? c : CONFIDENCE[rank(c) - 1]);

// ---------- What can be compared with pain ----------

const midName = n => (/^[A-Z][a-z]*(?![A-Za-z]*[A-Z])\b/.test(n) ? n[0].toLowerCase() + n.slice(1) : n);
const SESSION = /calisthenics|gym|routine|workout|training|session|mobility|stretch|yoga|pilates|swim|surf|run|cycl|walk|climb|dance|tai chi/i;

/**
 * Everything recorded, as subjects with one shape:
 * { id, name, kind: 'factor' | 'score' | 'health' | 'derived', role, measure: 'yesno' | 'amount' | 'score',
 *   value(date) → number | null (null: not recorded that day), fmt(v), up, down, href, sessions? }
 * up and down name each side in words: "Long sitting" and "no long sitting", "Higher stress" and "lower".
 */
export function subjectsOf(data, factors) {
  const out = [];
  const checked = new Set(data.dailyEntries.filter(e => e.painScore != null).map(e => e.date));
  const logsBy = new Map();
  for (const l of data.factorLogs ?? []) {
    if (!(Number(l.value) > 0)) continue;
    if (!logsBy.has(l.factorId)) logsBy.set(l.factorId, new Map());
    const m = logsBy.get(l.factorId);
    m.set(l.date, (m.get(l.date) ?? 0) + Number(l.value));
  }
  const intensityBy = new Map();
  for (const l of data.factorLogs ?? []) if (l.intensity != null && Number(l.value) > 0) {
    if (!intensityBy.has(l.factorId)) intensityBy.set(l.factorId, new Map());
    intensityBy.get(l.factorId).set(l.date, Number(l.intensity));
  }
  for (const f of factors) {
    const amounts = logsBy.get(f.id);
    if (!amounts?.size) continue;
    const rating = f.measureType === 'rating';
    out.push({
      id: f.id, name: f.name, kind: 'factor', role: f.role ?? 'unsure', factor: f,
      measure: f.measureType === 'yesno' ? 'yesno' : rating ? 'score' : 'amount',
      unit: f.measureType === 'minutes' ? 'minutes' : rating ? 'score' : 'count', unitWord: f.unit,
      value: d => (rating ? amounts.get(d) ?? null : checked.has(d) ? amounts.get(d) ?? 0 : null),
      intensity: intensityBy.get(f.id) ?? null,
      fmt: v => (v ? fmtAmount(f, v) : 'None'),
      up: f.name, down: `no ${midName(f.name)}`, href: `#/factor/${f.id}`,
    });
  }
  const score = (id, name, key, goodHigh, up, down) => {
    const by = new Map(data.dailyEntries.filter(e => key(e) != null).map(e => [e.date, Number(key(e))]));
    if (by.size) out.push({ id, name, kind: 'score', role: goodHigh ? 'helper' : 'trigger', measure: 'score', unit: 'score', value: d => by.get(d) ?? null, fmt: v => `${v}/10`, up, down, href: `#/subject/${id}` });
  };
  score('stress', 'Stress', e => e.stressScore, false, 'Higher stress', 'lower stress');
  score('sleep', 'Sleep', e => e.sleepQuality, true, 'Better sleep', 'worse sleep');
  score('food', 'Eating', e => e.dietScore, true, 'Eating better', 'eating worse');
  for (const c of data.settings?.customSliders ?? []) {
    score(`c:${c.id}`, c.name, e => e.custom?.[c.id], c.good !== 'low', `Higher ${midName(c.name)}`, `lower ${midName(c.name)}`);
  }
  // Exercise, how hard it was, steps and hours of sleep (analysis.js works them out)
  for (const d of DERIVED) {
    const vals = d.values(data);
    if (![...vals.values()].some(v => v > 0)) continue;
    const intensity = d.id === 'derived-intensity';
    out.push({
      id: d.id, name: d.name, kind: 'derived', role: 'helper', measure: d.sparse || intensity ? 'score' : 'amount',
      unit: d.id === 'derived-exercise' ? 'minutes' : d.id === 'derived-sleephours' ? 'hours' : d.id === 'derived-steps' ? 'steps' : 'effort',
      // Effort only means something on days with a session; steps and sleep only where Health has them
      value: x => (vals.has(x) ? vals.get(x) : d.sparse || intensity ? null : checked.has(x) ? 0 : null),
      fmt: v => (v ? d.fmt(v) : 'None'), sessions: intensity,
      up: intensity ? 'Harder workouts' : d.sparse ? `More ${d.phrase.replace(/^more /, '')}` : 'Exercise',
      down: intensity ? 'easier ones' : d.sparse ? 'less' : 'no exercise', href: `#/subject/${d.id}`,
    });
  }
  const healthOn = new Map((data.healthDays ?? []).map(d => [d.date, d]));
  for (const hl of HEALTH_LINES.filter(x => x.key !== 'workouts')) {
    const vals = new Map([...healthOn].map(([d, row]) => [d, hl.value(row)]).filter(([, v]) => v != null));
    if (!vals.size) continue;
    out.push({ id: `h-${hl.key}`, name: hl.title, kind: 'health', role: hl.warm ? 'trigger' : 'helper', measure: 'score', unit: hl.key, value: d => vals.get(d) ?? null, fmt: v => hl.fmt(v, {}), up: `${hl.warm ? 'Higher' : 'More'} ${midName(hl.title)}`, down: 'less', href: `#/subject/h-${hl.key}` });
  }
  return out;
}

// ---------- Readable amounts ----------

/** A cut rounded so it reads well: 5 minutes under an hour, half hours above, whole numbers otherwise. */
export function readableCut(v, unit) {
  if (unit === 'minutes') return v < 60 ? Math.max(5, Math.round(v / 5) * 5) : Math.round(v / 30) * 30;
  if (unit === 'steps') return Math.round(v / 500) * 500;
  if (unit === 'hours') return Math.round(v * 2) / 2;
  return Math.round(v);
}
/** "7 h", "40 min", "3", "6,500 steps". */
export function amountWords(v, s) {
  if (s.unit === 'minutes') return v >= 60 ? `${round1(v / 60)} h`.replace('.0 h', ' h') : `${Math.round(v)} min`;
  if (s.unit === 'hours') return `${v} h`;
  if (s.unit === 'steps') return `${Math.round(v).toLocaleString()} steps`;
  if (s.unit === 'score') return `${Math.round(v)}/10`;
  if (s.kind === 'factor') return `${round1(v)}${s.unitWord && s.unitWord !== '×' ? ` ${s.unitWord}` : ''}`;
  return s.fmt(v);
}
/** The days a threshold picks, in words: "over 7 h", "3 or more". */
export function cutWords(cut, s) {
  if (s.unit === 'count' || s.unit === 'score') return `${Math.floor(cut) + 1} or more`;
  return `over ${amountWords(cut, s)}`;
}

// ---------- One comparison ----------

/** Pain `lag` days after the days where on(d), against those where not: { lag, nWith, nWithout, meanWith, meanWithout, diff }. */
export function comparePain(dates, pain, on, lag) {
  const w = [], wo = [];
  for (const d of dates) {
    const p = pain.get(addDays(d, lag));
    if (p == null) continue;
    (on(d) ? w : wo).push(p);
  }
  const nWith = w.length, nWithout = wo.length;
  return { lag, nWith, nWithout, meanWith: nWith ? mean(w) : null, meanWithout: nWithout ? mean(wo) : null, diff: nWith && nWithout ? mean(w) - mean(wo) : null };
}

const strip = c => (c ? Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'flags' && k !== 'ys')) : c);

// Weekends, three ways people live them; the check uses whichever splits this diary's pain most
export const WEEKENDS = [[0, 6], [5, 6], [0, 5, 6]];
const dayOf = d => parseDate(d).getDay();
const weekendWords = days => (days.length === 2 && days.includes(0) ? 'weekends' : days.length === 2 ? 'Fridays and Saturdays' : 'Fridays and weekends');

/** Mean pain gap between two groups, as a z-score against the spread of all of them. */
function zOf(sumW, nW, sumAll, nAll, sqAll) {
  const nWo = nAll - nW;
  if (nW < MIN_SIDE || nWo < MIN_SIDE) return 0;
  const m = sumAll / nAll, v = Math.max(1e-9, (sqAll - nAll * m * m) / Math.max(1, nAll - 1));
  return (sumW / nW - (sumAll - sumW) / nWo) / Math.sqrt(v * (1 / nW + 1 / nWo));
}
const ranksOf = v => {
  const order = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), r = new Array(v.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) r[order[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
};

/**
 * How one subject goes with pain: every comparison for it (presence at three lags, each readable cut at three
 * lags, the dose trend at three lags), with two p-values each from the same 1,000 seeded shuffles of the
 * item's values across the analysis days:
 *   pRaw  how often a shuffle gave that one comparison a gap at least as big (unadjusted);
 *   pItem how often a shuffle's largest gap anywhere among the item's comparisons was at least as big
 *         (max-T), so looking at several lags and cuts can't by itself make chance look like a pattern.
 * The item's own p is the smallest pItem among comparisons with 5+ days each side; analyse() then controls
 * the false discovery rate across items and judges each one (judge, below).
 * Returns { id, name, kind, role, measure, href, up, down, unit, n, nDays, typical, max, split, lags, comps,
 *   p, best, dose: { cuts, thirds, rho, trend } | null, threshold, intensity } — judge adds headline, shown,
 *   confidence and notes.
 */
export function analyseSubject(s, ctx) {
  const { dates, pain } = ctx;
  const domain = dates.filter(d => s.value(d) != null);
  const vals = domain.map(d => s.value(d));
  const nonzero = vals.filter(v => v > 0);
  const amount = s.measure === 'amount';
  const split = s.measure === 'score' ? balancedCut(vals) : null;
  const isOn = s.measure === 'score' ? v => split != null && v > split : v => v > 0;
  const key = `engine|${s.id}|${dates.length}|${domain.length}`;

  // Pairs at each lag: the index into domain and the pain that many days later
  const pairs = LAGS.map(lag => domain.flatMap((d, i) => { const p = pain.get(addDays(d, lag)); return p == null ? [] : [[i, p]]; }));

  // Threshold candidates: the readable amounts either side of the top third's cut. For things logged in
  // amounts the top third is set against the other days with some of it, so it reads as a dose; for scores
  // against all other days.
  const doseVals = s.measure === 'score' ? vals : nonzero;
  const cuts = [];
  let t1 = null, t2 = null;
  if (s.measure !== 'yesno' && doseVals.length >= 6 && new Set(doseVals).size >= 3) {
    t1 = quantile(doseVals, 1 / 3); t2 = quantile(doseVals, 2 / 3);
    const sorted = [...new Set(doseVals.map(v => readableCut(v, s.unit)))].sort((a, b) => a - b);
    const below = sorted.filter(v => v <= readableCut(t2, s.unit)).at(-1), above = sorted.filter(v => v < readableCut(t2, s.unit)).at(-1);
    for (const c of new Set([readableCut(t2, s.unit), below, above].filter(v => v != null))) {
      const share = doseVals.filter(v => v > c).length / doseVals.length;
      if (share >= 0.15 && share <= 0.5 && (c > 0 || s.measure === 'score')) cuts.push(c);
    }
  }
  // Ranks for the dose trend: values across the whole domain, pain within each lag's pairs
  const xRank = ranksOf(vals);
  const yRank = pairs.map(ps => ranksOf(ps.map(p => p[1])));
  const useDose = t1 != null;

  /** Every statistic for one arrangement of the values: per lag [presence z, each cut's z, dose z]. */
  const stats = v => {
    const out = [];
    for (let L = 0; L < LAGS.length; L++) {
      let sw = 0, nw = 0, sa = 0, sq = 0;
      for (const [i, p] of pairs[L]) { sa += p; sq += p * p; if (isOn(v[i])) { sw += p; nw++; } }
      out.push(zOf(sw, nw, sa, pairs[L].length, sq));
      for (const c of cuts) {
        let cw = 0, cn = 0, ca = 0, cq = 0, cAll = 0;
        for (const [i, p] of pairs[L]) {
          if (amount && !(v[i] > 0)) continue;
          ca += p; cq += p * p; cAll++;
          if (v[i] > c) { cw += p; cn++; }
        }
        out.push(cAll ? zOf(cw, cn, ca, cAll, cq) : 0);
      }
      if (useDose) {
        const ys = yRank[L], n = ys.length;
        if (n >= 6) {
          // A value's rank goes with it: under a shuffle, the rank of whatever value now sits on that day
          let sxy = 0, sxx = 0, syy = 0;
          const xs = pairs[L].map(([i]) => (v === vals ? xRank[i] : v.rank[i]));
          const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
          for (let k = 0; k < n; k++) { sxy += (xs[k] - mx) * (ys[k] - my); sxx += (xs[k] - mx) ** 2; syy += (ys[k] - my) ** 2; }
          const r = sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
          out.push(r * Math.sqrt(Math.max(1, n - 1)));
        } else out.push(0);
      }
    }
    return out;
  };

  const real = stats(vals);
  // The shuffles: values (with their ranks) moved across the domain's days
  const R = domain.length >= 2 * MIN_SIDE ? SHUFFLES : 0;
  const maxes = new Float64Array(R), as = new Float64Array(real.length);
  if (R) {
    const rand = seeded(key), order = vals.map((_, i) => i);
    const v = new Array(vals.length);
    v.rank = new Array(vals.length);
    for (let r = 0; r < R; r++) {
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      for (let i = 0; i < order.length; i++) { v[i] = vals[order[i]]; v.rank[i] = xRank[order[i]]; }
      let m = 0;
      stats(v).forEach((z, k) => { const a = Math.abs(z); if (a > m) m = a; if (a >= Math.abs(real[k]) - 1e-9) as[k]++; });
      maxes[r] = m;
    }
  }
  const pItemOf = z => (R ? (maxes.reduce((a, m) => a + (m >= Math.abs(z) - 1e-9 ? 1 : 0), 0) + 1) / (R + 1) : null);
  const pRawOf = k => (R ? (as[k] + 1) / (R + 1) : null);
  const per = 1 + cuts.length + (useDose ? 1 : 0);
  const comps = [];
  const add = (c, k) => { const side = Math.min(c.nWith, c.nWithout); const x = { ...c, side, z: real[k], pRaw: side >= MIN_SIDE ? pRawOf(k) : null, pItem: side >= MIN_SIDE ? pItemOf(real[k]) : null }; comps.push(x); return x; };

  // Presence at each lag
  const lags = LAGS.map((lag, L) => {
    const w = [], wo = [];
    for (const [i, p] of pairs[L]) (isOn(vals[i]) ? w : wo).push(p);
    const nWith = w.length, nWithout = wo.length;
    const c = add({ type: 'presence', lag, nWith, nWithout, meanWith: nWith ? mean(w) : null, meanWithout: nWithout ? mean(wo) : null, diff: nWith && nWithout ? mean(w) - mean(wo) : null }, L * per);
    return { lag, nWith, nWithout, meanWith: c.meanWith, meanWithout: c.meanWithout, diff: c.diff, p: c.pRaw, confidence: c.side >= MIN_SIDE ? 'Weak' : 'Not enough data' };
  });

  // Dose: mean pain in each third at each lag, and Spearman's rho at each lag
  let dose = null;
  const thirdsAt = L => [[-Infinity, t1], [t1, t2], [t2, Infinity]].map(([lo, hi]) => {
    const ps = pairs[L].filter(([i]) => { const v = vals[i]; return (s.measure === 'score' || v > 0) && v > lo && v <= hi; }).map(p => p[1]);
    return { lo, hi, n: ps.length, mean: ps.length ? mean(ps) : null };
  });
  if (useDose) {
    const thirds = LAGS.map((_, L) => thirdsAt(L));
    const rho = pairs.map(ps => (ps.length >= 6 ? spearman(ps.map(([i]) => vals[i]), ps.map(p => p[1])) : null));
    dose = { cuts: [t1, t2], thirds: thirds[0], thirdsAt: thirds, rho };
    LAGS.forEach((lag, L) => {
      const lo = thirds[L][0], hi = thirds[L][2];
      if (rho[L] == null || lo.mean == null || hi.mean == null) return;
      add({ type: 'dose', lag, primary: L === 0, rho: rho[L], diff: hi.mean - lo.mean, meanWith: hi.mean, meanWithout: lo.mean, nWith: hi.n, nWithout: lo.n }, L * per + per - 1);
    });
    const trends = comps.filter(c => c.type === 'dose');
    if (trends.length) dose.trend = trends.reduce((a, b) => (Math.abs(b.rho) > Math.abs(a.rho) ? b : a));
  }

  // Thresholds: each cut at each lag, worth saying where it's a real step up from plain presence
  let threshold = null;
  for (let L = 0; L < LAGS.length; L++) cuts.forEach((c, k) => {
    const w = [], wo = [];
    for (const [i, p] of pairs[L]) { if (amount && !(vals[i] > 0)) continue; (vals[i] > c ? w : wo).push(p); }
    if (Math.min(w.length, wo.length) < MIN_SIDE) return;
    const diff = mean(w) - mean(wo), plain = lags[L].diff;
    if (Math.abs(diff) < THRESHOLD_GAP || (plain != null && Math.sign(plain) === Math.sign(diff) && Math.abs(plain) >= THRESHOLD_GAP && Math.abs(diff) < Math.abs(plain) + 0.3)) return;
    const x = add({ type: 'threshold', lag: LAGS[L], cut: c, primary: L === 0, words: cutWords(c, s), diff, meanWith: mean(w), meanWithout: mean(wo), nWith: w.length, nWithout: wo.length, against: amount ? 'less' : 'rest' }, L * per + 1 + k);
    if (!threshold || Math.abs(x.z) > Math.abs(threshold.z)) threshold = x;
  });

  // Effort, for items logged with how hard: easy to moderate against hard, the same day
  let intensity = null;
  if (s.intensity?.size) {
    const w = [], wo = [];
    for (const d of domain) if (s.value(d) > 0 && s.intensity.has(d)) (s.intensity.get(d) > 2 ? w : wo).push(pain.get(d));
    if (w.length && wo.length) intensity = { nWith: w.length, nWithout: wo.length, meanWith: mean(w), meanWithout: mean(wo), diff: mean(w) - mean(wo) };
  }

  // The item's own p-value: its best comparison with enough days each side, adjusted within the item
  const testable = comps.filter(c => c.side >= COMPARE_SIDE && c.pItem != null);
  const best = testable.length ? testable.reduce((a, b) => (b.pItem < a.pItem || (b.pItem === a.pItem && Math.abs(b.z) > Math.abs(a.z)) ? b : a)) : null;
  const logged = domain.filter(d => s.value(d) > 0);

  return {
    id: s.id, name: s.name, kind: s.kind, role: s.role, measure: s.measure, href: s.href, up: s.up, down: s.down, unit: s.unit, subject: s,
    n: s.measure === 'score' ? domain.length : logged.length, nDays: domain.length, domain, logged,
    typical: nonzero.length ? median(nonzero) : null, max: nonzero.length ? Math.max(...nonzero) : null, split, isOn,
    lags, comps, best, p: best?.pItem ?? null, q: null, dose, threshold, intensity,
    headline: null, shown: null, confidence: comps.some(c => c.side >= MIN_SIDE) ? 'Weak' : 'Not enough data', notes: [],
  };
}

/**
 * Does a comparison hold up beyond its own lag and cut? Presence and the dose trend: the same direction at a
 * neighbouring lag, at least a third the size. A threshold (picked from several cuts, so easier to be fooled
 * by): the same direction, at least a third the size, in both the earlier and the later half of the days.
 */
export function consistent(r, c, ctx) {
  const same = o => o.diff != null && Math.sign(o.diff) === Math.sign(c.diff) && Math.abs(o.diff) >= Math.abs(c.diff) / 3;
  if (c.type === 'presence') return r.lags.some(l => Math.abs(l.lag - c.lag) === 1 && same(l));
  if (c.type === 'dose') return r.comps.some(o => o.type === 'dose' && Math.abs(o.lag - c.lag) === 1 && Math.sign(o.rho) === Math.sign(c.rho) && Math.abs(o.rho) >= Math.abs(c.rho) / 3);
  const days = r.measure === 'amount' ? r.domain.filter(d => r.subject.value(d) > 0) : r.domain;
  const mid = ctx.dates[Math.floor(ctx.dates.length / 2)];
  return [days.filter(d => d < mid), days.filter(d => d >= mid)].every(part => {
    const h = comparePain(part, ctx.pain, d => r.subject.value(d) > c.cut, c.lag);
    return h.nWith >= 2 && h.nWithout >= 2 && same(h);
  });
}

/**
 * The tier for one item, once its q-value is known, and the checks and notes that go with it.
 *   Strong: q < 0.05, 10+ days each side, a gap of 0.5+.
 *   Moderate: q < 0.10, 6+ days each side, a gap of 0.5+.
 *   Worth watching: not either of those, but a comparison with 5+ days each side, a gap of 0.5+, an
 *     unadjusted p under 0.15 and the same direction beyond its own lag or cut (consistent, above). It's said
 *     with a hedge and its days, never as a finding to act on alone; test/engine.test.js holds a factor with
 *     no effect to reaching it in at most a fifth of diaries.
 * Checks: weekdays against weekends, and another item logged on most of the same days. Either can explain a
 * gap away; that's said, and costs a step (Worth watching keeps its place, with the note beside it).
 */
function judge(r, ctx) {
  const s = r.subject, { pain } = ctx;
  const amount = r.measure === 'amount';
  let headline = null;
  const b = r.best;
  if (b && r.q != null && Math.abs(b.diff) >= STRONG_GAP) {
    if (r.q < STRONG_Q && b.side >= STRONG_SIDE) headline = { ...b, confidence: 'Strong' };
    else if (r.q < MODERATE_Q && b.side >= MODERATE_SIDE) headline = { ...b, confidence: 'Moderate' };
  }
  if (!headline && !r.mergedInto) {
    const watch = r.comps.filter(c => (c.type === 'presence' || c.primary) && c.side >= COMPARE_SIDE && c.pRaw != null && c.pRaw < WATCH_P && Math.abs(c.diff) >= WATCH_GAP && consistent(r, c, ctx))
      .sort((a, b) => a.pRaw - b.pRaw || Math.abs(b.diff) - Math.abs(a.diff));
    if (watch.length) headline = { ...watch[0], confidence: 'Worth watching' };
  }

  const notes = r.notes;
  const testOf = x => (x.type === 'threshold' ? d => s.value(d) > x.cut : d => r.isOn(s.value(d)));
  const daysOf = x => (x.type === 'threshold' && amount ? r.domain.filter(d => s.value(d) > 0) : r.domain);
  const weekendCheck = x => {
    if (!x || x.type === 'dose' || ctx.weekend.gap < WEEKEND_GAP || Math.min(x.nWith, x.nWithout) < MIN_SIDE) return x;
    const test = testOf(x), days = daysOf(x);
    const we = d => ctx.weekend.days.includes(dayOf(addDays(d, x.lag)));
    const parts = [true, false].map(flag => comparePain(days.filter(d => we(d) === flag), pain, test, x.lag));
    const usable = parts.filter(c => c.nWith >= 2 && c.nWithout >= 2);
    const total = usable.reduce((a, c) => a + c.nWith + c.nWithout, 0);
    const within = total ? usable.reduce((a, c) => a + c.diff * (c.nWith + c.nWithout), 0) / total : null;
    // Weekend-heavy: on those days far more often than days in general are
    const share = parts[0].nWith / Math.max(1, parts[0].nWith + parts[1].nWith);
    const base = days.filter(we).length / Math.max(1, days.length);
    const words = weekendWords(ctx.weekend.days);
    if (within != null && Math.abs(within) >= Math.abs(x.diff) / 2 && Math.sign(within) === Math.sign(x.diff)) {
      // The gap holds within weekends and within weekdays, so it isn't explained away; still worth knowing
      if (share >= 0.5 && share >= (ctx.dates.filter(we).length / ctx.dates.length) * 1.4 && !notes.some(n => n.kind === 'weekend')) notes.push({ kind: 'weekend', text: `Often on ${words}`, share, holds: true });
      return x;
    }
    if (!notes.some(n => n.kind === 'weekend')) notes.push({ kind: 'weekend', text: share >= 0.5 ? `Mostly on ${words}` : share >= base * 1.4 ? `Often on ${words}` : `Partly the higher pain on ${words}`, share });
    return { ...x, confidence: lower(x.confidence), within };
  };
  const cologCheck = x => {
    if (!x || x.type === 'dose' || s.kind !== 'factor') return x;
    const test = testOf(x), days = daysOf(x), mine = days.filter(test);
    for (const o of ctx.subjects) {
      if (o === s || o.kind !== 'factor' || o.measure === 'score' || !mine.length) continue;
      const share = mine.filter(d => o.value(d) > 0).length / mine.length;
      if (share < COLOG_SHARE || r.domain.filter(d => o.value(d) > 0).length / r.domain.length > 0.85) continue;
      const without = comparePain(days.filter(d => !(o.value(d) > 0)), pain, test, x.lag);
      // Nearly always together, so too few days apart to tell them apart: that's said, and it costs a step too
      if (without.nWith < 3 || without.nWithout < 3) {
        if (share < 0.8) continue;
        notes.push({ kind: 'colog', text: `Nearly always logged with ${midName(o.name)}`, with: o.id });
        return { ...x, confidence: lower(x.confidence) };
      }
      if (Math.abs(without.diff) < Math.abs(x.diff) / 3 || Math.sign(without.diff) !== Math.sign(x.diff)) {
        notes.push({ kind: 'colog', text: `Often logged with ${midName(o.name)}`, with: o.id });
        return { ...x, confidence: lower(x.confidence) };
      }
    }
    return x;
  };
  if (headline) headline = cologCheck(weekendCheck(headline));
  // A threshold the card shows on a line of its own gets the weekend check too
  if (r.threshold && headline?.type !== 'threshold' && r.threshold.side >= COMPARE_SIDE) weekendCheck({ ...r.threshold, confidence: 'Weak' });
  if (headline?.type === 'threshold') r.threshold = headline;

  // What every screen draws: the headline, else plain presence at the lag with the most to say
  const usable = r.lags.filter(l => l.diff != null && l.confidence !== 'Not enough data');
  const bestLag = usable.length ? usable.reduce((a, b) => ((b.p ?? 1) < (a.p ?? 1) ? b : a)) : r.lags.find(l => l.diff != null) ?? null;
  r.headline = headline;
  r.shown = headline ?? (bestLag ? { type: 'presence', ...bestLag } : null);
  if (headline) r.confidence = headline.confidence;

  // Logged mostly early on: the result reflects that time only
  const { dates } = ctx, logged = r.logged;
  if (s.kind === 'factor' && logged.length >= 4 && dates.length >= 9) {
    const third = dates[Math.floor(dates.length / 3)];
    if (logged.filter(d => d < third).length / logged.length > 0.5 && logged.at(-1) < dates[Math.floor((dates.length * 2) / 3)]) {
      notes.push({ kind: 'lapse', text: `Mostly logged until ${parseDate(logged.at(-1)).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, then lapsed`, until: logged.at(-1) });
    }
  }
  // Marked as one thing, acting like the other: suggest moving it
  if (s.kind === 'factor' && headline) {
    if (s.role === 'trigger' && headline.diff < 0) notes.push({ kind: 'relabel', to: 'helper', text: `${s.name} has gone with less pain, not more.` });
    else if (s.role === 'helper' && headline.diff > 0 && !SESSION.test(s.name)) notes.push({ kind: 'relabel', to: 'unsure', text: `${s.name} has gone with more pain, not less.` });
    else if (s.role === 'unsure') notes.push({ kind: 'relabel', to: headline.diff > 0 ? 'trigger' : 'helper', text: '' });
  }
  return r;
}

/** Benjamini–Hochberg q-values for a list of p-values, in the same order. */
export function bh(ps) {
  const m = ps.length, order = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), q = new Array(m);
  let run = 1;
  for (let k = m - 1; k >= 0; k--) { run = Math.min(run, (order[k][0] * m) / (k + 1)); q[order[k][1]] = run; }
  return q;
}

/** P(X ≥ k) for X hypergeometric: k of n picked days among K marked days out of N. */
export function hyperTail(k, N, K, n) {
  const lc = (a, b) => (b < 0 || b > a ? -Infinity : lf(a) - lf(b) - lf(a - b));
  let p = 0;
  for (let x = k; x <= Math.min(n, K); x++) p += Math.exp(lc(K, x) + lc(N - K, n - x) - lc(N, n));
  return Math.min(1, p);
}
const lfCache = [0];
function lf(n) { for (let i = lfCache.length; i <= n; i++) lfCache[i] = lfCache[i - 1] + Math.log(i); return lfCache[n]; }

/** Where to split a score's days into higher and lower: the value that divides them most evenly. */
export function balancedCut(values) {
  const distinct = [...new Set(values)].sort((a, b) => a - b);
  if (distinct.length < 2) return null;
  let best = null, bestGap = Infinity;
  for (const v of distinct.slice(0, -1)) {
    const gap = Math.abs(values.filter(x => x <= v).length - values.length / 2);
    if (gap < bestGap) { best = v; bestGap = gap; }
  }
  return best;
}

// ---------- The whole diary ----------

const LEG = r => /^leg_/.test(regionById[r]?.parentRegion ?? '');

/**
 * Everything, for one window of the diary (all of it unless from is given):
 * { from, to, dates, pain, stats: { mean, median, min, max, firstHalf, secondHalf, halves }, high: { cut, dates },
 *   subjects: [analyseSubject results], findings: [strongest first], thin: [Weak and Not enough data],
 *   combos, before: [high-pain run-ups], flares, regions, newRegions, reminders, weekdays, painTypes }
 */
export function analyse(data, factors, { today, from = null } = {}) {
  const entries = data.dailyEntries.filter(e => e.painScore != null && e.date <= today && (!from || e.date >= from)).sort((a, b) => a.date.localeCompare(b.date));
  const dates = entries.map(e => e.date);
  const pain = new Map(entries.map(e => [e.date, e.painScore]));
  const ps = entries.map(e => e.painScore);
  const out = { from: dates[0] ?? null, to: dates.at(-1) ?? null, dates, pain, subjects: [], findings: [], thin: [], combos: [], before: [], regions: [], newRegions: [], flares: [], high: { cut: null, dates: [] } };
  if (!dates.length) return out;
  const half = Math.ceil(dates.length / 2);
  const firstHalf = dates.slice(0, half), secondHalf = dates.slice(half);
  out.stats = {
    mean: mean(ps), median: median(ps), min: Math.min(...ps), max: Math.max(...ps),
    halves: [firstHalf, secondHalf],
    firstHalf: mean(firstHalf.map(d => pain.get(d))), secondHalf: secondHalf.length ? mean(secondHalf.map(d => pain.get(d))) : null,
  };
  // High-pain days, judged against the user's own range: at their 80th percentile or above, and a point or more over their median
  // (Pain comes in whole numbers, so many days share a value: the cut is the lowest level reached on no
  // more than a fifth of days, which is what "the 80th percentile or above" means once ties are counted)
  const levels = [...new Set(ps)].sort((a, b) => a - b);
  const top = levels.find(v => ps.filter(x => x >= v).length / ps.length <= 0.2) ?? levels.at(-1);
  const cut = Math.max(top, median(ps) + 1);
  out.high = { cut, dates: dates.filter(d => pain.get(d) >= cut) };

  // Weekday against weekend pain, for the checks below and for its own sake
  const byWeekday = Array.from({ length: 7 }, () => []);
  for (const d of dates) byWeekday[parseDate(d).getDay()].push(pain.get(d));
  let weekend = { days: WEEKENDS[0], gap: 0, weekend: null, weekday: null };
  for (const days of WEEKENDS) {
    const we = dates.filter(d => days.includes(dayOf(d))).map(d => pain.get(d)), wd = dates.filter(d => !days.includes(dayOf(d))).map(d => pain.get(d));
    if (we.length < 3 || wd.length < 3) continue;
    const gap = Math.abs(mean(we) - mean(wd));
    if (gap > weekend.gap) weekend = { days, gap, weekend: mean(we), weekday: mean(wd) };
  }
  out.weekdays = { means: byWeekday.map(x => (x.length ? mean(x) : null)), counts: byWeekday.map(x => x.length), weekend };

  const subjects = subjectsOf(data, factors);
  const ctx = { dates, pain, weekend, subjects };
  out.subjects = subjects.map(s => analyseSubject(s, ctx));

  // Items that move together day to day are one thing measured twice (steps and walking distance): they're
  // judged as one, under the one with more days, and the other points to it. Decided from the items alone,
  // never from pain, so it can't flatter a result.
  const movers = out.subjects.filter(r => r.kind !== 'factor' || r.measure !== 'yesno');
  for (let i = 0; i < movers.length; i++) for (let j = i + 1; j < movers.length; j++) {
    const a = movers[i], b = movers[j];
    if (a.mergedInto || b.mergedInto) continue;
    const both = a.domain.filter(d => b.subject.value(d) != null);
    if (both.length < MERGE_DAYS) continue;
    const xa = both.map(d => a.subject.value(d)), xb = both.map(d => b.subject.value(d));
    if (new Set(xa).size < 3 || new Set(xb).size < 3) continue;
    const rho = spearman(xa, xb);
    if (rho == null || rho < MERGE_RHO) continue;
    // Named after the one with more days; on a tie the one with more to say, its p doubled for the choice
    const tie = a.nDays === b.nDays;
    const [keep, drop] = tie ? ((b.p ?? 1) < (a.p ?? 1) ? [b, a] : [a, b]) : b.nDays > a.nDays ? [b, a] : [a, b];
    if (tie && keep.p != null) keep.p = Math.min(1, keep.p * 2);
    drop.mergedInto = keep.id;
    keep.merged = [...(keep.merged ?? []), drop.id];
    keep.notes.push({ kind: 'merged', text: `Moves with ${midName(drop.name)}, so they count as one`, short: `counted with ${midName(drop.name)}`, with: drop.id });
    drop.notes.push({ kind: 'merged', text: `Moves with ${midName(keep.name)}, so they count as one`, short: `counted with ${midName(keep.name)}`, with: keep.id });
  }

  // High-pain days: what came in the 48 hours before them (that day and the day before), against how often
  // it does on any day. How surprising that count is comes from the hypergeometric tail: drawing that many
  // high-pain days at random, how often would this many fall near the item?
  const beforeAll = [];
  if (out.high.dates.length >= 3) {
    for (const r of out.subjects) {
      if (r.kind !== 'factor' || r.measure === 'score') continue;
      const near = d => [d, addDays(d, -1)].some(x => r.subject.value(x) > 0);
      const k = out.high.dates.filter(near).length, n = out.high.dates.length;
      const K = dates.filter(near).length, base = K / dates.length;
      if (k < LIFT_MIN) continue;
      const item = { id: r.id, name: r.name, k, n, K, N: dates.length, base, lift: base ? k / n / base : 0, p: hyperTail(k, dates.length, K, n) };
      beforeAll.push(item);
      const usual = base >= 0.5 && item.p >= 0.1;
      if (k / n >= 0.6) r.notes.push({ kind: 'before', text: `Came before ${k} of ${n} high-pain days${usual ? ', as it does on most days' : ''}`, short: k === n ? `before all ${n} high-pain days${usual ? ', as on most days' : ''}` : null, item });
    }
  }

  // Pairs among the most logged items: only where the two together go beyond what each does alone. A pair
  // too small to test still counts in the false discovery rate, as one more thing looked at.
  const pairPs = [];
  const pool = out.subjects.filter(r => !r.mergedInto && ((r.kind === 'factor' && r.measure !== 'score') || r.id === 'derived-exercise')).sort((a, b) => b.n - a.n).slice(0, COMBO_FROM);
  for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
    const a = pool[i], b = pool[j];
    if (b.id === 'derived-exercise' && SESSION.test(a.name)) continue;
    const cells = { both: [], aOnly: [], bOnly: [], neither: [] };
    for (const d of dates) {
      const A = a.subject.value(d) > 0, B = b.subject.value(d) > 0;
      cells[A ? (B ? 'both' : 'aOnly') : B ? 'bOnly' : 'neither'].push(pain.get(d));
    }
    if (Object.values(cells).some(c => c.length < COMBO_CELL)) continue;
    const m = Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, mean(v)]));
    const extra = m.both - (m.aOnly + m.bOnly - m.neither);
    if (Math.abs(extra) < COMBO_GAP) { pairPs.push(1); continue; }
    // Chance: shuffle pain across the days and see how often the interaction is this big
    const all = dates.map(d => pain.get(d)), labels = dates.map(d => (a.subject.value(d) > 0 ? 1 : 0) + (b.subject.value(d) > 0 ? 2 : 0));
    const rand = seeded(`engine|pair|${a.id}|${b.id}|${dates.length}`);
    let as = 0;
    for (let r = 0; r < SHUFFLES; r++) {
      const sh = [...all];
      for (let k = sh.length - 1; k > 0; k--) { const x = Math.floor(rand() * (k + 1)); [sh[k], sh[x]] = [sh[x], sh[k]]; }
      const s = [0, 0, 0, 0], c = [0, 0, 0, 0];
      labels.forEach((l, k) => { s[l] += sh[k]; c[l]++; });
      const mm = s.map((v, k) => v / c[k]);
      if (Math.abs(mm[3] - (mm[1] + mm[2] - mm[0])) >= Math.abs(extra) - 1e-9) as++;
    }
    const p = (as + 1) / (SHUFFLES + 1);
    out.combos.push({ id: `pair.${a.id}.${b.id}`, a: { id: a.id, name: a.name }, b: { id: b.id, name: b.name }, cells: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, v.length])), means: m, extra, p, q: null, confidence: 'Weak' });
  }

  // One false discovery rate across everything looked at: items, pairs and high-pain run-ups
  const family = [
    ...out.subjects.filter(r => !r.mergedInto && r.p != null).map(r => ({ p: r.p, set: q => { r.q = q; } })),
    ...out.combos.map(c => ({ p: c.p, set: q => { c.q = q; } })),
    ...pairPs.map(p => ({ p, set: () => {} })),
    ...beforeAll.map(b => ({ p: b.p, set: q => { b.q = q; } })),
  ];
  bh(family.map(x => x.p)).forEach((q, i) => family[i].set(q));
  for (const r of out.subjects) judge(r, ctx);
  for (const c of out.combos) { const small = Math.min(...Object.values(c.cells)); c.confidence = confidenceOf(small, small, c.q, c.extra); }
  out.before = beforeAll.filter(b => b.q < BEFORE_Q).sort((a, b) => a.p - b.p);

  // Flares (5+ for 2+ days), each with what was logged in the 48 hours before it started
  out.flares = flareEpisodes(entries, []).map(f => ({
    ...f, before: out.subjects.filter(r => r.kind === 'factor' && [addDays(f.start, -1), addDays(f.start, -2)].some(d => r.subject.value(d) > 0)).map(r => r.name),
  }));

  // Where it hurt: each region's days and mean intensity in each half
  const entryById = new Map(data.dailyEntries.map(e => [e.id, e]));
  const inHalf = [new Set(firstHalf), new Set(secondHalf)];
  const regions = new Map();
  for (const m of data.painMarkers ?? []) {
    const e = entryById.get(m.dailyEntryId);
    if (!e || !pain.has(e.date) || !regionById[m.regionId]) continue;
    if (!regions.has(m.regionId)) regions.set(m.regionId, [new Map(), new Map()]);
    const h = inHalf[0].has(e.date) ? 0 : 1;
    const days = regions.get(m.regionId)[h];
    days.set(e.date, Math.max(days.get(e.date) ?? 0, m.intensity ?? 0));
  }
  out.regions = [...regions].map(([id, halves]) => ({
    id, name: regionById[id].displayName, leg: LEG(id),
    halves: halves.map(m => ({ days: m.size, mean: m.size ? mean([...m.values()]) : null, dates: [...m.keys()].sort() })),
  })).sort((a, b) => (b.halves[0].days + b.halves[1].days) - (a.halves[0].days + a.halves[1].days));
  out.newRegions = secondHalf.length ? out.regions.filter(r => !r.halves[0].days && r.halves[1].days) : [];

  // Movement nudges acted on
  const fired = (data.reminderEvents ?? []).filter(e => e.firedAt && (!from || e.firedAt.slice(0, 10) >= from) && e.firedAt.slice(0, 10) <= today);
  out.reminders = { fired: fired.length, acted: fired.filter(e => e.outcome === 'moved' || e.outcome === 'already_moved').length };

  // What the pain felt like, where more than one word has been used
  const typed = entries.filter(e => e.painType);
  if (typesInUse(typed)) {
    const by = new Map();
    for (const e of typed) { const t = cleanType(e.painType); by.set(t, [...(by.get(t) ?? []), e.painScore]); }
    out.painTypes = [...by].map(([type, xs]) => ({ type, n: xs.length, mean: mean(xs) })).sort((a, b) => b.n - a.n);
  }

  // Findings: by the weight of evidence, the tier, then the days behind it
  const conf = x => rank(x.confidence);
  const fromSubjects = out.subjects.filter(r => r.headline && !r.mergedInto).map(r => ({ id: `subject.${r.id}`, kind: 'subject', subject: r.id, confidence: r.headline.confidence, diff: r.headline.diff, n: Math.min(r.headline.nWith, r.headline.nWithout), r }));
  const fromCombos = out.combos.filter(c => conf(c) >= rank('Moderate')).map(c => ({ id: c.id, kind: 'pair', confidence: c.confidence, diff: c.extra, n: Math.min(...Object.values(c.cells)), c }));
  out.findings = [...fromSubjects, ...fromCombos].sort((a, b) => conf(b) - conf(a) || b.n - a.n || Math.abs(b.diff) - Math.abs(a.diff));
  // Everything else with something to compare: 5+ days each side, but no tier
  out.unclear = out.subjects.filter(r => !r.headline && !r.mergedInto && r.kind !== 'health' && r.shown?.diff != null && Math.min(r.shown.nWith, r.shown.nWithout) >= COMPARE_SIDE)
    .sort((a, b) => b.n - a.n);
  // And what hasn't enough days yet
  out.thin = out.subjects.filter(r => !r.headline && !r.mergedInto && r.kind !== 'health' && !out.unclear.includes(r)).sort((a, b) => b.n - a.n);
  return out;
}

/** The analysis for one window, worked out once for each state of the diary. */
const memo = new Map();
export function engineFor(data, factors, today, from = null) {
  const key = [today, from, data.dailyEntries.length, data.dailyEntries.reduce((n, e) => n + (e.painScore ?? 0) * 3 + (e.stressScore ?? 0) + (e.sleepQuality ?? 0) * 7, 0),
    (data.factorLogs ?? []).length, (data.factorLogs ?? []).reduce((s, l) => s + Number(l.value || 0) + Number(l.intensity || 0), 0),
    (data.healthDays ?? []).length, (data.routineCompletions ?? []).length, (data.painMarkers ?? []).length, (data.reminderEvents ?? []).length,
    factors.map(f => f.id + f.role + f.measureType).join()].join('|');
  if (memo.has(key)) return memo.get(key);
  const result = analyse(data, factors, { today, from });
  if (memo.size > 8) memo.clear();
  memo.set(key, result);
  return result;
}

export const daySpan = (a, b) => daysBetween(a, b) + 1;
