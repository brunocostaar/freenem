import { execFileSync } from 'node:child_process';
import type { ExamRef, ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowOptions, type FlowSpec } from '../pdf/flow.js';
import { readPdf, type Box, type PdfLine, type PdfPage } from '../pdf/layout.js';
import {
  buildQuestion,
  EMPHASIS_REFERENCE,
  renderCrops,
  splitAlternatives,
  stemMarkdown,
} from '../pdf/question.js';
import { fetchPdf, pdfToText } from './pdf.js';
import { layoutWarnings, SHARED_INSTRUCTIONS, sourceWarnings } from './section-warnings.js';

/**
 * FUVEST — 1ª fase (prova de Conhecimentos Gerais, 90 questões de múltipla escolha A–E).
 * PDFs oficiais em fuvest.br/wp-content/uploads/. O "ano" é o do vestibular (FUVEST 2025 = prova
 * aplicada em 17/11/2024). Cada ano tem uma versão de caderno (V1 em 2025; V em 2023/2024) e um
 * PDF de gabarito com todas as versões. Tudo entra como rascunho com a fonte citada.
 */
const BASE = 'https://www.fuvest.br/wp-content/uploads';
type Edition = {
  prova: string;
  gabarito: string;
  version: string;
  expectedQuestions?: number;
  inlineMarkers?: boolean;
};

const archivedEdition = (prova: string, gabarito: string, version = 'V') => ({
  prova: `${BASE}/${prova}.pdf`,
  gabarito: `${BASE}/${gabarito}.pdf`,
  version,
});

export const FUVEST_EDITIONS: Record<number, Edition> = {
  2005: {
    ...archivedEdition('fuvest_2005_prova_primeira_fase', 'fuvest_2005_1fase_gab_1'),
    expectedQuestions: 100,
    inlineMarkers: true,
  },
  2006: {
    ...archivedEdition('fuvest_2006_1fase_prova_V', 'fuvest_2006_1fase_prova_gab'),
    expectedQuestions: 100,
  },
  ...Object.fromEntries(
    [2007, 2008, 2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017].map((year) => [
      year,
      archivedEdition(`fuvest_${year}_1fase_prova_V`, `fuvest_${year}_1fase_prova_gab`),
    ]),
  ),
  2019: archivedEdition('fuvest_2019_primeira_fase', 'fuv2019.gabarito.oficial'),
  2020: archivedEdition('fuvest_2020_primeira_fase_prova_V', 'fuvest_2020_primeira_fase_gabaritos'),
  2022: archivedEdition(
    'fuvest_2022_primeira_fase_tipo_V',
    'fuvest_2022_primeira_fase_gabarito_retificado',
  ),
  2023: {
    prova: `${BASE}/fuvest2023_primeira_fase_prova_V.pdf`,
    gabarito: `${BASE}/fuvest2023_gabarito_primeira_fase.pdf`,
    version: 'V',
  },
  2024: {
    prova: `${BASE}/fuvest2024_primeira_fase_prova_V.pdf`,
    gabarito: `${BASE}/fuvest2024_gabarito_primeira_fase.pdf`,
    version: 'V',
  },
  2025: {
    prova: `${BASE}/fuvest2025_primeira_fase_prova_V1.pdf`,
    gabarito: `${BASE}/fuvest2025_gabarito_primeira_fase.pdf`,
    version: 'V1',
  },
  2026: archivedEdition('fuvest2026-fase1-prova-V1', 'fuvest2026-fase1-gabarito', 'V1'),
  2027: {
    ...archivedEdition('fuvest2027-fase1-prova-V1', 'fuvest2027-fase1-gabarito-retificado', 'V1'),
    expectedQuestions: 80,
  },
};

export const FUVEST_YEARS = Object.keys(FUVEST_EDITIONS).map(Number);

export type Gabarito = Map<number, Letter | 'ANULADA'>;

