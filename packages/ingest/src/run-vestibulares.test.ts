import { expect, it, vi } from 'vitest';
import type { Source } from './index.js';
import { runVestibulares } from './run-vestibulares.js';

const { importVestibular, writeReport } = vi.hoisted(() => ({
  importVestibular: vi.fn(async (source: Source) => ({
    stats: [],
    csv: (await source.listExams()).map((exam) => `${exam.institution},${exam.year}`),
  })),
  writeReport: vi.fn<(rows: string[]) => Promise<string>>(async () => 'relatorio.csv'),
}));

vi.mock('./import-vestibular.js', () => ({ importVestibular, writeReport }));
vi.mock('./db.js', () => ({
  db: { select: () => ({ from: () => ({ leftJoin: async () => [] }) }) },
  schema: { questions: { id: 'id' }, alternatives: { questionId: 'id' } },
}));

it('continua importando e gera o relatório quando uma instituição não tem o ano pedido', async () => {
  await runVestibulares('vestibulares', { archive: true, years: [2024], dryRun: true });
  expect(writeReport).toHaveBeenCalledOnce();
  const [rows] = writeReport.mock.calls[0]!;
  expect(rows).toContain('uerj,2024');
  expect(rows).toContain('ufpr,2024');
  expect(rows.some((row) => row.startsWith('ufmg,') || row.startsWith('unesp,'))).toBe(false);
});
