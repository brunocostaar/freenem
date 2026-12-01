import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { competencyScoreSchema } from '@freenem/shared';
import { z } from 'zod';

export const evalDir = fileURLToPath(new URL('../../eval/essays/', import.meta.url));

export const gradesSchema = z
  .tuple([
    competencyScoreSchema,
    competencyScoreSchema,
    competencyScoreSchema,
    competencyScoreSchema,
    competencyScoreSchema,
    z.number().int(),
  ])
  .refine(([c1, c2, c3, c4, c5, total]) => c1 + c2 + c3 + c4 + c5 === total, {
    message: 'O total precisa ser a soma das cinco competências.',
  });

export const essaySchema = z.object({
  id: z.string().min(1),
  theme: z.string().trim().min(1),
  text: z.string().min(1),
  human: gradesSchema,
});

export type Grades = z.infer<typeof gradesSchema>;
export type EvalEssay = z.infer<typeof essaySchema>;

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function jsonl(rows: readonly unknown[]): string {
  return rows.map((row) => JSON.stringify(row) + '\n').join('');
}

export function parseFixture(contents: string): EvalEssay[] {
  const seen = new Set<string>();
  return contents.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    try {
      const essay = essaySchema.parse(JSON.parse(line));
      if (seen.has(essay.id)) throw new Error(`ID repetido: ${essay.id}`);
      seen.add(essay.id);
      return [essay];
    } catch (cause) {
      throw new Error(`Registro inválido na linha ${index + 1} do JSONL.`, { cause });
    }
  });
}