/**
 * Gabarito em tabela: cabeçalho "PROVA V1  PROVA V2 ..." e linhas "1 E 46 D  1 A 46 C ...", dois
 * pares (1–45 e 46–90) por versão. Só a primeira página/tabela ("GABARITO") é lida.
 */
export function parseFuvestGabarito(text: string, version: string): Gabarito {
  const out: Gabarito = new Map();
  const lines = text.toUpperCase().split('\n');
  const grouped = lines.findIndex((line) => /RESPOSTA\s+GRUPO(?:\s+GRUPO)+/.test(line));
  if (grouped !== -1) {
    const labels = lines[grouped + 1]?.trim().split(/\s+/) ?? [];
    const groups = labels.slice(0, labels.length / 2);
    const column = groups.indexOf(version);
    if (column < 0) throw new Error(`Versão ${version} não está no gabarito agrupado`);
    const stride = groups.length + 1;
    for (const line of lines.slice(grouped + 2)) {
      const cells = line.trim().split(/\s+/);
      if (cells.length !== stride * 2) continue;
      for (const offset of [0, stride]) {
        const letter = cells[offset]!;
        const number = Number(cells[offset + column + 1]);
        if (!Number.isInteger(number) || number < 1) continue;
        if (/^[A-E]$/.test(letter)) out.set(number, letter as Letter);
        else if (/^(?:ANULAD[AO]|\*)$/.test(letter)) out.set(number, 'ANULADA');
      }
    }
    return out;
  }
  const headIdx = lines.findIndex((l) => /PROVA\s+[A-Z0-9]+\s+PROVA\s+[A-Z0-9]+/.test(l));
  const versions = [...(lines[headIdx] ?? '').matchAll(/PROVA\s+([A-Z0-9]+)/g)].map((m) => m[1]!);
  const vi = versions.indexOf(version);
  if (vi < 0) throw new Error(`Versão ${version} não está no gabarito (${versions.join(', ')})`);
  for (const line of lines.slice(headIdx + 1)) {
    if (/CORRESPOND[ÊE]NCIA/.test(line)) break;
    const pairs = [...line.matchAll(/\b(\d{1,3})(?:\s+|\s*[-‐‑–]\s*)(ANULAD[AO]|[A-E]|\*)(?!\w)/g)];
    if (pairs.length !== versions.length * 2) continue;
    for (const j of [vi * 2, vi * 2 + 1]) {
      const p = pairs[j]!;
      const letter = p[2]!;
      out.set(
        Number(p[1]),
        letter === '*' || letter.startsWith('ANULAD') ? 'ANULADA' : (letter as Letter),
      );
    }
  }
  return out;
}

export const fuvestSpec: FlowSpec = {
  questionStart(f) {
    const l = f.line;
    if (!l.bold || !/^\d{1,2}$/.test(l.text)) return null;
    return { number: Number(l.text), rest: '' };
  },
  preambleStart(f) {
    if (!/^TEXTOS?\s+PARA\s+AS?\s+QUEST/i.test(f.line.text)) return null;
    const nums = [...f.line.text.matchAll(/\d{1,2}/g)].map((m) => Number(m[0]));
    return nums.length ? nums : null;
  },
};

const isJunk = (l: PdfLine, page: PdfPage) =>
  /^Concurso Vestibular FUVEST/i.test(l.text) ||
  (l.top > page.height * 0.9 &&
    (/^(?:PAG\s+\d+\s*\/\s*\d+(?:\s+[A-Z0-9]+)?|Caderno Reserva)$/i.test(l.text) ||
      (Math.abs(l.left - page.width / 2) < 10 && l.width <= 5 && /^[A-Z]$/i.test(l.text))));
const alternative = /^\(?([A-E])\)\s*/i;
const LEGACY_TABLE =
  /\b(?:I|II|III)\.\s+[^\n]+\s+(?:IV|V|VI)\.\s|\b(?:apenas\s+[IVX]+\s+){2}apenas\s+[IVX]+\b/i;
