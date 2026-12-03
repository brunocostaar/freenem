import { execFileSync } from 'node:child_process';
import type { ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines } from '../pdf/flow.js';
import { decodeEntities, readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion } from '../pdf/question.js';
import { fetchPdf, pdfToText } from './pdf.js';
import { sourceWarnings } from './section-warnings.js';

export const UFJF_YEARS = [2026];
const BASE = 'https://www2.ufjf.br/copese/wp-content/uploads/sites/42/';
const COUNT = 20;
const MARK = /^QUESTÃO\s+(\d{1,2})\.\s*(.*)$/i;
const ALT = /^\(([A-E])\)\s*/;
const OBJECTIVE = /[-–]\s*Objetivas$/i;
const PERIODIC_TABLE_NOTE = /\s*A tabela periódica se encontra ao final da prova\.?$/i;
const MATH = /\b(?:kg|mol|cm|mm|m|s)\s*[²³]|[=∈]|\d\s+[×x]\s*10/;
const CHEMICAL_NOTATION = /(?:[A-Zℓ][a-zℓ]?\s+\d+\b|\b\d{1,3}\s+[A-Zℓ]\b|[A-Zℓ][a-zℓ]?\s+[+−])/u;
const SUBJECTS: Record<string, string> = {
  'LÍNGUA PORTUGUESA': 'Português',
  GEOGRAFIA: 'Geografia',
  MATEMÁTICA: 'Matemática',
  QUÍMICA: 'Química',
  LITERATURAS: 'Literatura',
  LITERATURA: 'Literatura',
  BIOLOGIA: 'Biologia',
  FÍSICA: 'Física',
  HISTÓRIA: 'História',
};
type Key = Map<number, { answer: Letter | 'ANULADA'; subject: string }>;

export function parseUfjfKey(text: string, year: number, module: number, day: number): Key {
  const normalized = text.normalize('NFC').toUpperCase();
  if (
    !normalized.includes(`SELETIVO MISTO – PISM ${year}`) ||
    !new RegExp(`MÓDULO ${module}\\s*[–-]\\s*DIA ${day}\\b`).test(normalized) ||
    !normalized.includes('GABARITO DAS QUESTÕES OBJETIVAS')
  ) {
    throw new Error('UFJF: gabarito objetivo incompatível');
  }
  const key: Key = new Map();
  const rows = normalized.split('\n');
  for (const [i, row] of rows.entries()) {
    const cells = row.trim().split(/\s{2,}/);
    const subject = SUBJECTS[cells[0] ?? ''];
    if (!subject) continue;
    const numbers = cells.slice(1).map(Number);
    const answers = (rows[i + 1] ?? '').trim().split(/\s+/);
    if (
      numbers.length !== 5 ||
      numbers.some((number, j) => number !== key.size + j + 1) ||
      answers.length !== 5 ||
      answers.some((answer) => !/^(?:[A-E]\*?|ANULADA)$/.test(answer))
    )
      throw new Error('UFJF: numeração ou respostas incompatíveis');
    numbers.forEach((number, j) =>
      key.set(number, { subject, answer: answers[j]!.replace(/\*$/, '') as Letter | 'ANULADA' }),
    );
  }
  if (key.size !== COUNT) throw new Error(`UFJF: ${key.size}/${COUNT} respostas`);
  return key;
}

