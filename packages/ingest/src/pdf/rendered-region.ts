import { execFileSync } from 'node:child_process';
import { PNG } from 'pngjs';
import { cropPng, type Box, type PdfLine, type PdfPage } from './layout.js';
import type { Slice } from './question.js';

const HEADER = /\b(?:caderno|vestibular|rascunho|gabarito|quest[ãa]o\s+\d+|p[áa]gina\s+\d+)\b/i;

export function betweenLines(
  page: PdfPage,
  slice: Slice,
  before: PdfLine,
  after: PdfLine,
): Box | undefined {
  const box = {
    x0: Math.max(0, slice.box.x0),
    x1: Math.min(page.width, slice.box.x1),
    y0: before.top + before.height + 3,
    y1: after.top - 3,
  };
  if (
    before.page !== page.number ||
    after.page !== page.number ||
    !slice.lines.includes(before) ||
    !slice.lines.includes(after) ||
    box.y1 - box.y0 < 23 ||
    box.y1 - box.y0 > page.height * 0.45 ||
    box.x1 - box.x0 < 80 ||
    box.y0 < 32 ||
    box.y1 > page.height - 32 ||
    page.lines.some(
      (line) =>
        line.text.trim() &&
        line.top < box.y1 &&
        line.top + line.height > box.y0 &&
        line.left < box.x1 &&
        line.left + line.width > box.x0,
    )
  )
    return;
  return box;
}

export function auditRegion(bytes: Buffer, recognize: (input: Buffer) => string): boolean {
  const { data, width, height } = PNG.sync.read(bytes);
  let ink = 0;
  let x0 = width;
  let x1 = 0;
  let y0 = height;
  let y1 = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (Math.min(data[i]!, data[i + 1]!, data[i + 2]!) > 215) continue;
      ink++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  if (
    ink < width * height * 0.004 ||
    ink > width * height * 0.7 ||
    x0 < 2 ||
    x1 >= width - 2 ||
    y0 < 2 ||
    y1 >= height - 2 ||
    x1 - x0 < 24 ||
    y1 - y0 < 20
  )
    return false;
  const text = recognize(bytes);
  return !HEADER.test(text) && (text.match(/\p{L}{2,}/gu)?.length ?? 0) < 9;
}

export function renderAuditedRegion(
  file: string,
  page: number,
  box: Box,
  dpi = 160,
): Buffer | undefined {
  try {
    const png = cropPng(file, page, box, dpi);
    if (
      auditRegion(png, (input) =>
        execFileSync('tesseract', ['stdin', 'stdout', '-l', 'por+eng', '--psm', '11'], {
          input,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'ignore'],
          timeout: 7000,
        }),
      )
    )
      return png;
  } catch {
    return;
  }
}
