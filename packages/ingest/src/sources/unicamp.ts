import type { ExamRef, ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowSpec } from '../pdf/flow.js';
import { readPdf, type PdfImage, type PdfLine, type PdfPage } from '../pdf/layout.js';
import { buildQuestion } from '../pdf/question.js';
import { layoutWarnings } from './section-warnings.js';
import type { Gabarito } from './fuvest.js';
import { fetchPdf, pdfToText } from './pdf.js';
import { unicampBookletSubject } from './unicamp-disciplines.js';

/**
 * UNICAMP (Comvest) — 1ª fase: prova de Conhecimentos Gerais, 72 ou 90 questões de múltipla escolha com
 * 4 alternativas (a–d). O caderno "Q" é o importado; o gabarito oficial cobre os cadernos Q e Z
 * (ou Q e Y). Questões anuladas (marcadas com "*") não são importadas.
 */
export const UNICAMP_EDITIONS: Record<
  number,
  { prova: string; gabarito: string; questions?: number; columnBands?: boolean }
> = {
  2017: {
    prova: 'https://www.comvest.unicamp.br/wp-content/uploads/2017/02/f12017QY.pdf',
    gabarito: 'https://www.comvest.unicamp.br/wp-content/uploads/2017/02/gabarito2017.pdf',
    questions: 90,
  },
  2020: {
    prova: 'https://www.comvest.unicamp.br/vest2020/F1/f12020Q_X.pdf',
    gabarito: 'https://www.comvest.unicamp.br/wp-content/uploads/2019/11/gabarito2020.pdf',
    questions: 90,
    columnBands: false,
  },
  2021: {
    prova: 'https://www.comvest.unicamp.br/vest2021/F1/f12021Q_Z.pdf',
    gabarito: 'https://www.comvest.unicamp.br/wp-content/uploads/2021/01/DIA2_gabarito_2020.pdf',
  },
  2022: {
    prova: 'https://www.comvest.unicamp.br/vest2022/F1/f12022Q_X.pdf',
    gabarito: 'https://www.comvest.unicamp.br/wp-content/uploads/2021/11/gabarito_2022_DIVULGA.pdf',
  },
  2024: {
    prova: 'https://www.comvest.unicamp.br/vest2024/F1/f12024Q_Y.pdf',
    gabarito: 'https://www.comvest.unicamp.br/wp-content/uploads/2023/10/Q_Y.pdf',
  },
  2025: {
    prova: 'https://www.comvest.unicamp.br/vest2025/F1/f12025Q_Z.pdf',
    gabarito:
      'https://www.comvest.unicamp.br/wp-content/uploads/2024/10/QZ_gabarito_2025_FINAL_site.pdf',
  },
  2026: {
    prova: 'https://www.comvest.unicamp.br/vest2026/F1/f12026Q_X.pdf',
    gabarito: 'https://www.comvest.unicamp.br/wp-content/uploads/2025/10/Q_X-gabarito.pdf',
  },
  2027: {
    prova: 'https://www.comvest.unicamp.br/vest2027/F1/F1_2027_Q_Y.pdf',
    gabarito: 'https://www.comvest.unicamp.br/wp-content/uploads/2026/10/gabarito_2027_QY.pdf',
  },
};

export const UNICAMP_YEARS = Object.keys(UNICAMP_EDITIONS).map(Number);

/** Gabarito em tabela "01  B   19  A   37  D   55  B"; `*` marca questão anulada. */
export function parseUnicampGabarito(text: string, expected = 72): Gabarito {
  const out: Gabarito = new Map();
  const booklets = [...text.matchAll(/^\s*PROVAS?\s+([A-Z])\s+E\s+[A-Z]\s*$/gim)];
  if (booklets.length > 1) {
    const index = booklets.findIndex((match) => match[1]?.toUpperCase() === 'Q');
    if (index < 0) throw new Error('Caderno Q não encontrado no gabarito da UNICAMP');
    text = text.slice(booklets[index]!.index, booklets[index + 1]?.index);
  }
  for (const line of text.split('\n')) {
    for (const m of line.matchAll(/(?<![\d])(\d{1,2})\s+([A-D]|\*)(?![A-Za-z])/g)) {
      const n = Number(m[1]);
      if (n < 1 || n > expected) continue;
      out.set(n, m[2] === '*' ? 'ANULADA' : (m[2] as Letter));
    }
  }
  return out;
}

