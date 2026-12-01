import type { ExamRef, ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowSpec } from '../pdf/flow.js';
import { readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion } from '../pdf/question.js';
import type { Gabarito } from './fuvest.js';
import { fetchPdf, pdfToText } from './pdf.js';

const BASE = 'https://www.vestibular.uerj.br';
const editions = [
  [2024, 1, 'anexos/241/prova.pdf', 'anexos/241/Gabarito_VESTIBULAR_ANULADA.pdf'],
  [2024, 2, 'anexos/242/2o_EQ_prova.pdf', 'anexos/242/2o_EQ_gabarito_retificado.pdf'],
  [2025, 1, 'anexos/251/01_Exame_Qualificacao.pdf', 'anexos/251/Gabarito_VESTIBULAR.pdf'],
  [2025, 2, 'anexos/252/252_prova.pdf', 'anexos/252/252_gabarito_retificado.pdf'],
  [2026, 1, 'anexos/261/prova_261.pdf', 'anexos/261/gabarito_261.pdf'],
  [2026, 2, 'anexos/262/Prova_2_EQ.pdf', 'anexos/262/Gabarito_VESTIBULAR.pdf'],
  [
    2027,
    1,
    'anexos/271/ExamedeQualificacao_2027.pdf',
    'anexos/271/Gabarito_VESTIBULAR_Anulada.pdf',
  ],
  [2027, 2, 'anexos/272/prova.pdf', 'anexos/272/Gabarito_272_09-09-2026.pdf'],
] as const;
export const UERJ_YEARS = [...new Set<number>(editions.map(([year]) => year))];

export function parseUerjGabarito(text: string): {
  common: Gabarito;
  spanish: Gabarito;
  english: Gabarito;
} {
  const common: Gabarito = new Map();
  const spanish: Gabarito = new Map();
  const english: Gabarito = new Map();
  const lines = text
    .trim()
    .toUpperCase()
    .split(/\r?\n/)
    .map((line) => line.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!/^\d{1,2}(?:\s+\d{1,2})+$/.test(line)) continue;
    const numbers = line.split(/\s+/).map(Number);
    const isLanguages =
      numbers.join(',') === Array.from({ length: 15 }, (_, j) => 23 + (j % 5)).join(',');
    if (isLanguages && !/^ESPANHOL\s+FRANCÊS\s+INGLÊS$/.test(lines[i - 1] ?? '')) continue;
    const answerIndex = i + (lines[i + 1] === 'ANU' ? 2 : 1);
    const answers = lines[answerIndex]?.split(/\s+/) ?? [];
    if (
      numbers.length !== answers.length ||
      !answers.every((answer) => /^(?:[A-D]|ANULAD[AO]|LADA|\*)$/.test(answer))
    )
      continue;
    numbers.forEach((number, index) => {
      if (isLanguages && index >= 5 && index < 10) return;
      const key = isLanguages ? (index < 5 ? spanish : english) : common;
      if (key.has(number)) throw new Error(`UERJ: questão ${number} repetida no gabarito`);
      const answer = answers[index]!;
      key.set(number, /^[A-D]$/.test(answer) ? (answer as Letter) : 'ANULADA');
    });
  }
  if (
    common.size !== 55 ||
    spanish.size !== 5 ||
    english.size !== 5 ||
    Array.from({ length: 60 }, (_, i) => i + 1).some((number) =>
      number >= 23 && number <= 27
        ? !spanish.has(number) || !english.has(number)
        : !common.has(number),
    )
  ) {
    throw new Error('UERJ: gabarito incompleto ou incompatível');
  }
  return { common, spanish, english };
}

const ALT = /^\(([A-D])\)(?:\s+|$)/;
const NUMBER = /^\d{2}$/;
const SECTION =
  /^(texto base|linguagens(?:\s+(inglês|espanhol|francês))?|matemática|ciências da natureza|ciências humanas)$/i;
const spec: FlowSpec = {
  questionStart({ line }) {
    return line.headText && /^QUESTÃO \d{2}$/.test(line.headText)
      ? {
          number: Number(line.headText.slice(-2)),
          rest: line.text.slice(line.headText.length).trim(),
        }
      : null;
  },
  accept: () => true,
  preambleStart({ line }) {
    const m =
      /^(?:TEXTO(?:S)? PARA AS? QUEST[ÕO]ES?\s+|AS QUEST[ÕO]ES?\s+)(\d{1,2})\s+(?:A|E)\s+(\d{1,2})\b/i.exec(
        line.text,
      );
    return m ? [Number(m[1]), Number(m[2])] : null;
  },
};

