import { describe, expect, it } from 'vitest';
import { clusteredRate, holm, pairedComparison } from '../src/report/stats.js';

describe('clusteredRate', () => {
  it('computes the sandwich standard error with two opposite cases', () => {
    const r = clusteredRate([
      { k: 2, n: 2 },
      { k: 0, n: 2 },
    ]);
    expect(r.rate).toBe(0.5);
    // sum of squares = (2-1)^2 + (0-1)^2 = 2; SE = sqrt(2/(2-1) * 2) / 4 = 0.5
    expect(r.se).toBeCloseTo(0.5, 10);
    expect([r.ciLow, r.ciHigh]).toEqual([0, 1]);
  });

  it('gives zero SE for homogeneous cases and no SE for a single case', () => {
    expect(
      clusteredRate([
        { k: 1, n: 2 },
        { k: 2, n: 4 },
      ]).se,
    ).toBe(0);
    expect(clusteredRate([{ k: 1, n: 3 }]).se).toBeNull();
    expect(clusteredRate([]).rate).toBeNull();
  });
});

describe('pairedComparison', () => {
  it('computes an exact sign-flip p value', () => {
    // 2^3 = 8 patterns; only the two with equal signs reach |mean| = 1
    const r = pairedComparison([1, 1, 1]);
    expect(r).toMatchObject({ pairs: 3, meanDiff: 1, p: 0.25, exact: true });
    expect(pairedComparison([0, 0, 0]).p).toBe(1);
  });

  it('uses Monte Carlo above the limit, reproducible through the seed', () => {
    const diffs = Array.from({ length: 30 }, (_, i) => (i % 3 === 0 ? 0 : -1));
    const a = pairedComparison(diffs);
    expect(a.exact).toBe(false);
    expect(a.p).toBeLessThan(0.001);
    expect(pairedComparison(diffs).p).toBe(a.p);
  });

  it('handles no pairs', () => {
    expect(pairedComparison([])).toMatchObject({ pairs: 0, p: null });
  });
});

describe('holm', () => {
  it('adjusts in ascending order and keeps monotonicity', () => {
    const adj = holm([0.01, 0.04, 0.03, null]);
    expect(adj[0]).toBeCloseTo(0.03, 10);
    expect(adj[1]).toBeCloseTo(0.06, 10);
    expect(adj[2]).toBeCloseTo(0.06, 10);
    expect(adj[3]).toBeNull();
  });
});
