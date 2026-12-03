import { ENEM_YEARS } from './sources/enem-api.js';
import { APPLICATION_NAMES, type InepApplication } from './sources/inep-editions.js';

const USAGE = `Uso: pnpm --filter @freenem/ingest run <comando> [opções]

Comandos (via scripts do pacote):
  import:enem   [--years 2022,2023] [--no-images]   Importa questões do ENEM (dataset enem-api)
  import:tri    [--years 2022,2023]                 Importa parâmetros TRI (a,b,c) dos microdados do INEP
  import:enem-ppl [--years 2022,2023] [--dry-run]   ENEM PPL (2ª aplicação): provas oficiais do INEP (PDF + gabarito)
  import:enem-inep [--years 2024,2025] [--application regular|ppl|digital|belem|segunda|terceira] [--dry-run]
                                                    Edições oficiais do INEP (PDF + gabarito)
      --refresh-drafts                              Reimporta somente rascunhos com recortes antigos do INEP
  import:fuvest [--year 2024] [--pdf prova.pdf --gabarito gab.pdf] [--version V1]
                                                    Rascunhos da FUVEST 1ª fase (PDF oficial + gabarito)
  import:ufrgs  [--year 2025] [--pdf dia1.pdf --pdf2 dia2-ingles.pdf --gabarito pagina.html]
                                                    Rascunhos do Vestibular UFRGS (dias 1 e 2)
  import:unicamp [--year 2025] [--pdf prova.pdf --gabarito gab.pdf]
                                                    Rascunhos da UNICAMP 1ª fase (72 questões, a–d)
  import:uerj [--years 2024,2025]                    Rascunhos dos Exames de Qualificação da UERJ
  import:uece [--years 2024,2025,2026]               Rascunhos da UECE 1ª fase
  import:ufmg [--year 2025]                         Rascunhos do Seriado UFMG (etapa objetiva)
  import:ufjf [--year 2026]                         Rascunhos do PISM (questões objetivas)
  import:ufg [--years 2026,2027]                    Rascunhos do vestibular da UFG
  import:ufpr [--years 2024,2025]                    Rascunhos da UFPR 1ª fase
  import:unesp [--year 2022]                        Rascunhos da UNESP 1ª fase
  import:upe [--years 2023,2024,2025,2026,2027]     Rascunhos do SSA da UPE
  import:uel [--years 2026,2027]                   Rascunhos da UEL (inglês e espanhol)
  import:ufsm [--year 2025]                       Rascunhos da UFSM (provas 1, 2 e 3)
  import:ufu [--year 2026]                        Rascunhos da UFU 2026-2 (tipo 1)
  import:vestibulares [--archive] [--dry-run]       --archive: somente edições novas, com deduplicação
                                                    Opções comuns: --dry-run (não grava no banco)
  classify:llm  --measure <relatório.json>         Mede concordância em 100 questões publicadas
  classify:llm  --apply <relatório.json> [--limit 200]
                                                    Recupera classificação de rascunhos íntegros
  classify:reviewed --apply <arquivo.json> [--dry-run]
                                                    Aplica classificações revisadas a rascunhos
  quality:report [--dry-run]                        Checa qualidade das questões; rebaixa suspeitas publicadas para draft
  review:auto   [--dry-run] [--institution <slug>]
                                                    Publica rascunhos íntegros (regras determinísticas, sem LLM)
  classify:report                                   Contagens por ano, status e matéria no banco
`;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

function parseYears(): number[] {
  const raw = arg('years');
  if (!raw) return ENEM_YEARS;
  const years = raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n));
  if (years.length === 0) throw new Error(`--years inválido: ${raw}`);
  return years;
}

const [command] = process.argv.slice(2);
const { sql } = await import('./db.js');

try {
  switch (command) {
    case 'enem': {
      const { importEnem } = await import('./import-enem.js');
      const stats = await importEnem({ years: parseYears(), skipImages: flag('no-images') });
      console.log('\nResumo:', JSON.stringify(stats, null, 2));
      break;
    }
    case 'tri': {
      const { importTri } = await import('./tri.js');
      await importTri({ years: parseYears() });
      break;
    }
    case 'fuvest':
    case 'uece':
    case 'uerj':
    case 'ufjf':
    case 'ufg':
    case 'ufmg':
    case 'ufpr':
    case 'ufrgs':
    case 'unicamp':
    case 'unesp':
    case 'upe':
    case 'uel':
    case 'ufsm':
    case 'ufu':
    case 'vestibulares': {
      const { runVestibulares } = await import('./run-vestibulares.js');
      await runVestibulares(command, {
        years: arg('year') ? [Number(arg('year'))] : arg('years') ? parseYears() : undefined,
        pdf: arg('pdf'),
        pdf2: arg('pdf2'),
        gabarito: arg('gabarito'),
        version: arg('version'),
        languages: arg('langs')?.split(',') as ('ingles' | 'espanhol')[] | undefined,
        archive: flag('archive'),
        dryRun: flag('dry-run'),
      });
      break;
    }
    case 'enem-ppl':
    case 'enem-inep': {
      const application = command === 'enem-ppl' ? 'ppl' : arg('application');
      if (
        command === 'enem-inep' &&
        flag('application') &&
        (!application || application.startsWith('--'))
      ) {
        throw new Error('--application exige um valor');
      }
      if (application && !Object.hasOwn(APPLICATION_NAMES, application)) {
        throw new Error(`--application inválida: ${application}`);
      }
      const { runInep } = await import('./run-inep.js');
      await runInep({
        years: arg('years') ? parseYears() : undefined,
        application: application as InepApplication | undefined,
        dryRun: flag('dry-run'),
        refreshDrafts: flag('refresh-drafts'),
      });
      break;
    }
    case 'classify-llm': {
      const { classifyWithLlm } = await import('./classify-llm.js');
      await classifyWithLlm({
        limit: Number(arg('limit') ?? 200),
        measure: arg('measure'),
        agreement: arg('apply'),
      });
      break;
    }
    case 'classify-reviewed': {
      const file = arg('apply');
      if (!file || file.startsWith('--')) throw new Error('Use --apply <arquivo.json>.');
      const { applyReviewedClassifications } = await import('./classify-reviewed.js');
      await applyReviewedClassifications(file, flag('dry-run'));
      break;
    }
    case 'report': {
      const { report } = await import('./report.js');
      await report();
      break;
    }
    case 'quality': {
      const { qualityReport } = await import('./quality-report.js');
      await qualityReport({ dryRun: flag('dry-run') });
      break;
    }
    case 'auto-review': {
      const { autoReview } = await import('./auto-review.js');
      await autoReview({ dryRun: flag('dry-run'), institution: arg('institution') });
      break;
    }
    default:
      console.log(USAGE);
      process.exitCode = command ? 1 : 0;
  }
} finally {
  await sql.end();
}
