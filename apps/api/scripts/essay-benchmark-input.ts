import { competencyScoreSchema } from '@freenem/shared';
import { z } from 'zod';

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

export type EvalEssay = z.infer<typeof essaySchema>;

export function parseFixture(contents: string): EvalEssay[] {
  const seen = new Set<string>();
  const essays = contents.split(/\r?\n/).flatMap((line, index) => {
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
  if (essays.length === 0) throw new Error('Nenhuma redação no JSONL.');
  return essays;
}
