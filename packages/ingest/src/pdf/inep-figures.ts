import { PNG } from 'pngjs';
import { cropPng, type Box, type PdfImage, type PdfPage } from './layout.js';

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

export function renderInepFigures(
  file: string,
  candidates: PdfImage[],
  pages: ReadonlyMap<number, PdfPage>,
  expectsFigure: boolean,
): { images: Buffer[]; warnings: string[] } {
  const images: Buffer[] = [];
  const seen = new Set<string>();
  let rejected = false;
  for (const candidate of candidates) {
    const page = pages.get(candidate.page);
    if (!page) continue;
    const box = figureBox(page, candidate);
    if (!box) {
      rejected = true;
      continue;
    }
    const key = [page.number, box.x0, box.x1, box.y0, box.y1].join(':');
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const png = cropPng(file, page.number, box);
      if (hasVisibleContent(png)) images.push(png);
      else rejected = true;
    } catch {
      rejected = true;
    }
  }
  if (images.length > 3) {
    return { images: [], warnings: ['figura fragmentada: recorte requer revisão'] };
  }
  const warnings =
    rejected || (expectsFigure && images.length === 0) ? ['figura sem recorte confiável'] : [];
  return { images, warnings };
}