const LEGACY_SECTION =
  /^(?:PORTUGUÊS|MATEMÁTICA|HISTÓRIA|GEOGRAFIA|FÍSICA|QUÍMICA|INGLÊS|BIOLOGIA)$/;
const LOCAL_NOTE = /^(?:Note e adote|Nota)\s*:/i;
const TEXT_CONSTANT = /^[\p{L}][\p{L}\s]+:\s*\d+(?:[,.]\d+)?\s*[a-z]+(?:\/[a-z]+)?[.;]?$/iu;

export function boxedNotes(svg: string): Box[] {
  return [
    ...svg.matchAll(
      /<path style="([^"]+)" d="([^"]+)" transform="matrix\(1,0,0,-1,0,([^,)]+)\)"\s*\/>/g,
    ),
  ].flatMap(([, style, path, height]) => {
    if (!style?.includes('fill:rgb(100%,100%,100%)') || !style.includes('stroke:rgb(0%,0%,0%)'))
      return [];
    const points = [...(path ?? '').matchAll(/[ML] ([\d.]+) ([\d.]+)/g)].map(([, x, y]) => [
      Number(x),
      Number(height) - Number(y),
    ]);
    const xs = [...new Set(points.map(([x]) => x!))].sort((a, b) => a - b);
    const ys = [...new Set(points.map(([, y]) => y!))].sort((a, b) => a - b);
    if (xs.length !== 2 || ys.length !== 2 || !path?.includes(' Z ')) return [];
    const [x0, x1] = xs as [number, number];
    const [y0, y1] = ys as [number, number];
    return x1 - x0 >= 30 && y1 - y0 >= 10 ? [{ x0, x1, y0, y1 }] : [];
  });
}

function readBoxedNotes(file: string, pages: PdfPage[]): Map<number, Box[]> {
  return new Map(
    pages.map(({ number }) => [
      number,
      boxedNotes(
        execFileSync(
          'pdftocairo',
          ['-svg', '-f', String(number), '-l', String(number), file, '-'],
          {
            encoding: 'utf8',
            maxBuffer: 24 * 1024 * 1024,
          },
        ),
      ),
    ]),
  );
}
const FUVEST_2006_LAYOUT_WARNINGS: Partial<Record<number, string>> = {
  13: 'versos do poema concatenados',
  56: 'cabeçalho de disciplina misturado à alternativa',
  67: 'nota da figura misturada às alternativas',
  76: 'tabela misturada às alternativas',
  80: 'expoentes e tabela não preservados',
  88: 'cabeçalho de disciplina misturado à alternativa',
  89: 'estrutura do quadro nas alternativas não preservada',
  90: 'ordem dos genótipos nas alternativas não preservada',
  91: 'árvore filogenética ausente e tabela sem estrutura',
  94: 'colunas do quadro intercaladas',
};

function spansGutterBelow(page: PdfPage, top: number, opts: FlowOptions): boolean {
  const center = page.width / 2;
  const nearGutter = page.lines.filter(
    (l) =>
      l.top > top &&
      l.left < center + 24 &&
      l.left + l.width > center - 24 &&
      l.top + l.height <= page.height - opts.bottomMargin &&
      !opts.isJunk?.(l, page) &&
      l.color.toLowerCase() !== '#ffffff',
  );
  const crossings: number[] = [];
  for (const left of nearGutter) {
    const end = left.left + left.width;
    if (left.left >= center || crossings.some((y) => Math.abs(y - left.top) <= 3)) continue;
    if (
      end > center + 8 ||
      nearGutter.some(
        (right) =>
          right.left >= center &&
          Math.abs(right.top - left.top) <= 3 &&
          right.left >= end - 6 &&
          right.left <= end + 9,
      )
    ) {
      crossings.push(left.top);
    }
  }
  return crossings.length >= 2;
}

