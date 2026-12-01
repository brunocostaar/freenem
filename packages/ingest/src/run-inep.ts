import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { CACHE_DIR, db, schema } from './db.js';
import { importVestibular, REPORT_HEADER } from './import-vestibular.js';
import { matchItemCodes, statementHash, type InepAnswer } from './inep-duplicates.js';
import type { ExtractedQuestion } from './index.js';
import { isLegacyInepImage } from './inep-image-refs.js';
import { areaOf } from './sources/enem-api.js';
import { inepSource } from './sources/enem-ppl.js';
import { editionKey, INEP_EDITIONS, type InepApplication } from './sources/inep-editions.js';
import { fetchItens, parseItens, type ItemRow } from './tri.js';

interface Options {
  years?: number[];
  application?: InepApplication;
  dryRun?: boolean;
  refreshDrafts?: boolean;
}

export function validateInepQuestions(questions: ExtractedQuestion[], expected: number) {
  const marked = questions.filter((q) => q.annulled || q.correctLetter);
  const keys = new Set(questions.map((q) => q.externalId));
  if (questions.length !== expected || marked.length !== expected || keys.size !== expected) {
    return `${questions.length}/${expected} extraídas, ${marked.length} com gabarito ou anulação, ${keys.size} identificadores únicos`;
  }
  return null;
}

async function databaseIndex(items: Map<number, ItemRow[]>) {
  const { questions, exams, alternatives } = schema;
  const rows = await db
    .select({
      id: questions.id,
      externalId: questions.externalId,
      status: questions.status,
      reviewedBy: questions.reviewedBy,
      imageUrls: questions.imageUrls,
      examId: exams.id,
      year: exams.year,
      color: exams.color,
      number: questions.number,
      statement: questions.statement,
      text: alternatives.text,
      letter: alternatives.letter,
      isCorrect: alternatives.isCorrect,
    })
    .from(questions)
    .leftJoin(exams, eq(questions.examId, exams.id))
    .leftJoin(alternatives, eq(questions.id, alternatives.questionId));
  const questionsById = new Map<
    string,
    { row: (typeof rows)[number]; options: string[]; answer: string }
  >();
  const externalIds = new Set<string>();
  const legacyDraftIds = new Set<string>();
  for (const row of rows) {
    const q = questionsById.get(row.id) ?? { row, options: [], answer: '' };
    questionsById.set(row.id, q);
    if (row.externalId) externalIds.add(row.externalId);
    if (
      row.externalId &&
      row.status === 'draft' &&
      !row.reviewedBy &&
      row.imageUrls.some(isLegacyInepImage)
    )
      legacyDraftIds.add(row.externalId);
    if (row.letter) q.options.push(row.text ?? '');
    if (row.isCorrect && row.letter) q.answer = row.letter;
  }
  const hashes = new Set<string>();
  const byExam = new Map<string, { year: number; color: string; questions: InepAnswer[] }>();
  for (const { row, options, answer } of questionsById.values()) {
    const hash = statementHash(row.statement, options);
    if (hash) hashes.add(hash);
    if (!row.examId || !row.year || !row.number || !row.color || !answer || !items.has(row.year))
      continue;
    const ref =
      /^enem-(?:(regular|ppl|digital|belem|segunda|terceira)-)?\d{4}-\d+(?:-(ingles|espanhol))?$/.exec(
        row.externalId ?? '',
      );
    if (!ref) continue;
    const language = ref[2] === 'ingles' || ref[2] === 'espanhol' ? ref[2] : undefined;
    const exam = byExam.get(row.examId) ?? { year: row.year, color: row.color, questions: [] };
    exam.questions.push({
      id: row.id,
      number: row.number,
      area: areaOf(row.year, row.number),
      language,
      answer,
    });
    byExam.set(row.examId, exam);
  }
  const codes = new Set<string>();
  for (const exam of byExam.values()) {
    for (const code of matchItemCodes(items.get(exam.year)!, exam.questions, exam.color).values()) {
      codes.add(code);
    }
  }
  return { externalIds, legacyDraftIds, hashes, codes };
}

