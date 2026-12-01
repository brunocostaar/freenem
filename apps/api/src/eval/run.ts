import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { evalDir } from './fixture.js';
import { runEvaluation } from './runner.js';

const defaultFile = join(evalDir, '.cache/sample.jsonl');
const callerDir = process.env.INIT_CWD ?? process.cwd();
const format = (value: number | null) => (value === null ? '—' : value.toFixed(3));
const percent = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`);

async function main() {
  const { values } = parseArgs({
    options: {
      file: { type: 'string' },
      out: { type: 'string' },
      limit: { type: 'string' },
      concurrency: { type: 'string', default: '3' },
    },
  });
  const file = values.file === undefined ? defaultFile : resolve(callerDir, values.file);
  const out = resolve(callerDir, values.out ?? 'essay-eval-report.json');

  // O corretor carrega o ambiente da API, mas o CLI não usa o banco nem a autenticação.
  process.env.DATABASE_URL ??= 'postgres://unused/essay-eval';
  process.env.BETTER_AUTH_SECRET ??= 'unused-only-for-local-essay-eval-cli';
  const { getCorrector } = await import('../modules/essays/active.js');
  const { env } = await import('../env.js');
  const corrector = getCorrector();
  const model = corrector.isDemo
    ? 'mock'
    : env.DEEPSEEK_API_KEY
      ? env.DEEPSEEK_MODEL
      : env.ANTHROPIC_MODEL;

  if (corrector.isDemo) {
    console.warn(
      'ATENÇÃO: MockCorrector ativo. Métricas APENAS de demonstração; não avaliam a IA.',
    );
  }
  const report = await runEvaluation(corrector, {
    file,
    out,
    model,
    concurrency: Number(values.concurrency),
    limit: values.limit === undefined ? undefined : Number(values.limit),
  });
  console.log(
    `Modelo configurado: ${report.model} | retornado: ${report.observedModels.join(', ') || '—'}`,
  );
  console.log(`Redações avaliadas: ${report.evaluated}/${report.attempted}`);
  console.table(
    Object.entries(report.metrics.competencies).map(([key, m]) => ({
      competência: key.toUpperCase(),
      QWK: format(m.quadraticWeightedKappa),
      exata: percent(m.exactAgreement),
      adjacente: percent(m.adjacentAgreement),
      viés: format(m.meanBias),
      MAE: format(m.mae),
    })),
  );
  const total = report.metrics.total;
  console.log(
    `Total: MAE ${format(total.mae)} | viés ${format(total.meanBias)} | r ${format(total.pearsonR)} | ±100 ${percent(total.within100)}`,
  );
  console.log('Falhas:', JSON.stringify(report.failures));
  console.log(`Relatório: ${out}`);
  if (report.evaluated === 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ENOENT' &&
    'path' in error &&
    error.path === defaultFile
  ) {
    console.error('Amostra local ausente. Execute pnpm eval:essays:fetch primeiro.');
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exitCode = 1;
});
