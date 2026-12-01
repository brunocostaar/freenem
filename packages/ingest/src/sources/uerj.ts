import type { ExamRef, ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowSpec } from '../pdf/flow.js';
import { readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion } from '../pdf/question.js';
import type { Gabarito } from './fuvest.js';
import { fetchPdf, pdfToText } from './pdf.js';

const BASE = 'https://www.vestibular.uerj.br';
const editions = [
  [
    2019,
    1,
    'wp-content/uploads/2019/02/2019_1eq_prova.pdf',
    'wp-content/uploads/2018/09/2019_1eq_gabarito-1.pdf',
  ],
  [
    2019,
    2,
    'wp-content/uploads/2019/02/2019_2eq_prova.pdf',
    'wp-content/uploads/2019/02/2019_2eq_gabarito.pdf',
  ],
  [
    2020,
    1,
    'wp-content/uploads/2019/06/1_Exame_Qualificacao.pdf',
    'wp-content/uploads/2019/06/Gabarito.pdf',
  ],
  [
    2020,
    2,
    'wp-content/uploads/2019/09/2EQ_2020-p.pdf',
    'wp-content/uploads/2019/09/Gabarito_2EQ_2020.pdf',
  ],
  [2022, 0, 'anexos/223/prova_2022.pdf', 'anexos/223/gabarito_2022.pdf'],
  [
    2023,
    0,
    'anexos/233/prova_vetibular_2023.pdf',
    'anexos/233/gabarito_vestibular_2023_retificado.pdf',
  ],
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

const ANSWER = /^(?:[A-D]|ANULAD[AO]|LADA|\*)$/;
const languageNumbers = (year: number) => {
  const start = year === 2022 || year === 2023 ? 12 : year === 2019 ? 24 : 23;
  return Array.from({ length: start === 12 ? 7 : 5 }, (_, i) => start + i);
};

type UerjKey = { common: Gabarito; spanish: Gabarito; french: Gabarito; english: Gabarito };

export function parseUerjGabarito(text: string, year = 2024): UerjKey {
  const common: Gabarito = new Map();
  const spanish: Gabarito = new Map();
  const english: Gabarito = new Map();
  const french: Gabarito = new Map();
  const language = languageNumbers(year);
  const languages = [spanish, french, english];
  const add = (key: Gabarito, number: number, answer: string) => {
    if (key.has(number)) throw new Error(`UERJ: questão ${number} repetida no gabarito`);
    key.set(number, /^[A-D]$/.test(answer) ? (answer as Letter) : 'ANULADA');
  };
  const lines = text
    .trim()
    .toUpperCase()
    .split(/\r?\n/)
    .map((line) => line.trim());
  if (year === 2019 || year === 2020 || year === 2022) {
    let languageIndex = -1;
    const table = text.toUpperCase().split(/\r?\n/);
    if (year === 2022 && !table.some((line) => /\bESPANHOL\s+FRANCÊS\s+INGLÊS\b/.test(line))) {
      throw new Error('UERJ: ordem de idiomas incompatível');
    }
    for (const line of table) {
      const names = [...line.matchAll(/\b(?:ESPANHOL|FRANCÊS|INGLÊS)\b/g)].map(([name]) => name);
      if (year !== 2022 && names.length === 1) {
        const index = ['ESPANHOL', 'FRANCÊS', 'INGLÊS'].indexOf(names[0]!);
        if (index !== ++languageIndex) throw new Error('UERJ: ordem de idiomas incompatível');
      }
      let column = 0;
      for (const [, raw, answer] of line.matchAll(
        /(?<!\S)(\d{1,2})\s+([A-D]|ANULAD[AO]|\*)(?!\S)/g,
      )) {
        const number = Number(raw);
        const key = language.includes(number)
          ? languages[year === 2022 ? column++ : languageIndex]
          : common;
        if (!key) throw new Error('UERJ: coluna de idioma incompatível');
        add(key, number, answer!);
      }
      if (year === 2022 && column !== 0 && column !== 3) {
        throw new Error('UERJ: linha de idiomas incompleta');
      }
    }
  } else
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (!/^\d{1,2}(?:\s+\d{1,2})+$/.test(line)) continue;
      const numbers = line.split(/\s+/).map(Number);
      const header = lines.slice(0, i).findLast((line) => line.length) ?? '';
      const names = header.split(/\s+/);
      const isLanguages = numbers.some((number) => language.includes(number));
      if (
        isLanguages &&
        (numbers.join(',') !==
          Array.from({ length: names.length }, () => language)
            .flat()
            .join(',') ||
          !(year === 2023 ? /^(ESPANHOL\s+FRANCÊS|INGLÊS)$/ : /^ESPANHOL\s+FRANCÊS\s+INGLÊS$/).test(
            header,
          ))
      )
        continue;
      const answerIndex = i + (lines[i + 1] === 'ANU' ? 2 : 1);
      const answers = lines[answerIndex]?.split(/\s+/) ?? [];
      if (numbers.length !== answers.length || !answers.every((answer) => ANSWER.test(answer)))
        continue;
      numbers.forEach((number, index) => {
        const key = !isLanguages
          ? common
          : header === 'INGLÊS'
            ? english
            : languages[Math.floor(index / language.length)]!;
        add(key, number, answers[index]!);
      });
    }
  if (
    common.size !== 60 - language.length ||
    languages.some((key) => key.size !== language.length) ||
    Array.from({ length: 60 }, (_, i) => i + 1).some((number) =>
      language.includes(number) ? languages.some((key) => !key.has(number)) : !common.has(number),
    )
  ) {
    throw new Error('UERJ: gabarito incompleto ou incompatível');
  }
  return { common, spanish, french, english };
}