export async function runInep(options: Options): Promise<void> {
  const editions = INEP_EDITIONS.filter(
    (e) =>
      (!options.years || options.years.includes(e.year)) &&
      (!options.application || e.application === options.application),
  );
  if (!editions.length) throw new Error('Nenhuma edição oficial corresponde aos filtros.');
  const items = new Map<number, ItemRow[]>();
  await Promise.all(
    [...new Set(editions.map((e) => e.year))].map(async (year) => {
      try {
        items.set(year, parseItens(await fetchItens(year)));
      } catch (error) {
        console.log(
          `  ${year}: códigos INEP indisponíveis (${error instanceof Error ? error.message : String(error)})`,
        );
      }
    }),
  );
  const existing = await databaseIndex(items);
  const newHashes = new Set<string>();
  const newCodes = new Set<string>();
  const csv = [REPORT_HEADER];
  const totals = [];
  let failed = false;
  for (const edition of editions) {
    const source = inepSource(edition);
    const [exam] = await source.listExams();
    const count = {
      edição: editionKey(edition),
      extraídas: 0,
      gabarito: 0,
      anuladas: 0,
      'sem alternativas completas': 0,
      códigos: 0,
      'já existentes': 0,
      'duplicadas no banco': 0,
      'duplicadas no lote': 0,
      novas: 0,
      'rascunhos para atualizar': 0,
      publicáveis: 0,
      gravadas: 0,
    };
    try {
      const parsed = await source.extract(exam!);
      count.extraídas = parsed.length;
      count.gabarito = parsed.filter((q) => q.correctLetter).length;
      count.anuladas = parsed.filter((q) => q.annulled).length;
      const error = validateInepQuestions(parsed, exam!.expectedQuestions!);
      if (error) throw new Error(`caderno incompleto: ${error}`);

      const answers = parsed.flatMap((q) =>
        q.area && q.correctLetter
          ? [
              {
                id: q.externalId!,
                number: q.number,
                area: q.area,
                language: q.language,
                answer: q.correctLetter,
              },
            ]
          : [],
      );
      const codes = matchItemCodes(items.get(edition.year) ?? [], answers, edition.color);
      count.códigos = codes.size;
      const admitted: ExtractedQuestion[] = [];
      const hashes = new Set<string>();
      const admittedCodes = new Set<string>();
      for (const q of parsed) {
        if (q.annulled) continue;
        const id = `${exam!.externalPrefix}-${q.externalId}`;
        if (options.refreshDrafts) {
          if (existing.legacyDraftIds.has(id)) admitted.push(q);
          continue;
        }
        const hash = statementHash(
          q.statement,
          q.alternatives.map((a) => a.text),
        );
        const code = codes.get(q.externalId!);
        if (existing.externalIds.has(id)) count['já existentes']++;
        else if (
          q.alternatives.length !== exam!.expectedAlternatives ||
          !q.alternatives.some((a) => a.letter === q.correctLetter)
        )
          count['sem alternativas completas']++;
        else if ((hash && existing.hashes.has(hash)) || (code && existing.codes.has(code)))
          count['duplicadas no banco']++;
        else if (
          (hash && (newHashes.has(hash) || hashes.has(hash))) ||
          (code && (newCodes.has(code) || admittedCodes.has(code)))
        )
          count['duplicadas no lote']++;
        else {
          admitted.push(q);
          if (hash) hashes.add(hash);
          if (code) admittedCodes.add(code);
        }
      }
      if (admitted.length) {
        const { stats, csv: detail } = await importVestibular(
          {
            listExams: source.listExams,
            async extract() {
              return admitted;
            },
          },
          { dryRun: options.dryRun, refreshLegacyInepDrafts: options.refreshDrafts },
        );
        csv.push(...detail);
        count.publicáveis = stats[0]!.published;
        count.gravadas = stats[0]!.imported;
      }
      if (options.refreshDrafts) count['rascunhos para atualizar'] = admitted.length;
      else count.novas = admitted.length;
      for (const hash of hashes) newHashes.add(hash);
      for (const code of admittedCodes) newCodes.add(code);
    } catch (error) {
      failed = true;
      console.error(
        `  ERRO ${count.edição}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    totals.push(count);
  }
  await mkdir(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, 'enem-inep-report.csv');
  await writeFile(file, csv.join('\n') + '\n', 'utf8');
  console.table(totals);
  console.log(
    `Total líquido: ${totals.reduce((sum, count) => sum + count.novas, 0)} novas; relatório em ${file}`,
  );
  if (failed) process.exitCode = 1;
}
