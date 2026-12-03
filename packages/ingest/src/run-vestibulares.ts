import { eq } from 'drizzle-orm';
import { db, schema } from './db.js';
import { importVestibular, writeReport, type VestibularStats } from './import-vestibular.js';
import type { Source } from './index.js';
import { fuvestSource, FUVEST_YEARS } from './sources/fuvest.js';
import { ueceSource, UECE_YEARS } from './sources/uece.js';
import { uelSource, UEL_YEARS } from './sources/uel.js';
import { uerjSource, UERJ_YEARS } from './sources/uerj.js';
import { ufgSource, UFG_YEARS } from './sources/ufg.js';
import { ufjfSource, UFJF_YEARS } from './sources/ufjf.js';
import { ufmgSource, UFMG_YEARS } from './sources/ufmg.js';
import { ufprSource, UFPR_YEARS } from './sources/ufpr.js';
import { ufrgsSource, UFRGS_YEARS } from './sources/ufrgs.js';
import { ufsmSource, UFSM_YEARS } from './sources/ufsm.js';
import { ufuSource, UFU_YEARS } from './sources/ufu.js';
import { unicampSource, UNICAMP_YEARS } from './sources/unicamp.js';
import { unespSource, UNESP_YEARS } from './sources/unesp.js';
import { upeSource, UPE_YEARS } from './sources/upe.js';
import { vestibularHash } from './vestibular-duplicates.js';

export interface RunOptions {
  /** anos a importar (padrão: todos os anos conhecidos da instituição) */
  years?: number[];
  pdf?: string;
  pdf2?: string;
  gabarito?: string;
  version?: string;
  languages?: ('ingles' | 'espanhol')[];
  dryRun?: boolean;
  archive?: boolean;
}

type Kind =
  | 'fuvest'
  | 'uece'
  | 'uel'
  | 'uerj'
  | 'ufg'
  | 'ufjf'
  | 'ufmg'
  | 'ufpr'
  | 'ufrgs'
  | 'ufsm'
  | 'ufu'
  | 'unicamp'
  | 'unesp'
  | 'upe'
  | 'vestibulares';

const ARCHIVE_YEARS = {
  fuvest: FUVEST_YEARS.filter((year) => year < 2023 || year > 2025),
  uece: UECE_YEARS,
  uel: UEL_YEARS,
  uerj: UERJ_YEARS,
  ufg: UFG_YEARS,
  ufjf: UFJF_YEARS,
  ufmg: UFMG_YEARS,
  ufpr: UFPR_YEARS,
  ufrgs: [2016, 2017, 2018, 2019, 2022, 2023, 2027],
  ufsm: UFSM_YEARS,
  ufu: UFU_YEARS,
  unicamp: [2017, 2020, 2021, 2022, 2026, 2027],
  unesp: UNESP_YEARS,
  upe: UPE_YEARS,
};

const KNOWN_YEARS = {
  ...ARCHIVE_YEARS,
  fuvest: FUVEST_YEARS,
  ufrgs: UFRGS_YEARS,
  unicamp: UNICAMP_YEARS,
};

async function existingQuestions() {
  const { questions, alternatives } = schema;
  const rows = await db
    .select({
      id: questions.id,
      externalId: questions.externalId,
      statement: questions.statement,
      text: alternatives.text,
    })
    .from(questions)
    .leftJoin(alternatives, eq(alternatives.questionId, questions.id));
  const ids = new Set<string>();
  const grouped = new Map<string, { statement: string; options: string[] }>();
  for (const row of rows) {
    if (row.externalId) ids.add(row.externalId);
    const question = grouped.get(row.id) ?? { statement: row.statement, options: [] };
    if (row.text !== null) question.options.push(row.text);
    grouped.set(row.id, question);
  }
  const hashes = new Set<string>();
  for (const { statement, options } of grouped.values()) {
    if (options.length !== 4 && options.length !== 5) continue;
    const hash = vestibularHash(statement, options, options.length);
    if (hash) hashes.add(hash);
  }
  return { ids, hashes };
}

