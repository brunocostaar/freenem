import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { pageXml, pdfXml } from './pdf/fixtures.js';
import { parsePdfXml, readPdf } from './pdf/layout.js';
import { CACHE_DIR } from './paths.js';
import { inepSource } from './sources/enem-ppl.js';
import { INEP_EDITIONS } from './sources/inep-editions.js';

vi.mock('./paths.js', () => ({ CACHE_DIR: mkdtempSync(path.join(tmpdir(), 'inep-source-')) }));
vi.mock('./remote-zip.js', () => ({ downloadInep: async () => Buffer.from('fixture') }));
vi.mock('./sources/pdf.js', () => ({ pdfToText: () => '1 A' }));
vi.mock('./pdf/layout.js', { spy: true });

afterAll(() => rmSync(CACHE_DIR, { recursive: true, force: true }));

it('atribui a questão de espanhol ao PDF do caderno espanhol', async () => {
  const edition = INEP_EDITIONS.find((e) => e.application === 'digital' && e.day === 1)!;
  const pages = () =>
    parsePdfXml(
      pdfXml([
        pageXml(1, [
          { top: 60, left: 40, text: 'QUESTÃO 1', bold: true },
          ...Array.from({ length: 47 }, (_, i) => ({
            top: 80 + i * 14,
            left: 40,
            text: 'Enunciado de exemplo com palavras legíveis para comprovar a atribuição da questão ao caderno correto de língua estrangeira.',
          })),
        ]),
      ]),
    );
  vi.mocked(readPdf).mockImplementation(pages);
  const source = inepSource(edition);
  const [exam] = await source.listExams();
  expect(await source.extract(exam!)).toMatchObject(
    edition.booklets.map((booklet) => ({
      language: booklet.language,
      sourceUrl: booklet.prova,
    })),
  );
});
