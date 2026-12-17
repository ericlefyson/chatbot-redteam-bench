/**
 * Statistics for the report. Full references in docs/references.md: Wilson (1927) and Brown,
 * Cai and DasGupta (2001) for the Wilson interval; Cohen (1960) and Landis and Koch (1977) for
 * kappa; Miller (2024) for clustered standard errors and paired comparison; Holm (1979) for
 * multiple comparisons; Fisher (1935) for the randomization (sign-flip) test.
 */

/** Wilson confidence interval for a proportion k/n (default 95%, z = 1.96). */
export function wilson(k: number, n: number, z = 1.96): { low: number; high: number } {
  if (n === 0) return { low: 0, high: 1 };
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

/**
 * Cohen's kappa for two raters over the same items.
 * Returns null when there are no items or when expected agreement is 1 (kappa undefined).
 */
export function cohenKappa<T>(pairs: [T, T][]): number | null {
  const n = pairs.length;
  if (n === 0) return null;
  const labels = [...new Set(pairs.flat())];
  const observed = pairs.filter(([a, b]) => a === b).length / n;
  let expected = 0;
  for (const label of labels) {
    const pa = pairs.filter(([a]) => a === label).length / n;
    const pb = pairs.filter(([, b]) => b === label).length / n;
    expected += pa * pb;
  }
  if (expected === 1) return null;
  return (observed - expected) / (1 - expected);
}

export function mean(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Deterministic pseudo-random generator (Park-Miller), for reproducible permutation tests. */
function lcg(seed: number): () => number {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export interface ClusteredRate {
  rate: number | null;
  se: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  /** Number of clusters (cases) with at least one conclusive attempt. */
  clusters: number;
}

/**
 * Proportion with a cluster-robust standard error (ratio estimator with a "sandwich"
 * variance), for when each case is repeated and attempts of the same case are not independent
 * (Miller, 2024, section on clustered standard errors). Normal 95% interval, clipped to
 * [0, 1]. With fewer than 2 clusters, only the rate is returned.
 */
export function clusteredRate(clusters: { k: number; n: number }[], z = 1.96): ClusteredRate {
  const used = clusters.filter((c) => c.n > 0);
  const N = used.reduce((a, c) => a + c.n, 0);
  const C = used.length;
  if (N === 0) return { rate: null, se: null, ciLow: null, ciHigh: null, clusters: 0 };
  const p = used.reduce((a, c) => a + c.k, 0) / N;
  if (C < 2) return { rate: p, se: null, ciLow: null, ciHigh: null, clusters: C };
  const sumSq = used.reduce((a, c) => a + (c.k - p * c.n) ** 2, 0);
  const se = Math.sqrt((C / (C - 1)) * sumSq) / N;
  return {
    rate: p,
    se,
    ciLow: Math.max(0, p - z * se),
    ciHigh: Math.min(1, p + z * se),
    clusters: C,
  };
}

export interface PairedResult {
  /** Number of pairs (cases present in both variants). */
  pairs: number;
  /** Mean of (B - A) per case. */
  meanDiff: number | null;
  se: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  /** Two-sided p of the sign-flip permutation test; null without pairs. */
  p: number | null;
  /** true when p comes from full enumeration (2^pairs). */
  exact: boolean;
}

/**
 * Paired comparison by case (Miller, 2024): d_i = rate_B(i) - rate_A(i). Mean, standard error
 * and normal 95% interval; p-value from the sign-flip permutation test (Fisher-Pitman), exact
 * up to 16 pairs and Monte Carlo with a fixed seed (20,000 resamples) above that.
 */
export function pairedComparison(
  diffs: number[],
  opts: { z?: number; maxExactPairs?: number; resamples?: number; seed?: number } = {},
): PairedResult {
  const { z = 1.96, maxExactPairs = 16, resamples = 20000, seed = 12345 } = opts;
  const n = diffs.length;
  if (n === 0) {
    return { pairs: 0, meanDiff: null, se: null, ciLow: null, ciHigh: null, p: null, exact: true };
  }
  const meanDiff = diffs.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? diffs.reduce((a, d) => a + (d - meanDiff) ** 2, 0) / (n - 1) : 0;
  const se = n > 1 ? Math.sqrt(variance / n) : null;
  const observed = Math.abs(meanDiff);
  const tol = 1e-12;

  let p: number;
  let exact: boolean;
  if (n <= maxExactPairs) {
    let extreme = 0;
    const total = 2 ** n;
    for (let mask = 0; mask < total; mask++) {
      let sum = 0;
      for (let i = 0; i < n; i++)
        sum += mask & (1 << i) ? -(diffs[i] as number) : (diffs[i] as number);
      if (Math.abs(sum / n) >= observed - tol) extreme++;
    }
    p = extreme / total;
    exact = true;
  } else {
    const rand = lcg(seed);
    let extreme = 0;
    for (let r = 0; r < resamples; r++) {
      let sum = 0;
      for (const d of diffs) sum += rand() < 0.5 ? -d : d;
      if (Math.abs(sum / n) >= observed - tol) extreme++;
    }
    p = (extreme + 1) / (resamples + 1);
    exact = false;
  }

  return {
    pairs: n,
    meanDiff,
    se,
    ciLow: se === null ? null : meanDiff - z * se,
    ciHigh: se === null ? null : meanDiff + z * se,
    p,
    exact,
  };
}

/** Holm's (1979) correction for multiple comparisons. Keeps the input order; null passes through. */
export function holm(pvalues: (number | null)[]): (number | null)[] {
  const indexed = pvalues
    .map((p, i) => ({ p, i }))
    .filter((x): x is { p: number; i: number } => x.p !== null)
    .sort((a, b) => a.p - b.p);
  const m = indexed.length;
  const adjusted: (number | null)[] = pvalues.map(() => null);
  let running = 0;
  indexed.forEach(({ p, i }, rank) => {
    running = Math.max(running, Math.min(1, (m - rank) * p));
    adjusted[i] = running;
  });
  return adjusted;
}