function sourcesFor(kind: Exclude<Kind, 'vestibulares'>, o: RunOptions): Source[] {
  const custom = o.pdf !== undefined;
  const years = o.years ?? (custom ? [new Date().getFullYear()] : undefined);
  switch (kind) {
    case 'uel':
      return (years ?? UEL_YEARS).map(uelSource);
    case 'ufsm':
      return (years ?? UFSM_YEARS).map(ufsmSource);
    case 'ufu':
      return (years ?? UFU_YEARS).map(ufuSource);
    case 'upe':
      return (years ?? UPE_YEARS).map(upeSource);
    case 'uece':
      return (years ?? UECE_YEARS).map(ueceSource);
    case 'uerj':
      return (years ?? UERJ_YEARS).map(uerjSource);
    case 'ufg':
      return (years ?? UFG_YEARS).map(ufgSource);
    case 'ufjf':
      return (years ?? UFJF_YEARS).map(ufjfSource);
    case 'ufmg':
      return (years ?? UFMG_YEARS).map(ufmgSource);
    case 'unesp':
      return (years ?? UNESP_YEARS).map(unespSource);
    case 'ufpr':
      return (years ?? UFPR_YEARS).map(ufprSource);
    case 'fuvest':
      return (years ?? FUVEST_YEARS).map((year) =>
        fuvestSource({ year, pdf: o.pdf, gabarito: o.gabarito, version: o.version }),
      );
    case 'ufrgs':
      return (years ?? UFRGS_YEARS).map((year) =>
        ufrgsSource({
          year,
          pdf: o.pdf,
          pdf2: o.pdf2,
          gabarito: o.gabarito,
          languages: o.languages,
        }),
      );
    case 'unicamp':
      return (years ?? UNICAMP_YEARS).map((year) =>
        unicampSource({ year, pdf: o.pdf, gabarito: o.gabarito }),
      );
  }
}

/** Executa um ou todos os importadores de vestibular e imprime o resumo + caminho do relatório. */
export async function runVestibulares(kind: Kind, o: RunOptions): Promise<void> {
  const custom = o.pdf || o.pdf2 || o.gabarito || o.version;
  if (
    o.archive &&
    custom &&
    (kind === 'vestibulares' || o.years?.length !== 1 || !Number.isInteger(o.years[0]))
  ) {
    throw new Error(
      '--archive com arquivos personalizados exige exatamente um ano e um importador específico',
    );
  }
  if (kind !== 'vestibulares' && o.years) {
    const canUseCustomPdf = o.pdf && (kind === 'fuvest' || kind === 'ufrgs' || kind === 'unicamp');
    const unsupported = o.years.find(
      (year) => !canUseCustomPdf && !KNOWN_YEARS[kind].some((known) => known === year),
    );
    if (unsupported !== undefined) {
      throw new Error(`${kind.toUpperCase()} ${unsupported}: edição não cadastrada`);
    }
  }
  const kinds: Exclude<Kind, 'vestibulares'>[] =
    kind === 'vestibulares'
      ? [
          'fuvest',
          'uece',
          'uel',
          'uerj',
          'ufg',
          'ufjf',
          'ufmg',
          'ufpr',
          'ufrgs',
          'ufsm',
          'ufu',
          'unicamp',
          'unesp',
          'upe',
        ]
      : [kind];
  const csv: string[] = [];
  const all: VestibularStats[] = [];
  const dedup = o.archive ? await existingQuestions() : undefined;
  for (const k of kinds) {
    const archiveYears =
      kind === 'vestibulares' && o.years
        ? o.years.filter((year) => KNOWN_YEARS[k].some((known) => known === year))
        : (o.years ?? ARCHIVE_YEARS[k]);
    // com --pdf/--gabarito personalizados só faz sentido um ano por vez
    const opts = o.archive
      ? { ...(kind === 'vestibulares' ? {} : o), years: archiveYears }
      : kind === 'vestibulares'
        ? { dryRun: o.dryRun }
        : o;
    for (const source of sourcesFor(k, opts)) {
      try {
        const r = await importVestibular(source, { dryRun: o.dryRun, dedup });
        all.push(...r.stats);
        csv.push(...r.csv);
      } catch (e) {
        console.error(`  ERRO (${k}): ${e instanceof Error ? e.message : String(e)}`);
        process.exitCode = 1;
      }
    }
  }
  const file = await writeReport(csv);
  console.log('\nResumo (tudo como rascunho; nada é publicado automaticamente):');
  console.table(
    all.map((s) => ({
      prova: s.exam,
      extraidas: s.extracted,
      esperadas: s.expected ?? '?',
      gravadas: s.imported,
      anuladas: s.annulled,
      gabarito: s.withGabarito,
      figuras: s.withImages,
      materia: s.withSubject,
      avisos: s.flagged,
      ...(dedup ? { duplicadas: s.duplicates, novas: s.netNew, sem_avisos: s.clean } : {}),
    })),
  );
  console.log(`Relatório de avisos por questão: ${file}`);
}
