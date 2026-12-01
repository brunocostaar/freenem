import { expect, it, vi } from 'vitest';
import { importVestibular } from './import-vestibular.js';
import type { Source } from './index.js';

const { existing, applyUpdate } = vi.hoisted(() => ({
  existing: { reviewedBy: null, status: 'published', imageUrls: ['storage://old.png'] },
  applyUpdate: vi.fn(() => [{ id: 'question' }]),
}));

vi.mock('./db.js', async () => {
  const schema = await import('../../../apps/api/src/db/schema/index.js');
  const limit = () => {
    const rows = [existing];
    return Object.assign(Promise.resolve(rows), { for: () => Promise.resolve(rows) });
  };
  const select = () => ({
    from: (table: unknown) => {
      if (table === schema.subjects) return [{ id: 'subject', name: 'História' }];
      if (table === schema.topics) return [];
      return {
        where: () => ({
          limit: table === schema.questions ? limit : () => [{ id: 'institution' }],
        }),
      };
    },
  });
  const insert = (table: unknown) => ({
    values: () => ({
      onConflictDoUpdate: () => ({
        returning: table === schema.exams ? () => [{ id: 'exam' }] : applyUpdate,
      }),
    }),
  });
  const tx = { select, insert, delete: () => ({ where: () => undefined }) };
  return {
    schema,
    getStorage: () => ({}),
    db: { select, insert, transaction: (run: (value: typeof tx) => unknown) => run(tx) },
  };
});

it('preserva a questão publicada quando a reimportação não encontra a figura', async () => {
  const source: Source = {
    listExams: async () => [{ institution: 'fuvest', year: 2025, label: 'FUVEST 2025' }],
    extract: async () => [
      {
        number: 1,
        subject: 'História',
        statement: 'Observe o gráfico a seguir e identifique o intervalo em que a taxa foi maior.',
        correctLetter: 'A',
        alternatives: [
          { letter: 'A', text: 'De janeiro a março' },
          { letter: 'B', text: 'De março a abril' },
          { letter: 'C', text: 'De abril a maio' },
          { letter: 'D', text: 'De maio a junho' },
          { letter: 'E', text: 'De junho a agosto' },
        ],
        warnings: ['figura sem recorte confiável'],
      },
    ],
  };
  const { stats } = await importVestibular(source);
  expect(applyUpdate).not.toHaveBeenCalled();
  expect(stats[0]?.imported).toBe(0);
});
