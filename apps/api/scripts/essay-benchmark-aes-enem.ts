import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { essaySchema, gradesSchema, type EvalEssay } from './essay-benchmark-input.js';

const DATASET = 'kamel-usp/aes_enem_dataset';
const CONFIGS = ['sourceAWithGraders', 'gradesThousand'] as const;
const PAGE_SIZE = 100;
const evalDir = fileURLToPath(new URL('../eval/essays/', import.meta.url));
const cacheDir = join(evalDir, '.cache');
const manifestFile = join(evalDir, 'sample-index.jsonl');
const bands = [
  { min: 0, max: 199, quota: 10 },
  { min: 200, max: 399, quota: 5 },
  { min: 400, max: 599, quota: 16 },
  { min: 600, max: 799, quota: 14 },
  { min: 800, max: 999, quota: 4 },
  { min: 1000, max: 1000, quota: 11 },
];

const pageSchema = z.object({
  num_rows_total: z.number().int().positive(),
  rows: z.array(
    z.object({
      row_idx: z.number().int(),
      row: z.object({
        id: z.string().min(1),
        id_prompt: z.string().trim().min(1),
        essay_text: z.string().min(1),
        grades: z.unknown(),
        reference: z.string().optional(),
      }),
    }),
  ),
});

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const jsonl = (rows: readonly unknown[]) => rows.map((row) => JSON.stringify(row) + '\n').join('');

async function fetchSplit(config: (typeof CONFIGS)[number]) {
  const essays: EvalEssay[] = [];
  let total = 0;
  let invalidGrades = 0;
  let alternateGrades = 0;
  for (let offset = 0; offset === 0 || offset < total; offset += PAGE_SIZE) {
    const url = new URL('https://datasets-server.huggingface.co/rows');
    url.search = new URLSearchParams({
      dataset: DATASET,
      config,
      split: 'test',
      offset: String(offset),
      length: String(PAGE_SIZE),
    }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok)
      throw new Error(`Falha ao baixar ${config} em ${offset}: HTTP ${response.status}`);
    const page = pageSchema.parse(await response.json());
    if (offset === 0) total = page.num_rows_total;
    if (
      page.num_rows_total !== total ||
      page.rows.length !== Math.min(PAGE_SIZE, total - offset) ||
      page.rows.some(({ row_idx }, index) => row_idx !== offset + index)
    ) {
      throw new Error(`Paginação inconsistente em ${config}.`);
    }
    for (const { row } of page.rows) {
      const grades = gradesSchema.safeParse(row.grades);
      if (!grades.success) {
        invalidGrades++;
        continue;
      }
      if (config === 'sourceAWithGraders' && row.reference !== 'crawled_from_web') {
        alternateGrades++;
        continue;
      }
      essays.push(
        essaySchema.parse({
          id: `${config}:${row.id_prompt}:${row.id}`,
          theme:
            config === 'sourceAWithGraders' ? row.id_prompt.replaceAll('-', ' ') : row.id_prompt,
          text: row.essay_text,
          human: grades.data,
        }),
      );
    }
  }
  console.log(
    `${config}: ${total} linhas; ${invalidGrades} notas inválidas; ${alternateGrades} avaliações alternativas descartadas.`,
  );
  return essays;
}

function selectSample(essays: EvalEssay[]): EvalEssay[] {
  const strata = bands.map(({ min, max, quota }) => {
    const matches = essays.filter(({ human }) => human[5] >= min && human[5] <= max);
    if (matches.length < quota)
      throw new Error(`A faixa até ${max} tem menos de ${quota} redações.`);
    return matches.slice(0, quota);
  });
  const sample: EvalEssay[] = [];
  for (let i = 0; i < Math.max(...bands.map(({ quota }) => quota)); i++) {
    for (const band of strata) {
      const essay = band[i];
      if (essay) sample.push(essay);
    }
  }
  return sample;
}

async function main() {
  const { values } = parseArgs({ options: { 'refresh-sample': { type: 'boolean' } } });
  const ranked = (await Promise.all(CONFIGS.map(fetchSplit)))
    .flat()
    .map((essay) => ({ essay, rank: sha256(`freenem-enem-v1:${essay.id}`) }))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
  const seenIds = new Set<string>();
  const seenTexts = new Set<string>();
  const corpus = ranked.flatMap(({ essay }) => {
    if (seenIds.has(essay.id)) throw new Error(`ID duplicado: ${essay.id}`);
    seenIds.add(essay.id);
    const key = essay.text.normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (seenTexts.has(key)) return [];
    seenTexts.add(key);
    return [essay];
  });
  const sample = selectSample(corpus);
  const manifest = jsonl(
    sample.map((essay) => ({
      id: essay.id,
      human: essay.human,
      sha256: sha256(JSON.stringify(essay)),
    })),
  );
  if (values['refresh-sample']) {
    await writeFile(manifestFile, manifest);
  } else if ((await readFile(manifestFile, 'utf8')).replaceAll('\r\n', '\n') !== manifest) {
    throw new Error(
      'A amostra divergiu do índice versionado; revise a fonte antes de atualizar com --refresh-sample.',
    );
  }
  await mkdir(cacheDir, { recursive: true });
  await Promise.all([
    writeFile(join(cacheDir, 'full.jsonl'), jsonl(corpus)),
    writeFile(join(cacheDir, 'sample.jsonl'), jsonl(sample)),
  ]);
  console.log(
    `Corpus: ${corpus.length} redações únicas (${ranked.length - corpus.length} textos duplicados); amostra: ${sample.length}.`,
  );
  console.table(
    bands.map(({ min, max, quota }) => ({
      faixa: min === max ? String(max) : `${min}–${max}`,
      amostra: quota,
    })),
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
