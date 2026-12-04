import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tP, welch, correlate, rankCorrelate, varianceRatio, signTest, ols, ibeta } from '../web/lib/stats.js';

const near = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('t distribution p-values match tables', () => {
  near(tP(2.228, 10), 0.05, 2e-4);
  near(tP(2.086, 20), 0.05, 2e-4);
  near(tP(1.96, 1e6), 0.05, 2e-4);
  near(tP(0, 5), 1);
  near(ibeta(0.5, 2, 2), 0.5);
});

test("Welch's t-test (known example)", () => {
  // Welch 1947 style example; checked against R t.test
  const a = [27.5, 21.0, 19.0, 23.6, 17.0, 17.9, 16.9, 20.1, 21.9, 22.6, 23.1, 19.6, 19.0, 21.7, 21.4];
  const b = [27.1, 22.0, 20.8, 23.4, 23.4, 23.5, 25.8, 22.0, 24.8, 20.2, 21.9, 22.1, 22.9, 20.5, 24.4];
  const w = welch(a, b);
  near(w.t, -2.46, 0.01);
  near(w.df, 24.99, 0.05);
  near(w.p, 0.021, 0.002);
});

test('correlation and its p-value', () => {
  const pairs = [[1, 2], [2, 4], [3, 5], [4, 4], [5, 6], [6, 7], [7, 8], [8, 9]];
  const c = correlate(pairs);
  near(c.r, 0.9653, 1e-3);
  assert.ok(c.p < 0.001);
  assert.equal(correlate([[1, 1], [2, 2]]), null);
  near(rankCorrelate([[1, 10], [2, 20], [3, 30], [4, 40], [5, 50]]).r, 1);
});

test('variance ratio and sign tests', () => {
  const v = varianceRatio([1, 9, 2, 8, 1, 9, 2, 8], [5, 5.2, 4.9, 5.1, 5, 4.8, 5.2, 5]);
  assert.ok(v.ratio > 100 && v.p < 0.001);
  near(signTest(0, 5), 0.0625);
  near(signTest(5, 10), 1);
});

test('least squares recovers a line and its fit', () => {
  const X = [], y = [];
  for (let i = 0; i < 30; i++) { X.push([i]); y.push(2 + 0.5 * i + (i % 3 - 1) * 0.1); }
  const m = ols(X, y);
  near(m.beta[0], 2, 0.05); near(m.beta[1], 0.5, 0.01);
  assert.ok(m.r2 > 0.99 && m.p[1] < 1e-6);
  near(m.predict([40]), 22, 0.1);
});
