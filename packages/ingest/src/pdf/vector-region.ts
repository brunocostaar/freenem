import { execFileSync } from 'node:child_process';
import { unionBox, type Box, type PdfLine, type PdfPage } from './layout.js';
import type { Slice } from './question.js';

const numeric = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const commands = /([MLCZ])([^MLCZ]*)/g;

export function cairoPathBoxes(svg: string, page: PdfPage): Box[] {
  const body = svg.replace(/<defs\b[^>]*>[\s\S]*?<\/defs>/g, '');
  const viewport = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(body);
  if (
    !viewport ||
    Math.abs(Number(viewport[1]) - page.width) > 1 ||
    Math.abs(Number(viewport[2]) - page.height) > 1 ||
    /<g\b[^>]*\btransform=/.test(body)
  )
    return [];
  const boxes: Box[] = [];
  for (const [tag] of body.matchAll(/<path\b[^>]*>/g)) {
    const style = /style="([^"]+)"/.exec(tag)?.[1] ?? '';
    if (!/\b(?:stroke|fill):rgb\(/.test(style)) continue;
    const path = / d="([^"]+)"/.exec(tag)?.[1];
    if (!path || !/^[MLCZ0-9.eE ,+-]+$/.test(path)) continue;
    const transform = /transform="([^"]+)"/.exec(tag)?.[1];
    if (transform && !/^matrix\([^)]+\)$/.test(transform)) continue;
    const matrix = transform ? transform.match(numeric)?.map(Number) : [1, 0, 0, 1, 0, 0];
    if (matrix?.length !== 6 || matrix.some((n) => !Number.isFinite(n))) continue;
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = matrix;
    const points: Box[] = [];
    for (const [, command, coordinates = ''] of path.matchAll(commands)) {
      const ns = coordinates.match(numeric)?.map(Number) ?? [];
      if (ns.length !== (command === 'C' ? 6 : command === 'Z' ? 0 : 2)) {
        points.length = 0;
        break;
      }
      for (let i = 0; i < ns.length; i += 2) {
        const x = a * ns[i]! + c * ns[i + 1]! + e;
        const y = b * ns[i]! + d * ns[i + 1]! + f;
        points.push({ x0: x, y0: y, x1: x, y1: y });
      }
    }
    if (points.length < 2) continue;
    const box = unionBox(points);
    const stroke = Number(/stroke-width:([\d.]+)/.exec(style)?.[1] ?? 0);
    const pad = Math.max(0.5, stroke * Math.max(Math.hypot(a, b), Math.hypot(c, d)));
    boxes.push({ x0: box.x0 - pad, y0: box.y0 - pad, x1: box.x1 + pad, y1: box.y1 + pad });
  }
  return boxes;
}

let document = '';
const cache = new Map<number, Box[]>();

export function vectorPaths(file: string, page: PdfPage): Box[] {
  if (file !== document) {
    document = file;
    cache.clear();
  }
  const stored = cache.get(page.number);
  if (stored) return stored;
  let boxes: Box[] = [];
  try {
    const n = String(page.number);
    const svg = execFileSync('pdftocairo', ['-svg', '-f', n, '-l', n, file, '-'], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 7_000,
    });
    boxes = cairoPathBoxes(svg, page);
  } catch {
    // Keep the existing missing-figure warning when vector extraction is unavailable.
  }
  cache.set(page.number, boxes);
  return boxes;
}

const contains = (a: Box, b: Box) => b.x0 >= a.x0 && b.x1 <= a.x1 && b.y0 >= a.y0 && b.y1 <= a.y1;
const close = (a: Box, b: Box, tolerance: number) =>
  a.x0 <= b.x1 + tolerance &&
  b.x0 <= a.x1 + tolerance &&
  a.y0 <= b.y1 + tolerance &&
  b.y0 <= a.y1 + tolerance;

export function vectorRegion(
  paths: Box[],
  page: PdfPage,
  slice: Slice,
  cue: PdfLine,
  firstChoice: PdfLine,
): { box: Box; labels: PdfLine[] } | undefined {
  if (cue.page !== firstChoice.page || page.number !== cue.page) return;
  const boundary = { ...slice.box, y0: cue.top + cue.height, y1: firstChoice.top };
  const laneWidth = boundary.x1 - boundary.x0;
  const groups: Box[] = [];
  for (let path of paths) {
    if (!contains(boundary, path) || path.x1 - path.x0 > laneWidth * 0.85) continue;
    for (let i = groups.length - 1; i >= 0; i--) {
      if (!close(path, groups[i]!, 7)) continue;
      path = unionBox([path, groups.splice(i, 1)[0]!]);
      i = groups.length;
    }
    groups.push(path);
  }
  const figures = groups.filter((box) => box.x1 - box.x0 >= 45 && box.y1 - box.y0 >= 30);
  if (figures.length !== 1) return;
  const figure = figures[0]!;
  const labels: PdfLine[] = [];
  let box = figure;
  const lineBox = (line: PdfLine): Box => ({
    x0: line.left,
    x1: line.left + line.width,
    y0: line.top,
    y1: line.top + line.height,
  });
  for (const line of slice.lines) {
    const bounds = lineBox(line);
    if (!close(figure, bounds, 6)) continue;
    if (!contains(boundary, bounds) || line.text.length > 24 || line.width > 80) return;
    labels.push(line);
    box = unionBox([box, bounds]);
  }
  box = { x0: box.x0 - 4, y0: box.y0 - 4, x1: box.x1 + 4, y1: box.y1 + 4 };
  if (
    !contains(boundary, box) ||
    box.y0 < 32 ||
    box.y1 > page.height - 32 ||
    box.y1 - box.y0 > page.height * 0.4 ||
    page.lines.some((line) => {
      const bounds = lineBox(line);
      return (
        close(box, bounds, 0) &&
        !labels.some((label) =>
          contains(
            {
              ...lineBox(label),
              y0: label.top - 3,
              y1: label.top + label.height + 3,
            },
            bounds,
          ),
        )
      );
    })
  )
    return;
  return { box, labels };
}
