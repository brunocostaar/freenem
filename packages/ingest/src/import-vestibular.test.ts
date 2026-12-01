import { expect, it, vi } from 'vitest';
import { importVestibular } from './import-vestibular.js';
import type { Source } from './index.js';

const { existing, applyUpdate, put } = vi.hoisted(() => ({
  existing: { reviewedBy: null, status: 'published', imageUrls: ['storage://old.png'] },
  applyUpdate: vi.fn<(update: { set: unknown }) => { id: string }[]>(() => [{ id: 'question' }]),
  put: vi.fn(),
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
      onConflictDoUpdate: (update: { set: unknown }) => ({
        returning: table === schema.exams ? () => [{ id: 'exam' }] : () => applyUpdate(update),
      }),
    }),
  });
  const tx = { select, insert, delete: () => ({ where: () => undefined }) };
  return {
    schema,
    getStorage: () => ({ put, ref: (key: string) => `storage://${key}` }),
    db: { select, insert, transaction: (run: (value: typeof tx) => unknown) => run(tx) },
  };
});

it('substitui referências legadas mantendo os rascunhos e preservando as publicadas', async () => {
  const old = { ...existing };
  const legacy = 'storage://vestibulares/enem/2022/old.png';
  let images: Buffer[] = [];
  const source: Source = {
    listExams: async () => [
      { institution: 'enem', year: 2022, label: 'ENEM PPL 2022', publishable: true },
    ],
    extract: async () => [
      {
        number: 1,
        subject: 'História',
        statement: 'Observe o gráfico a seguir e identifique o intervalo em que a taxa foi maior.',
        correctLetter: 'A',
        alternatives: ['A', 'B', 'C', 'D', 'E'].map((letter) => ({
          letter: letter as 'A' | 'B' | 'C' | 'D' | 'E',
          text: `Resposta ${letter}`,
        })),
        images,
      },
    ],
  };
  try {
    existing.imageUrls = [legacy];
    await importVestibular(source, { refreshLegacyInepDrafts: true });
    expect(applyUpdate).not.toHaveBeenCalled();
    existing.status = 'draft';
    const withoutFigure = await importVestibular(source, { refreshLegacyInepDrafts: true });
    expect(withoutFigure.stats[0]?.imported).toBe(0);
    expect(applyUpdate).not.toHaveBeenCalled();

    images = [Buffer.from('embedded')];
    const { stats } = await importVestibular(source, { refreshLegacyInepDrafts: true });
    expect(stats[0]).toMatchObject({ imported: 1, published: 0 });
    const key = put.mock.lastCall?.[0];
    expect(key).toMatch(/^vestibulares\/enem\/2022\/embedded-v1\//);
    expect(applyUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        set: expect.objectContaining({ status: 'draft', imageUrls: [`storage://${key}`] }),
      }),
    );
  } finally {
    Object.assign(existing, old);
  }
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
