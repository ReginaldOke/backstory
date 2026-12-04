// Small, exact statistics for the findings: Welch's t-test, the significance of a correlation, the
// variance-ratio test, a sign test, and least squares with a few predictors. Pure, tested in test/stats.test.js.

export const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
export const variance = xs => { const m = mean(xs); return xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1); };
export const sd = xs => Math.sqrt(variance(xs));
export const median = xs => { const s = [...xs].sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };

// Log gamma (Lanczos), for the incomplete beta
function lgamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, tmp = x + 5.5, ser = 1.000000000190015;
  tmp -= (x + 0.5) * Math.log(tmp);
  for (const k of c) ser += k / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}
// Continued fraction for the incomplete beta (Numerical Recipes)
function betacf(a, b, x) {
  const EPS = 3e-12, FPMIN = 1e-300;
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
/** The regularised incomplete beta function I_x(a, b). */
export function ibeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** Two-sided p-value of a t statistic with df degrees of freedom. */
export const tP = (t, df) => (Number.isFinite(t) && df > 0 ? ibeta(df / (df + t * t), df / 2, 0.5) : 1);

/** Welch's t-test between two samples: { diff (a − b), t, df, p }, or null with under two in either. */
export function welch(a, b) {
  if (a.length < 2 || b.length < 2) return null;
  const va = variance(a) / a.length, vb = variance(b) / b.length, se = Math.sqrt(va + vb);
  const diff = mean(a) - mean(b);
  if (!se) return { diff, t: diff ? Infinity : 0, df: a.length + b.length - 2, p: diff ? 0 : 1 };
  const df = (va + vb) ** 2 / ((va ** 2) / (a.length - 1) + (vb ** 2) / (b.length - 1));
  const t = diff / se;
  return { diff, t, df, p: tP(t, df) };
}

/** Pearson's r over pairs [[x, y]], with its two-sided p-value: { r, n, p }, or null with under five or no spread. */
export function correlate(pairs) {
  const n = pairs.length;
  if (n < 5) return null;
  const mx = mean(pairs.map(p => p[0])), my = mean(pairs.map(p => p[1]));
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of pairs) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  if (!sxx || !syy) return null;
  const r = sxy / Math.sqrt(sxx * syy);
  const t = r * Math.sqrt((n - 2) / Math.max(1e-12, 1 - r * r));
  return { r, n, p: tP(t, n - 2) };
}

/** Spearman's rank correlation (Pearson's r on ranks, ties averaged), same shape as correlate. */
export function rankCorrelate(pairs) {
  const rank = vals => {
    const order = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]), out = new Array(vals.length);
    for (let i = 0; i < order.length;) {
      let j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2 + 1;
      i = j + 1;
    }
    return out;
  };
  const rx = rank(pairs.map(p => p[0])), ry = rank(pairs.map(p => p[1]));
  return correlate(rx.map((x, i) => [x, ry[i]]));
}

/** Two-sided p-value that two samples' variances differ (the F test): { ratio (a/b), p }. */
export function varianceRatio(a, b) {
  if (a.length < 4 || b.length < 4) return null;
  const va = variance(a), vb = variance(b);
  if (!va || !vb) return null;
  const F = va / vb, d1 = a.length - 1, d2 = b.length - 1;
  const cdf = ibeta((d1 * F) / (d1 * F + d2), d1 / 2, d2 / 2);
  return { ratio: F, p: Math.min(1, 2 * Math.min(cdf, 1 - cdf)) };
}

/** Two-sided sign test: chance of a split of k out of n at least this uneven if each way were equally likely. */
export function signTest(k, n) {
  if (!n) return 1;
  const lo = Math.min(k, n - k);
  let tail = 0;
  for (let i = 0; i <= lo; i++) tail += Math.exp(lgamma(n + 1) - lgamma(i + 1) - lgamma(n - i + 1) - n * Math.LN2);
  return Math.min(1, 2 * tail);
}

/**
 * Least squares: y against the columns of X (an intercept is added). Returns { beta (intercept first),
 * se, p (per coefficient), r2, residSd, predict(row) }, or null when there are too few rows or the
 * predictors don't vary independently.
 */