export function extractUerj(
  file: string,
  key: ReturnType<typeof parseUerjGabarito>,
  pages: PdfPage[] = readPdf(file),
): ExtractedQuestion[] {
  const sections = new Map<string, PdfPage[]>();
  for (const page of pages) {
    const visibleLines = page.lines.filter(
      (line) => line.left < page.width && line.left + line.width > 0,
    );
    const headers = visibleLines.filter((line) => line.top < page.height * 0.065);
    const heading = headers.find((line) => SECTION.test(line.text));
    if (!heading) continue;
    const languageHeader = headers.find((line) => /^(inglês|espanhol|francês)$/i.test(line.text));
    const name = (
      languageHeader ? `linguagens ${languageHeader.text}` : heading.text
    ).toLowerCase();
    if (name === 'linguagens francês') continue;
    const markers = new Map(
      visibleLines.flatMap((label) => {
        if (!/^questão$/i.test(label.text) || label.left > page.width * 0.15) return [];
        const number = visibleLines.find(
          (line) =>
            NUMBER.test(line.text) &&
            Math.abs(line.left - label.left) <= 18 &&
            Math.abs(line.top - label.top) <= 16 &&
            line.height > label.height * 2,
        );
        return number ? [[label, number] as const] : [];
      }),
    );
    const numbers = new Set(markers.values());
    const lines = visibleLines.flatMap((line) => {
      const number = markers.get(line);
      if (number)
        return [
          {
            ...line,
            top: Math.min(line.top, number.top),
            text: `QUESTÃO ${number.text}`,
            color: '#000000',
          },
        ];
      return numbers.has(line) ? [] : [line];
    });
    const content = {
      ...page,
      lines,
      images: page.images.filter(
        (image) =>
          image.top >= page.height * 0.06 && image.top + image.height <= page.height * 0.94,
      ),
    };
    const group = sections.get(name) ?? [];
    group.push(content);
    sections.set(name, group);
  }
  const found = new Map<string, ExtractedQuestion>();
  for (const [section, content] of sections) {
    const language =
      section === 'linguagens inglês'
        ? 'ingles'
        : section === 'linguagens espanhol'
          ? 'espanhol'
          : undefined;
    const answers =
      language === 'ingles' ? key.english : language === 'espanhol' ? key.spanish : key.common;
    const passage = section === 'texto base' ? [1, 8] : language ? [23, 27] : undefined;
    const flows = flowLines(content, {
      singleColumn: true,
      topMargin: 0,
      bottomMargin: 0,
      splitBefore: ALT,
      altMarker: ALT,
      isJunk: (line, page) =>
        line.top < page.height * 0.06 || line.top + line.height > page.height * 0.94,
    });
    if (passage && flows[0] && !spec.questionStart(flows[0])) {
      const first = flows[0];
      flows.unshift({
        ...first,
        line: { ...first.line, text: `TEXTO PARA AS QUESTÕES ${passage.join(' A ')}` },
      });
    }
    const rawQuestions = assembleQuestions(content, flows, spec);
    const figurePages = new Map(content.map((page) => [page.number, page]));
    for (const raw of rawQuestions) {
      const answer = answers.get(raw.number);
      const id = language === 'espanhol' ? `es-${raw.number}` : String(raw.number);
      if (!answer || found.has(id))
        throw new Error(`UERJ: marcador incompatível ou repetido: ${id}`);
      const built = buildQuestion(file, raw, {
        altRe: ALT,
        expectedAlternatives: 4,
        softHyphen: true,
        figures: { images: raw.images, pages: figurePages, tiled: true },
      });
      const sharedWork =
        section === 'linguagens' &&
        raw.context.some(({ line }) => /\b(?:conto|romance|livro|obra)\b/i.test(line.text));
      found.set(id, {
        number: raw.number,
        externalId: language === 'espanhol' ? id : undefined,
        statement: built.statement,
        alternatives: built.alternatives,
        images: built.images,
        warnings: [
          ...built.warnings,
          ...(sharedWork ? ['obra de referência fora do caderno'] : []),
        ],
        correctLetter: answer !== 'ANULADA' ? answer : undefined,
        annulled: answer === 'ANULADA',
        language,
        subject: section === 'matemática' ? 'Matemática' : undefined,
      });
    }
  }
  if (found.size !== 65) throw new Error(`UERJ: extraídas ${found.size}/65 questões`);
  return [...found.values()];
}

export function uerjSource(year: number): Source {
  const exams = editions
    .filter(([edition]) => edition === year)
    .map(([edition, session, pdf, key]): ExamRef => ({
      institution: 'uerj',
      year: edition,
      label: `UERJ ${edition} · ${session}º Exame de Qualificação`,
      phase: 'Exame de Qualificação',
      key: String(session),
      externalPrefix: `uerj-${edition}-eq${session}`,
      sourceUrl: `${BASE}/${pdf}`,
      gabaritoUrl: `${BASE}/${key}`,
      attribution: `UERJ ${edition} · ${session}º Exame de Qualificação — prova oficial (vestibular.uerj.br)`,
      expectedAlternatives: 4,
      expectedQuestions: 65,
    }));
  if (!exams.length) throw new Error(`UERJ ${year}: edição não cadastrada`);
  return {
    listExams: async () => exams,
    async extract(exam) {
      const key = await fetchPdf(exam.gabaritoUrl!, `${exam.externalPrefix}-gabarito.pdf`);
      const answers = parseUerjGabarito(pdfToText(key));
      const pdf = await fetchPdf(exam.sourceUrl!, `${exam.externalPrefix}-prova.pdf`);
      return extractUerj(pdf, answers);
    },
  };
}