export const unicampSpec: FlowSpec = {
  questionStart(f) {
    const m = /^QUEST[ÃA]O\s+(\d{1,2})$/i.exec(f.line.text);
    return m && f.line.bold ? { number: Number(m[1]), rest: '' } : null;
  },
  preambleStart(f) {
    const context = /^Textos? para as questões\s+(\d{1,2})\s*(?:e|a)\s*(\d{1,2})\.?$/i.exec(
      f.line.text,
    );
    if (context) return [Number(context[1]), Number(context[2])];
    if (!/\bser[aã]o?\s+usad[oa]s?\s+para\s+responder/i.test(f.line.text)) return null;
    const nums = [...f.line.text.matchAll(/\d{1,2}/g)].map((m) => Number(m[0]));
    return nums.length ? nums : null;
  },
};

const isJunk = (l: PdfLine, page: PdfPage) =>
  /^RASCUNHO$/i.test(l.text) ||
  /^UNICAMP VESTIBULAR/i.test(l.text) ||
  (/^\d{1,2}$/.test(l.text) && !l.bold && l.top > page.height - 70);

const UNVERIFIED_FIGURES: Partial<Record<number, Record<number, string>>> = {
  2017: { 44: 'texto do enunciado no recorte' },
  2020: { 46: 'gráfico de pressão não preservado' },
  2026: { 34: 'legenda do mapa não preservada', 66: 'ilustrações dos domínios incompletas' },
  2027: {
    5: 'legenda parcialmente incluída no recorte',
    7: 'marcador de questão no recorte',
    27: 'créditos parcialmente incluídos nos recortes',
  },
};
const EXTERNAL_LITERATURE =
  /(?:^No (?:conto|romance|livro) [“"‘]|\bconjunto d[ao] (?:romance|livro|obra|peça)\b|\b(?:primeiro|segundo|terceiro|quarto|quinto) ato da peça\b|\bperipécias vividas por\b)/i;

export function unicampLiteratureWarning(subject: string | undefined, statement: string) {
  if (subject === 'Literatura' && EXTERNAL_LITERATURE.test(statement.trim()))
    return 'obra de referência fora do caderno';
}

function startsFullWidthQuestion(line: PdfLine, page: PdfPage): boolean {
  if (!line.bold || !/^QUEST[ÃA]O\s+\d{1,2}$/i.test(line.text) || line.left >= page.width / 2)
    return false;
  const firstBodyLine = page.lines
    .filter(
      (candidate) =>
        candidate.top >= line.top + line.height - 2 &&
        candidate.top <= line.top + line.height + 14 &&
        Math.abs(candidate.left - line.left) <= 12,
    )
    .sort((a, b) => a.top - b.top)[0];
  return !!firstBodyLine && firstBodyLine.left + firstBodyLine.width > page.width * 0.72;
}

function recurringMarginImages(pages: PdfPage[]): Set<PdfImage> {
  const candidates = pages.flatMap((page) =>
    page.images.flatMap((image) => {
      const top = image.top;
      const bottom = page.height - top - image.height;
      if (Math.min(top, bottom) + image.height > page.height * 0.09) return [];
      return [
        {
          image,
          edge: top < bottom ? 'top' : 'bottom',
          inset: Math.min(top, bottom),
          side: Math.min(image.left, page.width - image.left - image.width),
        },
      ];
    }),
  );
  const near = (a: number, b: number) => Math.abs(a - b) <= 3;
  return new Set(
    candidates
      .filter(
        (a) =>
          new Set(
            candidates
              .filter(
                (b) =>
                  a.edge === b.edge &&
                  near(a.inset, b.inset) &&
                  near(a.side, b.side) &&
                  near(a.image.width, b.image.width) &&
                  near(a.image.height, b.image.height),
              )
              .map(({ image }) => image.page),
          ).size >= 3,
      )
      .map(({ image }) => image),
  );
}

export function extractUnicamp(
  file: string,
  gabarito: Gabarito,
  pages: PdfPage[] = readPdf(file),
  { questions = 72, columnBands }: { questions?: number; columnBands?: boolean } = {},
): ExtractedQuestion[] {
  const topMargin = 20;
  const decoration = recurringMarginImages(pages);
  const content = pages.map((page) => ({
    ...page,
    images: page.images.filter((image) => image.top >= topMargin && !decoration.has(image)),
  }));
  const flows = flowLines(content, {
    topMargin,
    bottomMargin: 10,
    isJunk,
    startsFullWidthBand: startsFullWidthQuestion,
    columnBands,
    splitBefore: /^([a-d])\)(?:\s|$)/,
    altMarker: /^([a-d])\)(?:\s|$)/,
  });
  const raws = assembleQuestions(content, flows, unicampSpec);
  const figurePages = new Map(content.map((page) => [page.number, page]));
  const out: ExtractedQuestion[] = [];
  for (const raw of raws) {
    if (raw.number < 1 || raw.number > questions) continue;
    const built = buildQuestion(file, raw, {
      altRe: /^([a-d])\)(?:\s+|$)/,
      expectedAlternatives: 4,
      softHyphen: true,
      figures: { images: raw.images, pages: figurePages, tiled: true },
    });
    const g = gabarito.get(raw.number);
    out.push({
      number: raw.number,
      statement: built.statement,
      alternatives: built.alternatives.map((a) => ({ letter: a.letter, text: a.text })),
      correctLetter: g && g !== 'ANULADA' ? g : undefined,
      annulled: g === 'ANULADA',
      images: built.images,
      warnings: [...built.warnings, ...(g ? [] : ['sem gabarito'])],
    });
  }
  return out;
}

