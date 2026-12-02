import { PNG } from 'pngjs';
import { cropPng, unionBox, type Box, type PdfImage, type PdfPage } from './layout.js';

const QUESTION_TEXT = /^(?:quest[ãa]o\s*\d|\([A-E]\)|caderno\s*\d)/i;

export function figureBox(page: PdfPage, image: PdfImage): Box | undefined {
  const { left: x0, top: y0, width, height } = image;
  const x1 = x0 + width;
  const y1 = y0 + height;
  if (
    Math.min(width, height) < 18 ||
    Math.max(width, height) / Math.min(width, height) > 10 ||
    width * height > page.width * page.height * 0.55 ||
    x0 < 0 ||
    y0 < 0 ||
    x1 > page.width ||
    y1 > page.height
  )
    return;

  const overlapsText = page.lines.some((line) => {
    if (line.color.toLowerCase() === '#ffffff' || line.size < 4) return false;
    const horizontal = Math.min(x1, line.left + line.width) - Math.max(x0, line.left);
    const vertical = Math.min(y1, line.top + line.height) - Math.max(y0, line.top);
    if (horizontal < Math.min(line.width * 0.5, 12) || vertical < line.height * 0.5) return false;
    return (
      QUESTION_TEXT.test(line.text) ||
      (line.text.length >= 30 && line.text.split(/\s+/).length >= 5)
    );
  });
  if (!overlapsText) return { x0, x1, y0, y1 };
}

export function hasVisibleContent(bytes: Buffer): boolean {
  const { data, width, height } = PNG.sync.read(bytes);
  const luminance = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const value = (data[i]! * 54 + data[i + 1]! * 183 + data[i + 2]! * 19) >> 8;
    luminance[value]!++;
  }
  const background = luminance.indexOf(Math.max(...luminance));
  const contrasting = luminance.reduce(
    (count, frequency, value) => count + (Math.abs(value - background) >= 24 ? frequency : 0),
    0,
  );
  return contrasting >= width * height * 0.004;
}

function joinTiles(boxes: Box[]): Box[] {
  const joined: Box[] = [];
  for (const b of boxes) {
    let box = b;
    for (let i = 0; i < joined.length;) {
      const a = joined[i]!;
      const adjacent = (a0: number, a1: number, b0: number, b1: number) =>
        Math.min(Math.abs(a1 - b0), Math.abs(b1 - a0)) <= 2;
      const aligned = (a0: number, a1: number, b0: number, b1: number) =>
        Math.abs(a0 - b0) <= 2 && Math.abs(a1 - b1) <= 2;
      if (
        (aligned(a.x0, a.x1, box.x0, box.x1) && adjacent(a.y0, a.y1, box.y0, box.y1)) ||
        (aligned(a.y0, a.y1, box.y0, box.y1) && adjacent(a.x0, a.x1, box.x0, box.x1))
      ) {
        box = unionBox([a, box]);
        joined.splice(i, 1);
        i = 0;
      } else i++;
    }
    joined.push(box);
  }
  return joined;
}

function padFigure(page: PdfPage, box: Box): Box {
  const padded = {
    x0: Math.max(0, box.x0 - 5),
    x1: Math.min(page.width, box.x1 + 5),
    y0: Math.max(0, box.y0 - 5),
    y1: Math.min(page.height, box.y1 + 5),
  };
  for (const line of page.lines) {
    if (line.size < 4 || line.color.toLowerCase() === '#ffffff') continue;
    const right = line.left + line.width;
    const bottom = line.top + line.height;
    if (line.left < box.x1 && right > box.x0) {
      if (bottom <= box.y0) padded.y0 = Math.max(padded.y0, bottom);
      if (line.top >= box.y1) padded.y1 = Math.min(padded.y1, line.top);
    }
    if (line.top < box.y1 && bottom > box.y0) {
      if (right <= box.x0) padded.x0 = Math.max(padded.x0, right);
      if (line.left >= box.x1) padded.x1 = Math.min(padded.x1, line.left);
    }
  }
  return padded;
}

export function renderInepFigures(
  file: string,
  candidates: PdfImage[],
  pages: ReadonlyMap<number, PdfPage>,
  expectsFigure: boolean,
  tiled = false,
): { images: Buffer[]; warnings: string[] } {
  const images: Buffer[] = [];
  const accepted: { page: number; bounds: Box }[] = [];
  const seen = new Set<string>();
  let rejected = false;
  const byPage = new Map<PdfPage, Box[]>();
  for (const candidate of candidates) {
    const page = pages.get(candidate.page);
    if (!page) continue;
    const box = tiled
      ? {
          x0: candidate.left,
          x1: candidate.left + candidate.width,
          y0: candidate.top,
          y1: candidate.top + candidate.height,
        }
      : figureBox(page, candidate);
    if (!box) {
      rejected = true;
      continue;
    }
    const key = [page.number, box.x0, box.x1, box.y0, box.y1].join(':');
    if (seen.has(key)) continue;
    seen.add(key);
    byPage.set(page, [...(byPage.get(page) ?? []), box]);
  }
  for (const [page, boxes] of byPage) {
    for (const bounds of tiled ? joinTiles(boxes) : boxes) {
      if (
        tiled &&
        !figureBox(page, {
          page: page.number,
          left: bounds.x0,
          top: bounds.y0,
          width: bounds.x1 - bounds.x0,
          height: bounds.y1 - bounds.y0,
        })
      ) {
        rejected = true;
        continue;
      }
      const box = tiled ? padFigure(page, bounds) : bounds;
      try {
        const png = cropPng(file, page.number, box);
        if (hasVisibleContent(png)) {
          images.push(png);
          accepted.push({ page: page.number, bounds });
        } else rejected = true;
      } catch {
        rejected = true;
      }
    }
  }
  const fragmented =
    accepted.length > 3 &&
    accepted.some(({ page, bounds: a }, i) =>
      accepted
        .slice(i + 1)
        .some(
          ({ page: other, bounds: b }) =>
            page === other &&
            Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) >= -2 &&
            Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) >= -2,
        ),
    );
  if (fragmented) {
    return { images: [], warnings: ['figura fragmentada: recorte requer revisão'] };
  }
  const warnings =
    rejected || (expectsFigure && images.length === 0) ? ['figura sem recorte confiável'] : [];
  return { images, warnings };
}