export function ols(X, y) {
  const n = y.length, k = (X[0]?.length ?? 0) + 1;
  if (n < k + 3) return null;
  const A = X.map(row => [1, ...row]);
  const AtA = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => A.reduce((s, r) => s + r[i] * r[j], 0)));
  const Aty = Array.from({ length: k }, (_, i) => A.reduce((s, r, m) => s + r[i] * y[m], 0));
  const inv = invert(AtA);
  if (!inv) return null;
  const beta = inv.map(row => row.reduce((s, v, j) => s + v * Aty[j], 0));
  const fit = A.map(r => r.reduce((s, v, j) => s + v * beta[j], 0));
  const sse = y.reduce((s, v, m) => s + (v - fit[m]) ** 2, 0), my = mean(y);
  const sst = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const df = n - k, s2 = sse / df;
  const se = inv.map((row, i) => Math.sqrt(Math.max(0, row[i] * s2)));
  return {
    beta, se, p: beta.map((b, i) => (se[i] ? tP(b / se[i], df) : 1)), r2: sst ? 1 - sse / sst : 0, residSd: Math.sqrt(s2), df, n,
    predict: row => [1, ...row].reduce((s, v, j) => s + v * beta[j], 0),
  };
}

function invert(M) {
  const n = M.length, A = M.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (Math.abs(A[piv][c]) < 1e-10) return null;
    [A[c], A[piv]] = [A[piv], A[c]];
    const d = A[c][c];
    for (let j = 0; j < 2 * n; j++) A[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c];
      for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[c][j];
    }
  }
  return A.map(row => row.slice(n));
}

/** How sure, in words, from a p-value: Strong, Clear, Early sign, or null when it could easily be chance. */
export const sureness = p => (p < 0.01 ? 'Strong' : p < 0.05 ? 'Clear' : p < 0.1 ? 'Early sign' : null);

/** A seeded random number generator (mulberry32), so a finding comes out the same each time it's worked out. */
export function seeded(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle(xs, rand) {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/** Shuffles runs of `size` in place of single values, so days that run together stay together. */
export function blockShuffle(xs, size, rand) {
  const blocks = [];
  for (let i = 0; i < xs.length; i += size) blocks.push(xs.slice(i, i + size));
  return shuffle(blocks, rand).flat();
}
/**
 * Permutation p-value: how often the statistic on shuffled data is at least as big as on the real data.
 * Exact under the shuffle, whatever the shape of the data; (count + 1) / (iters + 1) so it's never zero.
 */
export function permutationP(values, stat, reshuffle, iters = 500) {
  const seen = stat(values);
  if (!Number.isFinite(seen)) return { stat: seen, p: 1 };
  let count = 0;
  for (let i = 0; i < iters; i++) if (stat(reshuffle(values)) >= seen - 1e-12) count++;
  return { stat: seen, p: (count + 1) / (iters + 1) };
}

/** Lag-one autocorrelation of a series with gaps (pairs of neighbouring days that both have a value). */
export function autocorrelation(xs) {
  const pairs = [];
  for (let i = 1; i < xs.length; i++) if (xs[i] != null && xs[i - 1] != null) pairs.push([xs[i - 1], xs[i]]);
  return correlate(pairs)?.r ?? 0;
}
/**
 * A correlation between two series that each run in streaks: the p-value uses an effective number of
 * days, n(1 − ρxρy)/(1 + ρxρy) (Bartlett), so a run of similar days doesn't count as many separate ones.
 */
export function seriesCorrelate(pairs, rhoX, rhoY) {
  const c = correlate(pairs);
  if (!c) return null;
  const k = Math.max(0, rhoX) * Math.max(0, rhoY), nEff = Math.max(3, Math.min(c.n, (c.n * (1 - k)) / (1 + k)));
  const t = c.r * Math.sqrt((nEff - 2) / Math.max(1e-12, 1 - c.r * c.r));
  return { ...c, nEff, p: tP(t, nEff - 2) };
}

/** Benjamini–Hochberg adjusted p-values: controls the share of false finds when many things are tested. */
export function adjustMany(ps) {
  const order = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), out = new Array(ps.length);
  let min = 1;
  for (let r = order.length - 1; r >= 0; r--) {
    min = Math.min(min, (order[r][0] * order.length) / (r + 1));
    out[order[r][1]] = min;
  }
  return out;
}