export function extractFuvest(
  file: string,
  gabarito: Gabarito,
  pages: PdfPage[] = readPdf(file),
  archived = false,
  legacyIntegerChoices = false,
  expectedQuestions = 90,
  inlineMarkers = false,
  notes = new Map<number, Box[]>(),
): ExtractedQuestion[] {
  const content = archived ? pages.slice(1) : pages;
  const archivedMarker = expectedQuestions >= 100 ? /^(?:\d{2}|100)$/ : /^\d{2}$/;
  const sideNotes = content.flatMap((page) =>
    (notes.get(page.number) ?? []).flatMap((box) => {
      const lines = page.lines.filter(
        (line) =>
          line.left >= box.x0 - 2 &&
          line.left + line.width <= box.x1 + 2 &&
          line.top + line.height / 2 >= box.y0 &&
          line.top + line.height / 2 <= box.y1,
      );
      return lines.length &&
        !lines.some(
          (line) => alternative.test(line.text) || (archivedMarker.test(line.text) && line.bold),
        )
        ? [{ page: page.number, box, lines }]
        : [];
    }),
  );
  const noteLines = new Set(sideNotes.flatMap(({ lines }) => lines));
  const whiteMarkers =
    archived &&
    content.some((page) =>
      page.lines.some(
        (line) =>
          line.color.toLowerCase() === '#ffffff' &&
          line.bold &&
          line.width <= 12 &&
          archivedMarker.test(line.text),
      ),
    );
  const flowOptions: FlowOptions = {
    topMargin: 30,
    bottomMargin: 20,
    columnBands: !archived,
    isJunk: (line, page) =>
      isJunk(line, page) ||
      noteLines.has(line) ||
      (archived && line.size === 0) ||
      (inlineMarkers &&
        line.top > page.height * 0.9 &&
        Math.abs(line.left - page.width * 0.5) < 12 &&
        /^\d{1,2}\s*V$/.test(line.text)),
    keepWhite: whiteMarkers
      ? (line) => line.bold && line.width <= 12 && archivedMarker.test(line.text)
      : undefined,
    splitBefore: whiteMarkers ? archivedMarker : undefined,
  };
  const flows = flowLines(content, flowOptions);
  const spec: FlowSpec = archived
    ? {
        ...fuvestSpec,
        questionStart({ line }) {
          if (whiteMarkers && line.color.toLowerCase() !== '#ffffff') return null;
          const head = line.headText ?? line.text;
          if (inlineMarkers && (line.headBold ?? line.bold)) {
            const marker = /^(\d{2}|100)(?:\s|$)/.exec(head);
            if (marker) {
              return { number: Number(marker[1]), rest: line.text.slice(marker[1]!.length).trim() };
            }
          }
          return archivedMarker.test(head)
            ? { number: Number(head), rest: line.text.slice(head.length).trim() }
            : null;
        },
        accept: (n, last) => n === last + 1,
      }
    : fuvestSpec;
  if (archived) {
    for (const page of content) {
      const start = flows.findIndex((flow) => flow.line.page === page.number);
      if (start === -1) continue;
      const rows = flows.slice(start).filter((flow) => flow.line.page === page.number);
      const right = rows.findIndex((flow) => flow.col === 1);
      if (right === -1) continue;
      const rightMarkers = rows
        .slice(right)
        .map(spec.questionStart)
        .filter((marker) => marker);
      if (!rightMarkers.length) continue;
      if (inlineMarkers) {
        const leftRows = rows.slice(0, right);
        const leftMarkers = leftRows.flatMap((flow) => {
          const marker = spec.questionStart(flow);
          return marker ? [marker.number] : [];
        });
        const firstRight = rightMarkers[0]!.number;
        const verticalSplit = rows.findIndex(
          (flow, i) =>
            i >= right && spec.questionStart(flow)?.number === firstRight + leftMarkers.length + 1,
        );
        if (
          leftMarkers.length &&
          leftMarkers.every((number, i) => number === firstRight + i + 1) &&
          rightMarkers[1]?.number === firstRight + leftMarkers.length + 1 &&
          verticalSplit > right
        ) {
          const firstLeft = leftRows.findIndex((flow) => spec.questionStart(flow) !== null);
          flows.splice(
            start,
            rows.length,
            ...leftRows.slice(0, firstLeft),
            ...rows.slice(right, verticalSplit),
            ...leftRows.slice(firstLeft),
            ...rows.slice(verticalSplit),
          );
          continue;
        }
      }
      const first = rightMarkers[0]!.number;
      const last = rightMarkers.at(-1)!.number;
      if (rightMarkers.some((marker, i) => marker!.number !== first + i)) continue;
      const tail = rows.findIndex(
        (flow, i) => i < right && spec.questionStart(flow)?.number === last + 1,
      );
      if (tail === -1) continue;
      const leftMarkers = rows
        .slice(0, right)
        .map(spec.questionStart)
        .filter((marker) => marker);
      if (
        (leftMarkers.length > 1 && leftMarkers.at(-2)?.number !== first - 1) ||
        leftMarkers.at(-1)?.number !== last + 1
      )
        continue;
      const tailTop = rows[tail]!.line.top;
      const rightRows = rows.slice(right);
      if (spansGutterBelow(page, tailTop, flowOptions)) {
        const fullWidthTail = flowLines(
          [{ ...page, lines: page.lines.filter((l) => l.top >= tailTop) }],
          { ...flowOptions, singleColumn: true },
        ).map((flow) => ({ ...flow, col: 2 as const, band: 1 }));
        flows.splice(
          start,
          rows.length,
          ...rows.slice(0, tail),
          ...rightRows.filter((flow) => flow.line.top < tailTop),
          ...fullWidthTail,
        );
        continue;
      }
      const rightChoices = rightRows.flatMap(({ line }, index) => {
        const letter = alternative.exec(line.text)?.[1]?.toUpperCase();
        return letter ? [{ letter, index, top: line.top }] : [];
      });
      const tailChoices = rightChoices.findIndex(
        ({ top }, i) =>
          Math.abs(top - tailTop) <= 4 &&
          rightChoices[i - 1]?.letter === 'E' &&
          rightChoices
            .slice(i)
            .map(({ letter }) => letter)
            .join('') === 'ABCDE',
      );
      const split = rightChoices[tailChoices]?.index ?? rightRows.length;
      flows.splice(
        start,
        rows.length,
        ...rows.slice(0, tail),
        ...rightRows.slice(0, split),
        ...rows.slice(tail, right),
        ...rightRows.slice(split),
      );
    }
    flows.forEach((flow, seq) => (flow.seq = seq));
  }
  let hasInstructions = false;
  let readingInstructions = false;
  const needsInstructions = new Set<number>();
  const body = flows.filter((flow) => {
    if (flow.line.bold && LEGACY_SECTION.test(flow.line.text) && archived) {
      hasInstructions = false;
      readingInstructions = false;
      return false;
    }
    const marker = spec.questionStart(flow);
    if (marker) {
      readingInstructions = false;
      if (hasInstructions) needsInstructions.add(marker.number);
    } else if (SHARED_INSTRUCTIONS.test(flow.line.text)) {
      readingInstructions = true;
      hasInstructions = true;
    }
    return !readingInstructions;
  });
  const raws = assembleQuestions(content, body, spec);
  const acceptedMarkers = new Map(raws.map((raw) => [raw.marker, raw.number]));
  const questionNotes = new Map<number, typeof sideNotes>();
  for (const note of sideNotes) {
    const page = content.find(({ number }) => number === note.page)!;
    const col = (note.box.x0 + note.box.x1) / 2 >= page.width / 2 ? 1 : 0;
    const anchor = body.findLast(
      (flow) =>
        flow.line.page === note.page &&
        (flow.col === col || flow.col === 2) &&
        flow.line.top <= note.box.y0 + 4 &&
        acceptedMarkers.has(flow),
    );
    const owner =
      (anchor && acceptedMarkers.get(anchor)) ??
      raws.find((raw) =>
        raw.lines.some(
          (flow) => flow.line.page === note.page && (flow.col === col || flow.col === 2),
        ),
      )?.number;
    if (owner) questionNotes.set(owner, [...(questionNotes.get(owner) ?? []), note]);
  }
  const figurePages = new Map(content.map((page) => [page.number, page]));
  const out: ExtractedQuestion[] = [];
  for (const raw of raws) {
    if (raw.number < 1 || raw.number > expectedQuestions) continue;
    const mixedColumns = raw.lines.some((flow, index) => {
      const previous = raw.lines[index - 1];
      return (
        previous?.line.page === flow.line.page &&
        previous.col === 0 &&
        flow.col === 1 &&
        flow.line.page === raw.page &&
        flow.line.top < raw.lines[0]!.line.top - 3
      );
    });
    const choices = legacyIntegerChoices
      ? splitAlternatives(
          raw.lines.map(({ line }) => line),
          alternative,
        ).alts
      : [];
    const integers =
      choices.length === 5 &&
      choices.every(
        ({ lines }) =>
          lines.length === 1 &&
          /^[\u0372-\u0379]+$/.test(lines[0]!.text.replace(alternative, '').trim()),
      )
        ? new Set(choices.map(({ lines }) => lines[0]))
        : new Set<PdfLine>();
    const unboxedNote = raw.lines.findIndex(({ line }) => LOCAL_NOTE.test(line.text));
    const nextChoice = raw.lines.findIndex(
      ({ line }, i) => i > unboxedNote && alternative.test(line.text),
    );
    const questionLines =
      unboxedNote < 0
        ? raw.lines
        : raw.lines.filter((_, i) => i < unboxedNote || (nextChoice >= 0 && i >= nextChoice));
    const note =
      unboxedNote < 0 ? [] : raw.lines.slice(unboxedNote, nextChoice < 0 ? undefined : nextChoice);
    const noteHeading = note[0];
    const textNote =
      noteHeading &&
      note.length > 1 &&
      /^(?:Note e adote|Nota)\s*:\s*$/i.test(noteHeading.line.text) &&
      note
        .slice(1)
        .every(
          ({ col, line }) =>
            col === noteHeading.col &&
            line.page === noteHeading.line.page &&
            line.size === noteHeading.line.size &&
            Math.abs(line.left - noteHeading.line.left) <= 2 &&
            TEXT_CONSTANT.test(line.text),
        )
        ? note.map(({ line }) => stemMarkdown([line], new Set())).join('\n\n')
        : '';
    const lines = questionLines.map((flow) =>
      integers.has(flow.line)
        ? {
            ...flow,
            line: {
              ...flow.line,
              text: flow.line.text.replace(/[\u0372-\u0379]/g, (digit) =>
                String(digit.charCodeAt(0) - 0x0372),
              ),
            },
          }
        : flow,
    );
    const built = buildQuestion(
      file,
      { ...raw, lines },
      {
        altRe: alternative,
        expectedAlternatives: 5,
        recoverRenderedFigures: true,
        recoverRenderedChoices: true,
        figures: { images: raw.images, pages: figurePages, tiled: true },
      },
    );
    const g = gabarito.get(raw.number);
    out.push({
      number: raw.number,
      statement: [built.statement, textNote].filter(Boolean).join('\n\n'),
      alternatives: built.alternatives,
      correctLetter: g && g !== 'ANULADA' ? g : undefined,
      annulled: g === 'ANULADA',
      images: [...built.images, ...renderCrops(file, questionNotes.get(raw.number) ?? [])],
      warnings: [
        ...(inlineMarkers ? sourceWarnings(built) : built.warnings),
        ...layoutWarnings(built),
        ...(needsInstructions.has(raw.number)
          ? ['ordem de leitura: instruções da disciplina não preservadas']
          : []),
        ...(unboxedNote >= 0 && !textNote
          ? ['ordem de leitura: nota do caderno requer conferência']
          : []),
        ...(archived &&
        [built.statement, ...built.alternatives.map(({ text }) => text)].some((text) =>
          /\b[A-Z]{1,3}\s+,\s+\d{1,2}\s+\p{L}/u.test(text),
        )
          ? ['fórmula/símbolos: posição de índice não verificada']
          : []),
        ...(inlineMarkers &&
        [built.statement, ...built.alternatives.map((option) => option.text)].some((text) =>
          LEGACY_TABLE.test(text),
        )
          ? ['quadro/tabela: estrutura não preservada']
          : []),
        ...(mixedColumns ? ['ordem de leitura: trecho anterior ao enunciado'] : []),
        ...(g ? [] : ['sem gabarito']),
      ],
    });
  }
  return out;
}

