import { describe, expect, it } from 'vitest';
import type { PdfLine, PdfPage } from './layout.js';
import { cairoPathBoxes, vectorRegion } from './vector-region.js';

const line = (top: number, text: string, left = 40, width = 100): PdfLine => ({
  page: 1,
  top,
  text,
  left,
  width,
  height: 10,
  size: 10,
  bold: false,
  color: '#000000',
});
const cue = line(80, 'Observe o gráfico abaixo.');
const choice = line(240, 'A) 1');
const label = line(135, 'km', 106, 10);
const page: PdfPage = {
  number: 1,
  width: 600,
  height: 800,
  lines: [cue, choice, label],
  images: [],
};
const slice = {
  page: 1,
  box: { x0: 36, y0: 70, x1: 290, y1: 270 },
  lines: page.lines,
  images: [],
};

describe('vector region recovery', () => {
  it('projects painted Cairo paths into page coordinates, excluding glyph definitions', () => {
    const svg = `<svg viewBox="0 0 600 800">
      <defs><path style="fill:rgb(0%,0%,0%);" d="M 12 10 L 25 40"/></defs>
      <path style="fill:none;stroke:rgb(0%,0%,0%);stroke-width:1;" d="M 0 0 L 60 40"
        transform="matrix(1,0,0,-1,100,180)"/>
    </svg>`;
    expect(cairoPathBoxes(svg, page)).toEqual([{ x0: 99, y0: 139, x1: 161, y1: 181 }]);
    expect(cairoPathBoxes(svg, { ...page, width: 800 })).toEqual([]);
  });

  it('bounds a connected figure with its label, not rules or choices', () => {
    const paths = [
      { x0: 110, y0: 141, x1: 176, y1: 190 },
      { x0: 175, y0: 161, x1: 191, y1: 194 },
      { x0: 20, y0: 170, x1: 580, y1: 171 },
      { x0: 110, y0: 245, x1: 200, y1: 265 },
    ];
    expect(vectorRegion(paths, page, slice, cue, choice)).toEqual({
      box: { x0: 102, y0: 131, x1: 195, y1: 198 },
      labels: [label],
    });
    expect(
      vectorRegion(
        paths,
        { ...page, lines: [...page.lines, line(182, 'Outro parágrafo do enunciado')] },
        slice,
        cue,
        choice,
      ),
    ).toBeUndefined();
    expect(
      vectorRegion([...paths, { x0: 235, y0: 112, x1: 287, y1: 151 }], page, slice, cue, choice),
    ).toBeUndefined();
  });
});
