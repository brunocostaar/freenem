import { readFile, writeFile } from 'node:fs/promises';
import { CorrectionRefusedError, type EssayCorrector } from '../modules/essays/corrector.js';
import {
  CorrectionInvalidOutputError,
  HeuristicFlaggedError,
  runCorrectionPipeline,
} from '../modules/essays/pipeline.js';
import { SanitizeError } from '../modules/essays/sanitize.js';
import { parseFixture, sha256, type EvalEssay } from './fixture.js';
import { calculateMetrics, type GradePair } from './metrics.js';

function failureKind(error: unknown) {
  if (error instanceof HeuristicFlaggedError) return 'heuristicFlagged';
  if (error instanceof CorrectionInvalidOutputError) return 'invalidOutput';
  if (error instanceof SanitizeError) return 'sanitizeError';
  if (error instanceof CorrectionRefusedError) return 'refused';
  return 'other';
}

async function grade(corrector: EssayCorrector, { id, theme, text, human }: EvalEssay) {
  try {
    const { correction, totalScore, model, status } = await runCorrectionPipeline(corrector, {
      theme,
      text,
    });
    if (status === 'flagged') return { id, model, failure: 'modelFlagged' } as const;
    const { c1, c2, c3, c4, c5 } = correction;
    const pair: GradePair = {
      human,
      ai: [c1.score, c2.score, c3.score, c4.score, c5.score, totalScore],
    };
    return { id, model, ...pair };
  } catch (error) {
    return { id, failure: failureKind(error) } as const;
  }
}

export async function runEvaluation(
  corrector: EssayCorrector,
  options: { file: string; out: string; model: string; concurrency: number; limit?: number },
) {
  const { file, out, model, concurrency, limit } = options;
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new Error('A concorrência precisa ser um inteiro positivo.');
  }
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
    throw new Error('O limite precisa ser um inteiro positivo.');
  }
  if (file === out) throw new Error('O relatório não pode sobrescrever o arquivo de entrada.');
  const contents = await readFile(file, 'utf8');
  const essays = parseFixture(contents).slice(0, limit);
  const outcomes: Awaited<ReturnType<typeof grade>>[] = [];
  let next = 0;
  const worker = async () => {
    for (;;) {
      const index = next++;
      const essay = essays[index];
      if (!essay) return;
      outcomes[index] = await grade(corrector, essay);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, essays.length) }, worker));

  const failures = {
    heuristicFlagged: 0,
    invalidOutput: 0,
    sanitizeError: 0,
    modelFlagged: 0,
    refused: 0,
    other: 0,
  };
  const results = outcomes.flatMap((outcome) => {
    if (outcome.failure !== undefined) {
      failures[outcome.failure]++;
      return [];
    }
    return [outcome];
  });
  const report = {
    model,
    observedModels: [...new Set(outcomes.flatMap((result) => result.model ?? []))].sort(),
    demo: corrector.isDemo,
    fixture: { file, sha256: sha256(contents) },
    attempted: essays.length,
    evaluated: results.length,
    failures,
    metrics: calculateMetrics(results),
    results: outcomes,
  };

  await writeFile(out, JSON.stringify(report, null, 2) + '\n');
  return report;
}