export function fuvestSource(
  opts: { year?: number; pdf?: string; gabarito?: string; version?: string } = {},
): Source {
  const year = opts.year ?? Math.max(...FUVEST_YEARS);
  const ed = FUVEST_EDITIONS[year];
  const pdfUrl = opts.pdf ?? ed?.prova;
  const gabUrl = opts.gabarito ?? ed?.gabarito;
  if (!pdfUrl || !gabUrl) {
    throw new Error(
      `FUVEST ${year}: sem URL conhecida. Use --pdf <arquivo|url> --gabarito <arquivo|url> --version V1.`,
    );
  }
  const ref: ExamRef = {
    institution: 'fuvest',
    year,
    label: `FUVEST ${year} · 1ª fase`,
    phase: '1ª fase',
    sourceUrl: pdfUrl,
    gabaritoUrl: gabUrl,
    externalPrefix: `fuvest-${year}-1f`,
    attribution: `FUVEST ${year} · 1ª fase — prova oficial (fuvest.br)`,
    expectedAlternatives: 5,
    expectedQuestions: ed?.expectedQuestions ?? 90,
  };
  return {
    async listExams() {
      return [ref];
    },
    async extract() {
      const file = await fetchPdf(pdfUrl, `fuvest-${year}-prova.pdf`);
      const gab = await fetchPdf(gabUrl, `fuvest-${year}-gabarito.pdf`);
      const version = opts.version ?? ed?.version ?? 'V1';
      const key = parseFuvestGabarito(pdfToText(gab), version);
      const archived = year < 2023 && ed !== undefined;
      const official2012Booklet = pdfUrl === FUVEST_EDITIONS[2012]?.prova;
      const pages = readPdf(file);
      const questions = extractFuvest(
        file,
        key,
        pages,
        archived,
        official2012Booklet,
        ref.expectedQuestions,
        ed?.inlineMarkers,
        archived && ref.expectedQuestions === 100
          ? readBoxedNotes(file, pages.slice(1))
          : undefined,
      );
      if (year === 2006 || year === 2027) {
        for (const question of questions) {
          const issue = year === 2006 ? FUVEST_2006_LAYOUT_WARNINGS[question.number] : undefined;
          if (issue) (question.warnings ??= []).push(`ordem de leitura: ${issue}`);
          if (EMPHASIS_REFERENCE.test(question.statement))
            (question.warnings ??= []).push('destaque tipográfico necessário não preservado');
        }
      }
      if (
        (archived || year === 2026 || year === 2027) &&
        (questions.length !== ref.expectedQuestions ||
          key.size !== ref.expectedQuestions ||
          questions.some(({ number }) => !key.has(number)))
      ) {
        throw new Error(
          `FUVEST ${year}: ${questions.length}/${ref.expectedQuestions} questões, ${key.size}/${ref.expectedQuestions} respostas`,
        );
      }
      return questions;
    },
  };
}
