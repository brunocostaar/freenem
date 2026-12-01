import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { figureBox, hasVisibleContent, renderInepFigures } from './inep-figures.js';
import { pageXml, pdfXml } from './fixtures.js';
import * as layout from './layout.js';
import { parsePdfXml } from './layout.js';

describe('recortes de figuras do INEP', () => {
  it('reúne blocos adjacentes e dá margem sem alcançar o texto exterior', () => {
    const [page] = parsePdfXml(
      pdfXml([
        pageXml(
          1,
          [{ top: 208, left: 80, text: 'Texto do enunciado fora da figura.' }],
          [
            [80, 80, 170, 64],
            [143, 80, 170, 64],
          ],
        ),
      ]),
    );
    const png = new PNG({ width: 40, height: 40 });
    png.data.fill(255);
    png.data.fill(0, 0, png.data.length / 2);
    const crop = vi.spyOn(layout, 'cropPng').mockReturnValue(PNG.sync.write(png));
    try {
      const result = renderInepFigures(
        'unused.pdf',
        page!.images,
        new Map([[1, page!]]),
        true,
        true,
      );
      expect(result.images).toHaveLength(1);
      expect(result.warnings).toEqual([]);
      expect(crop).toHaveBeenCalledOnce();
      expect(crop).toHaveBeenCalledWith('unused.pdf', 1, { x0: 75, x1: 255, y0: 75, y1: 208 });
    } finally {
      crop.mockRestore();
    }
  });
  it('usa os limites completos da figura, sem unir imagens ou limitar à coluna', () => {
    const [page] = parsePdfXml(
      pdfXml([
        pageXml(
          1,
          [
            { top: 40, left: 60, text: 'QUESTÃO 63' },
            { top: 260, left: 60, text: 'Enunciado fora da figura.' },
          ],
          [
            [80, 60, 260, 110],
            [195, 90, 100, 60],
          ],
        ),
      ]),
    );
    expect(figureBox(page!, page!.images[0]!)).toEqual({ x0: 60, x1: 320, y0: 80, y1: 190 });
    expect(figureBox(page!, page!.images[1]!)).toEqual({ x0: 90, x1: 190, y0: 195, y1: 255 });
  });

  it('rejeita tiras, imagens cortadas pela página e regiões que contêm texto da questão', () => {
    const [page] = parsePdfXml(
      pdfXml([
        pageXml(
          1,
          [
            { top: 100, left: 60, text: 'QUESTÃO 63' },
            { top: 175, left: 80, text: 'Qual alternativa corresponde ao texto?' },
          ],
          [
            [80, 60, 12, 600],
            [200, 490, 130, 100],
            [80, 50, 100, 55],
            [160, 60, 240, 85],
          ],
        ),
      ]),
    );
    expect(page!.images.map((image) => figureBox(page!, image))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('dispensa figuras praticamente vazias e mantém diagramas com fundo claro', () => {
    const png = new PNG({ width: 100, height: 100 });
    png.data.fill(255);
    png.data[0] = 0;
    expect(hasVisibleContent(PNG.sync.write(png))).toBe(false);
    for (let y = 20; y < 80; y++) {
      for (let x = 48; x < 52; x++) {
        png.data.fill(0, (y * 100 + x) * 4, (y * 100 + x) * 4 + 3);
      }
    }
    expect(hasVisibleContent(PNG.sync.write(png))).toBe(true);
  });

  it('sinaliza para revisão em vez de recortar o enunciado na falta de uma figura delimitada', () => {
    const [page] = parsePdfXml(pdfXml([pageXml(1, [], [[30, 100, 14, 200]])]));
    const pages = new Map([[1, page!]]);
    expect(renderInepFigures('unused.pdf', [], pages, false)).toEqual({
      images: [],
      warnings: [],
    });
    for (const candidates of [[], page!.images]) {
      expect(renderInepFigures('unused.pdf', candidates, pages, true)).toEqual({
        images: [],
        warnings: ['figura sem recorte confiável'],
      });
    }
  });

  it('sinaliza mosaicos de recortes em vez de publicar fragmentos como figuras independentes', () => {
    const [page] = parsePdfXml(
      pdfXml([
        pageXml(
          1,
          [],
          [
            [30, 100, 40, 40],
            [70, 100, 40, 40],
            [110, 100, 40, 40],
            [150, 100, 40, 40],
          ],
        ),
      ]),
    );
    const png = new PNG({ width: 40, height: 40 });
    png.data.fill(255);
    png.data.fill(0, 0, png.data.length / 2);
    const crop = vi.spyOn(layout, 'cropPng').mockReturnValue(PNG.sync.write(png));
    try {
      expect(renderInepFigures('unused.pdf', page!.images, new Map([[1, page!]]), false)).toEqual({
        images: [],
        warnings: ['figura fragmentada: recorte requer revisão'],
      });
    } finally {
      crop.mockRestore();
    }
  });

  it('mantém cinco fotografias separadas e verificadas', () => {
    const [page] = parsePdfXml(
      pdfXml([
        pageXml(
          1,
          [],
          [100, 220, 340, 460, 580].map((top) => [top, 70, 106, 91]),
        ),
      ]),
    );
    const png = new PNG({ width: 40, height: 40 });
    png.data.fill(255);
    png.data.fill(0, 0, png.data.length / 2);
    const crop = vi.spyOn(layout, 'cropPng').mockReturnValue(PNG.sync.write(png));
    try {
      const result = renderInepFigures(
        'unused.pdf',
        page!.images,
        new Map([[1, page!]]),
        true,
        true,
      );
      expect(result.images).toHaveLength(5);
      expect(result.warnings).toEqual([]);
    } finally {
      crop.mockRestore();
    }
  });
});
