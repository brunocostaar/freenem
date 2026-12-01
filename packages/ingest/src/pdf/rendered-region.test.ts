import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { auditRegion, betweenLines } from './rendered-region.js';
import type { PdfLine, PdfPage } from './layout.js';
import { buildQuestion } from './question.js';
import * as region from './rendered-region.js';

describe('rendered question region', () => {
  it('requires same-slice anchors and excludes intervening text', () => {
    const before: PdfLine = {
      page: 1,
      left: 30,
      top: 100,
      width: 120,
      height: 12,
      text: 'Figura abaixo',
      size: 12,
      bold: false,
      color: '#000000',
    };
    const after = { ...before, top: 200, text: 'A) Opção' };
    const page: PdfPage = {
      number: 1,
      width: 600,
      height: 800,
      images: [],
      lines: [before, after],
    };
    const slice = {
      page: 1,
      box: { x0: 27, x1: 170, y0: 96, y1: 220 },
      images: [],
      lines: page.lines,
    };
    expect(betweenLines(page, slice, before, after)).toEqual({ x0: 27, x1: 170, y0: 115, y1: 197 });
    expect(
      betweenLines(
        { ...page, lines: [...page.lines, { ...before, top: 150 }] },
        slice,
        before,
        after,
      ),
    ).toBeUndefined();
    expect(betweenLines(page, slice, before, { ...after, page: 2 })).toBeUndefined();
  });

  it('rejects blank, clipped, header and OCR-heavy crops', () => {
    const png = new PNG({ width: 60, height: 60 });
    png.data.fill(255);
    const audit = (text: string) => auditRegion(PNG.sync.write(png), () => text);
    expect(audit('')).toBe(false);
    for (let y = 10; y < 45; y++) for (let x = 10; x < 50; x++) png.data[(y * 60 + x) * 4] = 0;
    expect(audit('x eixo')).toBe(true);
    expect(audit('Caderno vestibular')).toBe(false);
    expect(audit('estas são muitas palavras impressas na página em texto corrido')).toBe(false);
    png.data[0] = 0;
    expect(audit('')).toBe(false);
  });

  it('attaches a single audited figure between two stem paragraphs', () => {
    const line = (text: string, top: number): PdfLine => ({
      text,
      top,
      page: 1,
      left: 30,
      width: 180,
      height: 12,
      size: 12,
      bold: false,
      color: '#000000',
    });
    const lines = [
      line('Considere a ilustração abaixo.', 70),
      line('Qual processo está sendo representado?', 190),
      line('A) Primeira', 210),
      line('B) Segunda', 222),
    ];
    const page: PdfPage = { number: 1, width: 600, height: 800, images: [], lines };
    const image = Buffer.from('png');
    const crop = vi.spyOn(region, 'renderAuditedRegion').mockReturnValue(image);
    try {
      const question = buildQuestion(
        'booklet.pdf',
        {
          context: [],
          lines: lines.map((line) => ({ line })),
          slices: [{ page: 1, box: { x0: 25, x1: 215, y0: 65, y1: 240 }, lines, images: [] }],
        },
        {
          altRe: /^([AB])\)\s*/,
          expectedAlternatives: 2,
          figures: { images: [], pages: new Map([[1, page]]) },
          recoverRenderedFigures: true,
        },
      );
      expect(question.images).toEqual([image]);
      expect(question.warnings).toEqual([]);
      expect(crop).toHaveBeenCalledExactlyOnceWith('booklet.pdf', 1, {
        x0: 25,
        x1: 215,
        y0: 85,
        y1: 187,
      });
    } finally {
      crop.mockRestore();
    }
  });

  it('associates a reviewed crop only with the empty choice bounded by the next marker', () => {
    const line = (text: string, top: number): PdfLine => ({
      text,
      top,
      page: 1,
      left: 30,
      width: 120,
      height: 12,
      size: 12,
      bold: false,
      color: '#000000',
    });
    const lines = [
      line('Qual opção representa o resultado?', 70),
      line('A) Primeira', 100),
      line('B) Candidata', 120),
      line('C) Terceira', 140),
      line('D)', 160),
    ];
    const next = line('08. Próxima questão', 230);
    const page: PdfPage = {
      number: 1,
      width: 600,
      height: 800,
      images: [],
      lines: [...lines, next],
    };
    const image = Buffer.from('png');
    const crop = vi.spyOn(region, 'renderAuditedRegion').mockReturnValue(image);
    try {
      const question = buildQuestion(
        'booklet.pdf',
        {
          context: [],
          lines: lines.map((line) => ({ line })),
          slices: [{ page: 1, box: { x0: 27, x1: 170, y0: 67, y1: 175 }, lines, images: [] }],
          followingMarker: { line: next },
        },
        {
          altRe: /^([A-D])\)\s*/,
          expectedAlternatives: 4,
          figures: { images: [], pages: new Map([[1, page]]) },
          recoverRenderedChoices: true,
        },
      );
      expect(question.alternatives.filter((choice) => choice.image)).toEqual([
        { letter: 'D', text: '', image },
      ]);
      expect(crop).toHaveBeenCalledExactlyOnceWith('booklet.pdf', 1, {
        x0: 27,
        x1: 170,
        y0: 175,
        y1: 227,
      });
    } finally {
      crop.mockRestore();
    }
  });
});