const ALT = /^\(([A-D])\)(?:\s+|$)/i;
const FOOTER = /^Vestibular Estadual \d{4}\b/i;
const NUMBER = /^\d{2}$/;
const includeFrench = (year: number) => year <= 2023;
const expectedQuestions = (year: number) =>
  60 + languageNumbers(year).length * (includeFrench(year) ? 2 : 1);
const SECTION =
  /^(texto base|linguagens(?:\s+(inglês|espanhol|francês))?|língua portuguesa e literatura|espanhol|francês|inglês|matemática|biologia|física|química|geografia|história|ciências da natureza|ciências humanas)$/i;
const DISCIPLINE_HEADERS = new Map([
  ['biologia', 'Biologia'],
  ['física', 'Física'],
  ['química', 'Química'],
  ['geografia', 'Geografia'],
  ['história', 'História'],
]);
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
      /^(?:TEXTOS? PARA AS? QUESTÕES\s+|AS QUESTÕES\s+|COM BASE [^.!?]+?,\s*RESPONDA [ÀA]S QUESTÕES\s+)(\d{1,2})\s+(?:A|E)\s+(\d{1,2})\b/i.exec(
        line.text,
      );
    return m ? [Number(m[1]), Number(m[2])] : null;
  },
};

export function extractUerj(
  file: string,
  key: ReturnType<typeof parseUerjGabarito>,
  pages: PdfPage[] = readPdf(file),
  year = 2024,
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
    if (name === 'linguagens francês' && !includeFrench(year)) continue;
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
    const french = section === 'linguagens francês';
    const language =
      section === 'linguagens inglês'
        ? 'ingles'
        : section === 'linguagens espanhol'
          ? 'espanhol'
          : undefined;
    const answers = french
      ? key.french
      : language === 'ingles'
        ? key.english
        : language === 'espanhol'
          ? key.spanish
          : key.common;
    const languageRange = languageNumbers(year);
    const passage =
      section === 'texto base'
        ? [1, year === 2022 || year === 2023 ? 4 : 8]
        : language || french
          ? [languageRange[0]!, languageRange.at(-1)!]
          : undefined;
    const footers = new Map(
      content.flatMap((page) => {
        const footer = page.lines.find(
          (line) => line.top >= page.height * 0.9 && FOOTER.test(line.text),
        );
        return footer ? [[page.number, footer.top] as const] : [];
      }),
    );
    const flows = flowLines(content, {
      singleColumn: true,
      topMargin: 0,
      bottomMargin: 0,
      splitBefore: ALT,
      altMarker: ALT,
      isJunk: (line, page) => {
        const footer = footers.get(page.number) ?? page.height * 0.94;
        return (
          line.top < page.height * 0.06 ||
          line.top + line.height > footer ||
          (line.top < page.height * 0.08 && SECTION.test(line.text))
        );
      },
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
      const id = french
        ? `fr-${raw.number}`
        : language === 'espanhol'
          ? `es-${raw.number}`
          : String(raw.number);
      if (!answer || found.has(id))
        throw new Error(`UERJ: marcador incompatível ou repetido: ${id}`);
      const built = buildQuestion(file, raw, {
        altRe: ALT,
        expectedAlternatives: 4,
        recoverRenderedFigures: true,
        softHyphen: true,
        figures: { images: raw.images, pages: figurePages, tiled: true },
      });
      const literatureWarning =
        section === 'língua portuguesa e literatura'
          ? year === 2022
            ? 'texto de referência: poemas ainda não vinculados às questões'
            : 'obra de referência fora do caderno'
          : section === 'linguagens' &&
              raw.context.some(({ line }) => /\b(?:conto|romance|livro|obra)\b/i.test(line.text))
            ? 'obra de referência fora do caderno'
            : undefined;
      const missingVisual =
        !built.images.length &&
        /\b(?:climograma|observe\s+(?:abaixo|a seguir)\s+a representação)\b/i.test(built.statement);
      found.set(id, {
        number: raw.number,
        externalId: french || language === 'espanhol' ? id : undefined,
        statement: built.statement,
        alternatives: built.alternatives,
        images: built.images,
        warnings: [
          ...built.warnings,
          ...(literatureWarning ? [literatureWarning] : []),
          ...(missingVisual ? ['figura sem recorte confiável'] : []),
          ...(french ? ['classificação de francês ainda indisponível'] : []),
        ],
        correctLetter: answer !== 'ANULADA' ? answer : undefined,
        annulled: answer === 'ANULADA',
        language,
        subject: french ? 'Francês' : section === 'matemática' ? 'Matemática' : undefined,
        bookletSubject: DISCIPLINE_HEADERS.get(section),
      });
    }
  }
  const expected = expectedQuestions(year);
  if (found.size !== expected)
    throw new Error(`UERJ: extraídas ${found.size}/${expected} questões`);
  return [...found.values()];
}

