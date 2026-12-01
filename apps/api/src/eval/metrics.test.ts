import { describe, expect, it } from 'vitest';
import type { Grades } from './fixture.js';
import { calculateMetrics } from './metrics.js';

const grades = (score: Grades[0]): Grades => [score, score, score, score, score, score * 5];

describe('calculateMetrics', () => {
  it('reports perfect agreement when grades match at distinct levels', () => {
    const { competencies, total } = calculateMetrics(
      [grades(0), grades(200)].map((human) => ({ human, ai: human })),
    );
    for (const metrics of Object.values(competencies)) {
      expect(metrics).toEqual({
        quadraticWeightedKappa: 1,
        exactAgreement: 1,
        adjacentAgreement: 1,
        meanBias: 0,
        mae: 0,
      });
    }
    expect(total).toEqual({ meanBias: 0, mae: 0, pearsonR: 1, within100: 1 });
  });

  it('computes QWK from expected and observed disagreement and includes the adjacent boundary', () => {
    const { competencies, total } = calculateMetrics([
      { human: grades(0), ai: grades(0) },
      { human: grades(40), ai: grades(80) },
      { human: grades(80), ai: grades(80) },
    ]);
    // Distâncias quadráticas em níveis: observado = 1/3; esperado = 15/9.
    expect(competencies.c1.quadraticWeightedKappa).toBeCloseTo(1 - 1 / 3 / (15 / 9));
    expect(competencies.c1).toMatchObject({
      exactAgreement: 2 / 3,
      adjacentAgreement: 1,
      meanBias: 40 / 3,
      mae: 40 / 3,
    });
    expect(total.mae).toBe(200 / 3);
    expect(total.pearsonR).toBeCloseTo(Math.sqrt(3) / 2);
  });

  it('distinguishes signed bias from MAE and counts totals within ±100', () => {
    const { competencies, total } = calculateMetrics([
      { human: [80, 80, 80, 80, 80, 400], ai: [0, 40, 80, 80, 80, 280] },
      { human: [80, 80, 80, 80, 80, 400], ai: [120, 80, 80, 80, 80, 440] },
    ]);
    expect(competencies.c1).toMatchObject({
      exactAgreement: 0,
      adjacentAgreement: 0.5,
      meanBias: -20,
      mae: 60,
    });
    expect(competencies.c2.exactAgreement).toBe(0.5);
    expect(total).toEqual({ mae: 80, meanBias: -40, pearsonR: null, within100: 0.5 });
  });

  it('returns null for undefined metrics rather than manufacturing agreement', () => {
    const empty = calculateMetrics([]);
    expect(Object.values(empty.competencies.c1)).toEqual(Array(5).fill(null));
    expect(Object.values(empty.total)).toEqual(Array(4).fill(null));
    const same = calculateMetrics([{ human: grades(120), ai: grades(120) }]);
    expect(same.competencies.c1.quadraticWeightedKappa).toBeNull();
    expect(same.competencies.c1.exactAgreement).toBe(1);
    expect(same.total.pearsonR).toBeNull();
  });
});