export function unicampSource(
  opts: { year?: number; pdf?: string; gabarito?: string } = {},
): Source {
  const year = opts.year ?? Math.max(...UNICAMP_YEARS);
  const ed = UNICAMP_EDITIONS[year];
  const expected = ed?.questions ?? 72;
  const pdfUrl = opts.pdf ?? ed?.prova;
  const gabUrl = opts.gabarito ?? ed?.gabarito;
  if (!pdfUrl || !gabUrl) {
    throw new Error(
      `UNICAMP ${year}: sem URL conhecida. Use --pdf <arquivo|url> --gabarito <arquivo|url>.`,
    );
  }
  const ref: ExamRef = {
    institution: 'unicamp',
    year,
    label: `UNICAMP ${year} · 1ª fase`,
    phase: '1ª fase',
    sourceUrl: pdfUrl,
    gabaritoUrl: gabUrl,
    externalPrefix: `unicamp-${year}-1f`,
    attribution: `UNICAMP ${year} · 1ª fase — prova oficial (comvest.unicamp.br)`,
    expectedAlternatives: 4,
    expectedQuestions: expected,
  };
  return {
    async listExams() {
      return [ref];
    },
    async extract() {
      const file = await fetchPdf(pdfUrl, `unicamp-${year}-prova.pdf`);
      const gab = await fetchPdf(gabUrl, `unicamp-${year}-gabarito.pdf`);
      const key = parseUnicampGabarito(pdfToText(gab), expected);
      const questions = extractUnicamp(file, key, undefined, ed);
      if (pdfUrl === ed?.prova) {
        for (const question of questions) {
          question.bookletSubject = unicampBookletSubject(year, question.number);
          const literatureWarning = unicampLiteratureWarning(
            question.bookletSubject,
            question.statement,
          );
          if (literatureWarning)
            question.warnings = [...(question.warnings ?? []), literatureWarning];
          const figureWarning = UNVERIFIED_FIGURES[year]?.[question.number];
          if (figureWarning) {
            question.warnings = [
              ...(question.warnings ?? []),
              `figura sem recorte confiável: ${figureWarning}`,
            ];
          }
          if (year === 2027 && [28, 29].includes(question.number))
            (question.warnings ??= []).push('ordem de leitura: versos da canção concatenados');
          if (year === 2027) (question.warnings ??= []).push(...layoutWarnings(question));
        }
      }
      if (
        (year === 2017 ||
          year === 2020 ||
          year === 2021 ||
          year === 2022 ||
          year === 2026 ||
          year === 2027) &&
        (questions.length !== expected || key.size !== expected)
      ) {
        throw new Error(
          `UNICAMP ${year}: ${questions.length}/${expected} questões, ${key.size}/${expected} respostas`,
        );
      }
      return questions;
    },
  };
}