export function uerjSource(year: number): Source {
  const exams = editions
    .filter(([edition]) => edition === year)
    .map(([edition, session, pdf, key]): ExamRef => {
      const phase = session ? `${session}º Exame de Qualificação` : 'Exame Único';
      return {
        institution: 'uerj',
        year: edition,
        label: `UERJ ${edition} · ${phase}`,
        phase: session ? 'Exame de Qualificação' : 'Exame Único',
        key: String(session),
        externalPrefix: session ? `uerj-${edition}-eq${session}` : `uerj-${edition}-unico`,
        sourceUrl: `${BASE}/${pdf}`,
        gabaritoUrl: `${BASE}/${key}`,
        attribution: `UERJ ${edition} · ${phase} — prova oficial (vestibular.uerj.br)`,
        expectedAlternatives: 4,
        expectedQuestions: expectedQuestions(edition),
      };
    });
  if (!exams.length) throw new Error(`UERJ ${year}: edição não cadastrada`);
  return {
    listExams: async () => exams,
    async extract(exam) {
      const key = await fetchPdf(exam.gabaritoUrl!, `${exam.externalPrefix}-gabarito.pdf`);
      const answers = parseUerjGabarito(pdfToText(key), year);
      const pdf = await fetchPdf(exam.sourceUrl!, `${exam.externalPrefix}-prova.pdf`);
      const questions = extractUerj(pdf, answers, undefined, year);
      const incompleteFigure = year === 2019 && exam.key === '2' ? 44 : year === 2022 ? 52 : 0;
      for (const question of questions) {
        if (question.number === incompleteFigure && !question.language) {
          question.warnings = [
            ...(question.warnings ?? []),
            'figura sem recorte confiável: rótulos fora da imagem embutida',
          ];
        }
      }
      return questions;
    },
  };
}
