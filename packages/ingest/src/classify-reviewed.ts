import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { decideReview, type ReviewInput } from './auto-review.js';
import { db, schema } from './db.js';
import { localImageMissing } from './quality-report.js';

const classificationWarnings = new Set([
  'no_subject',
  'matéria não identificada',
  'classificação incerta',
]);
const integrityWarnings = {
  completeAndCoherent: 'revisão do texto: enunciado ou alternativas incompletos',
  noMojibake: 'revisão do texto: caracteres corrompidos',
  noMergedQuestions: 'revisão do texto: conteúdo de questões misturado',
  noMissingReferences: 'revisão do texto: referência ausente ou não preservada',
  noExternalMaterial: 'revisão do texto: material externo necessário',
} as const;

const entrySchema = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  subject: z.string().min(1).nullable(),
  topics: z
    .array(z.string().min(1))
    .max(2)
    .refine((topics) => new Set(topics).size === topics.length),
  confidence: z.number().min(0).max(1),
  integrity: z.strictObject({
    completeAndCoherent: z.boolean(),
    noMojibake: z.boolean(),
    noMergedQuestions: z.boolean(),
    noMissingReferences: z.boolean(),
    noExternalMaterial: z.boolean(),
  }),
});
export const reviewedClassificationSchema = z.strictObject({
  version: z.literal(1),
  entries: z.record(z.string().min(1), entrySchema),
});

type Entry = z.infer<typeof entrySchema>;
type Taxonomy = ReadonlyMap<string, { id: string; topics: ReadonlyMap<string, string> }>;
type Row = ReviewInput & {
  alternatives: (ReviewInput['alternatives'][number] & { letter: string })[];
};
type Decision =
  | { kind: 'skip' }
  | { kind: 'block'; warnings: string[] }
  | { kind: 'classify'; subjectId: string; topicIds: string[] };

export function reviewedContentHash(
  stem: string,
  choices: readonly { letter: string; text: string }[],
): string {
  const normalize = (text: string) => text.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  const content = [
    normalize(stem),
    [...choices]
      .sort((a, b) => a.letter.localeCompare(b.letter))
      .map(({ letter, text }) => [letter, normalize(text)]),
  ];
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

export function reviewedDecision(
  row: Row,
  entry: Entry,
  taxonomy: Taxonomy,
  imageMissing?: (url: string) => boolean,
): Decision {
  const before = decideReview(row, { imageMissing });
  if (
    !before.reasons.length ||
    before.reasons.some((reason) => !classificationWarnings.has(reason))
  )
    return { kind: 'skip' };
  if (reviewedContentHash(row.statement, row.alternatives) !== entry.sha256)
    return { kind: 'skip' };

  const keys = Object.keys(integrityWarnings) as (keyof typeof integrityWarnings)[];
  const failures = keys.filter((key) => !entry.integrity[key]).map((key) => integrityWarnings[key]);
  if (failures.length)
    return { kind: 'block', warnings: [...(row.importWarnings ?? []), ...failures] };

  if (entry.confidence < 0.9 || !entry.subject) {
    return (row.importWarnings ?? []).includes('classificação incerta')
      ? { kind: 'skip' }
      : { kind: 'block', warnings: [...(row.importWarnings ?? []), 'classificação incerta'] };
  }
  const subject = taxonomy.get(entry.subject);
  if (!subject || !entry.topics.length) return { kind: 'skip' };
  const topicIds = entry.topics.map((topic) => subject.topics.get(topic));
  if (topicIds.some((id) => id === undefined)) return { kind: 'skip' };
  return {
    kind: 'classify',
    subjectId: subject.id,
    topicIds: topicIds.filter((id) => id !== undefined),
  };
}

export async function applyReviewedClassifications(file: string, dryRun: boolean): Promise<void> {
  const { entries } = reviewedClassificationSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  const ids = Object.keys(entries);
  const q = schema.questions;
  const imageMissing = localImageMissing();
  const counts = { classify: 0, block: 0, skip: 0 };
  if (ids.length)
    await db.transaction(
      async (tx) => {
        const subjects = await tx.select().from(schema.subjects);
        const topics = await tx.select().from(schema.topics);
        const taxonomy = new Map(
          subjects.map((s) => [
            s.slug,
            {
              id: s.id,
              topics: new Map(
                topics.filter((t) => t.subjectId === s.id).map((t) => [t.slug, t.id]),
              ),
            },
          ]),
        );
        const rows = await tx
          .select({
            id: q.id,
            externalId: q.externalId,
            statement: q.statement,
            imageUrls: q.imageUrls,
            subjectId: q.subjectId,
            importWarnings: q.importWarnings,
            institution: schema.institutions.slug,
            year: schema.exams.year,
          })
          .from(q)
          .innerJoin(schema.exams, eq(schema.exams.id, q.examId))
          .innerJoin(schema.institutions, eq(schema.institutions.id, schema.exams.institutionId))
          .where(and(inArray(q.externalId, ids), eq(q.status, 'draft'), isNull(q.reviewedBy)))
          .orderBy(asc(q.externalId))
          .for(dryRun ? 'share' : 'update', { of: q });
        counts.skip += ids.length - rows.length;
        const rowIds = rows.map((r) => r.id);
        if (!rowIds.length) return;
        const a = schema.alternatives;
        const choices = await tx
          .select()
          .from(a)
          .where(inArray(a.questionId, rowIds))
          .orderBy(asc(a.letter))
          .for('share');
        const byQuestion = new Map<string, typeof choices>();
        for (const choice of choices) {
          const list = byQuestion.get(choice.questionId) ?? [];
          list.push(choice);
          byQuestion.set(choice.questionId, list);
        }
        for (const row of rows) {
          const entry = entries[row.externalId ?? ''];
          if (!entry) continue;
          const decision = reviewedDecision(
            { ...row, alternatives: byQuestion.get(row.id) ?? [] },
            entry,
            taxonomy,
            imageMissing,
          );
          counts[decision.kind]++;
          if (dryRun || decision.kind === 'skip') continue;
          if (decision.kind === 'block') {
            await tx
              .update(q)
              .set({ importWarnings: decision.warnings, updatedAt: new Date() })
              .where(eq(q.id, row.id));
            continue;
          }
          await tx
            .update(q)
            .set({
              subjectId: decision.subjectId,
              importWarnings: (row.importWarnings ?? []).filter(
                (w) => !classificationWarnings.has(w),
              ),
              updatedAt: new Date(),
            })
            .where(eq(q.id, row.id));
          const qt = schema.questionTopics;
          await tx.delete(qt).where(eq(qt.questionId, row.id));
          await tx
            .insert(qt)
            .values(decision.topicIds.map((topicId) => ({ questionId: row.id, topicId })));
        }
      },
      { isolationLevel: 'serializable' },
    );
  console.log(
    `Classificação revisada${dryRun ? ' (dry-run)' : ''}: ${counts.classify} classificadas, ${counts.block} bloqueadas, ${counts.skip} ignoradas; nenhuma publicada.`,
  );
}