function bboxPages(file: string): PdfPage[] {
  const pages = readPdf(file);
  const xml = execFileSync('pdftotext', ['-bbox-layout', file, '-'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const bounds = (attributes: string, field: string) =>
    Number(new RegExp(`\\b${field}="([^"]+)"`).exec(attributes)?.[1]);
  const bbox = [...xml.matchAll(/<page\b[^>]*>([\s\S]*?)<\/page>/g)];
  if (bbox.length !== pages.length) throw new Error('UFJF: páginas incompatíveis');
  return pages.map((page, i) => ({
    ...page,
    lines: [...bbox[i]![1]!.matchAll(/<line\b([^>]*)>([\s\S]*?)<\/line>/g)].map((m) => {
      const x = bounds(m[1]!, 'xMin');
      const y = bounds(m[1]!, 'yMin');
      const height = bounds(m[1]!, 'yMax') - y;
      return {
        page: page.number,
        left: x,
        top: y,
        width: bounds(m[1]!, 'xMax') - x,
        height,
        size: height,
        color: '#000000',
        bold: false,
        text: [...m[2]!.matchAll(/<word\b[^>]*>(.*?)<\/word>/g)]
          .map((w) => decodeEntities(w[1]!))
          .join(' ')
          .replace(/ı(?=\u0301)/g, 'i')
          .normalize('NFC'),
      };
    }),
  }));
}

export function extractUfjf(
  file: string,
  key: Key,
  pages: PdfPage[] = bboxPages(file),
  errata: readonly number[] = [],
): ExtractedQuestion[] {
  const content = pages.slice(1).map((page) => ({
    ...page,
    images: page.images.filter((image) => image.top >= 56),
    lines: page.lines
      .map((line) => ({ ...line, text: line.text.replace(PERIODIC_TABLE_NOTE, '') }))
      .filter((line) => line.text),
  }));
  const ordered = flowLines(content, { topMargin: 56, bottomMargin: 40, columnBands: false });
  const end = ordered.findIndex(({ line }) => /[-–]\s*Discursivas$/i.test(line.text));
  if (end < 0) throw new Error('UFJF: início das questões discursivas não encontrado');
  const flow = ordered.slice(0, end).filter(({ line }) => !OBJECTIVE.test(line.text));
  const raws = assembleQuestions(content, flow, {
    questionStart: ({ line }) => {
      const hit = MARK.exec(line.text);
      return hit ? { number: Number(hit[1]), rest: hit[2]! } : null;
    },
    accept: (number, last) => number === last + 1 && number <= COUNT,
  });
  if (raws.length !== COUNT) throw new Error(`UFJF: ${raws.length}/${COUNT} questões objetivas`);
  const figurePages = new Map(content.map((page) => [page.number, page]));
  return raws.map((raw) => {
    const { answer, subject } = key.get(raw.number)!;
    const question = buildQuestion(file, raw, {
      altRe: ALT,
      expectedAlternatives: 5,
      figures: { images: raw.images, pages: figurePages },
    });
    const text = [question.statement, ...question.alternatives.map((a) => a.text)].join('\n');
    return {
      number: raw.number,
      statement: question.statement,
      alternatives: question.alternatives,
      images: question.images,
      bookletSubject: subject,
      correctLetter: answer === 'ANULADA' ? undefined : answer,
      annulled: answer === 'ANULADA',
      warnings: [
        ...sourceWarnings(question),
        ...(errata.includes(raw.number) ? ['errata oficial exige revisão da questão'] : []),
        ...(subject === 'Português' || /\btexto[s]?\s+(?:[1-9]|[IVX]+)\b/i.test(text)
          ? ['texto de referência não verificado']
          : []),
        ...(MATH.test(text) || (subject === 'Química' && CHEMICAL_NOTATION.test(text))
          ? ['fórmula/símbolos: representação pode estar incompleta']
          : []),
      ],
    };
  });
}

export function ufjfSource(year: number): Source {
  if (!UFJF_YEARS.includes(year)) throw new Error(`UFJF ${year}: edição não cadastrada`);
  return {
    async listExams() {
      return [1, 2].flatMap((day) =>
        [1, 2, 3].map((module) => {
          const correctedKey =
            day === 1 && module === 1
              ? '2026/07/GABARITO-PISM-2026-OBJETIVA-D1-P1_alterado.pdf'
              : day === 2 && module === 3
                ? '2026/01/GABARITO-PISM-2026-OBJETIVA-D2-P3_p%C3%B3s-recursos.pdf'
                : undefined;
          return {
            institution: 'ufjf',
            year,
            label: `UFJF PISM ${year} · Módulo ${module}, dia ${day}`,
            attribution: `UFJF PISM ${year} · Módulo ${module}, dia ${day} — prova oficial (ufjf.br)`,
            phase: `Módulo ${module}, dia ${day}`,
            externalPrefix: `ufjf-${year}-p${module}-d${day}`,
            key: `${module}:${day}`,
            sourceUrl: `${BASE}2025/12/${module === 3 ? 'Exatas' : `Pism-${module}`}-dia-${day}.pdf`,
            gabaritoUrl:
              BASE +
              (correctedKey ?? `2025/12/GABARITO-PISM-${year}-OBJETIVA-D${day}-P${module}.pdf`),
            expectedQuestions: COUNT,
          };
        }),
      );
    },
    async extract(exam) {
      const [module, day] = exam.key!.split(':').map(Number) as [number, number];
      const [file, key] = await Promise.all([
        fetchPdf(exam.sourceUrl!, `${exam.externalPrefix}-prova.pdf`),
        fetchPdf(exam.gabaritoUrl!, `${exam.externalPrefix}-gabarito.pdf`),
      ]);
      const errata = module === 1 ? [day === 1 ? 9 : 12] : [];
      return extractUfjf(file, parseUfjfKey(pdfToText(key), year, module, day), undefined, errata);
    },
  };
}
