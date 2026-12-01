import { COMPETENCY_LEVELS, type CompetencyKey } from '@freenem/shared';
import type { Grades } from './fixture.js';

type Pair = readonly [human: number, ai: number];

export interface GradePair {
  human: Grades;
  ai: Grades;
}

interface ErrorMetrics {
  mae: number | null;
  meanBias: number | null;
}

interface CompetencyMetrics extends ErrorMetrics {
  quadraticWeightedKappa: number | null;
  exactAgreement: number | null;
  adjacentAgreement: number | null;
}

interface TotalMetrics extends ErrorMetrics {
  pearsonR: number | null;
  within100: number | null;
}

function errorMetrics(pairs: readonly Pair[]): ErrorMetrics {
  if (pairs.length === 0) return { mae: null, meanBias: null };
  return {
    mae: pairs.reduce((sum, [human, ai]) => sum + Math.abs(ai - human), 0) / pairs.length,
    meanBias: pairs.reduce((sum, [human, ai]) => sum + ai - human, 0) / pairs.length,
  };
}

function agreement(pairs: readonly Pair[], tolerance: number): number | null {
  if (pairs.length === 0) return null;
  return pairs.filter(([human, ai]) => Math.abs(ai - human) <= tolerance).length / pairs.length;
}

function quadraticWeightedKappa(pairs: readonly Pair[]): number | null {
  if (pairs.length === 0) return null;
  const scores = COMPETENCY_LEVELS.map((level) => ({
    level,
    humanCount: pairs.filter(([human]) => human === level).length,
    aiCount: pairs.filter(([, ai]) => ai === level).length,
  }));
  const observed = pairs.reduce((sum, [human, ai]) => sum + (ai - human) ** 2, 0);
  let expected = 0;
  for (const human of scores) {
    for (const ai of scores) {
      expected += (ai.level - human.level) ** 2 * human.humanCount * ai.aiCount;
    }
  }
  return expected === 0 ? null : 1 - (observed * pairs.length) / expected;
}

function pearsonR(pairs: readonly Pair[]): number | null {
  if (pairs.length < 2) return null;
  const humanMean = pairs.reduce((sum, [human]) => sum + human, 0) / pairs.length;
  const aiMean = pairs.reduce((sum, [, ai]) => sum + ai, 0) / pairs.length;
  let covariance = 0;
  let humanVariance = 0;
  let aiVariance = 0;
  for (const [human, ai] of pairs) {
    const x = human - humanMean;
    const y = ai - aiMean;
    covariance += x * y;
    humanVariance += x ** 2;
    aiVariance += y ** 2;
  }
  return humanVariance === 0 || aiVariance === 0
    ? null
    : covariance / Math.sqrt(humanVariance * aiVariance);
}

export function calculateMetrics(results: readonly GradePair[]): {
  competencies: Record<CompetencyKey, CompetencyMetrics>;
  total: TotalMetrics;
} {
  const forIndex = (index: 0 | 1 | 2 | 3 | 4 | 5): Pair[] =>
    results.map(({ human, ai }) => [human[index], ai[index]]);
  const competency = (index: 0 | 1 | 2 | 3 | 4): CompetencyMetrics => {
    const pairs = forIndex(index);
    return {
      ...errorMetrics(pairs),
      quadraticWeightedKappa: quadraticWeightedKappa(pairs),
      exactAgreement: agreement(pairs, 0),
      adjacentAgreement: agreement(pairs, 40),
    };
  };
  const totals = forIndex(5);
  return {
    competencies: {
      c1: competency(0),
      c2: competency(1),
      c3: competency(2),
      c4: competency(3),
      c5: competency(4),
    },
    total: {
      ...errorMetrics(totals),
      pearsonR: pearsonR(totals),
      within100: agreement(totals, 100),
    },
  };
}
