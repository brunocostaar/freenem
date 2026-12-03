import type { ExamRef, ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowLine } from '../pdf/flow.js';
import { readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion, EMPHASIS_REFERENCE } from '../pdf/question.js';
import { layoutWarnings } from './section-warnings.js';
import { fetchPdf, pdfToText } from './pdf.js';

const BASE = 'https://www.cev.uece.br/wp-content/uploads/';
const EDITIONS = [
  [
    2024,
    1,
    '2023/11/vtb20241f1g1.pdf',
    '2023/12/Comunicado-237-2023-Gabarito-Definitivo-Vest-1a-Fase-20241.pdf',
  ],
  [
    2024,
    2,
    '2024/04/vtb2024f1gab1.pdf',
    '2024/05/Comunicado-49.2024-Resultado-Definitivo-dos-Recursos-Prova-1a-Fase-do-Vestibular-2024.2.pdf',
  ],
  [2025, 1, '2024/11/20251f1gab1.pdf', '2024/12/comunicado1532024cevuece.pdf'],
  [2025, 2, '2025/04/v20252f1.g1.pdf', '2025/05/comunicado95.2025cev.pdf'],
  [2026, 1, '2025/10/vtb20261f1g1.pdf', '2025/10/comunicado1902025cev.pdf'],
] as const;
export const UECE_YEARS = [...new Set(EDITIONS.map(([year]) => year))];

const LANGUAGES = ['ESPANHOLA', 'FRANCESA', 'INGLESA'] as const;
type Language = (typeof LANGUAGES)[number];
type Answer = Letter | 'X';
type Key = Map<number, Answer>;
const LANGUAGE_HEADER = /^L[ÍI]NGUA\s+(ESPANHOLA|FRANCESA|INGLESA)$/i;
const KEY_HEADER =
  /^L[ÍI]NGUA\s+(ESPANHOLA|FRANCESA|INGLESA)\s*[-–—]\s*GABARITO\s+(?:DEFINITIVO\s+)?([1-4])\b/i;
const BOOKLET_HEADER = /^GABARITO\s+([1-4])$/i;
const COMMON = 77;
const LAST = 85;
const TOTAL = COMMON + LANGUAGES.length * (LAST - COMMON);
const ALT = /^([A-D])\)(?:\s|$)/;
const QUESTION = /^(\d{2})\.\s+/;
const PORTUGUESE_TEXT = /^TEXTO\s+(?:\d+|[IVX]+)$/i;
const CHEMISTRY_DATA = /^DADOS QUE PODEM SER USADOS NESTA PROVA$/i;
const SUBJECTS = [
  [12, 'Português'],
  [22, 'Matemática'],
  [30, 'História'],
  [38, 'Geografia'],
  [46, 'Física'],
  [54, 'Química'],
  [62, 'Biologia'],
  [67, 'Educação Física'],
  [72, 'Filosofia'],
  [77, 'Sociologia'],
] as const;
const SUBJECT_HEADER =
  /^(?:PROVA [IVX]+\s*[-–—]\s*)?(?:LÍNGUA (?:PORTUGUESA|ESTRANGEIRA)|MATEMÁTICA|HISTÓRIA|GEOGRAFIA|FÍSICA|QUÍMICA|BIOLOGIA|EDUCAÇÃO FÍSICA|FILOSOFIA|SOCIOLOGIA)$/i;

export function parseUeceGabarito(
  text: string,
  edition: string,
  booklet: number,
): Record<Language, Key> {
  const normalized = text.normalize('NFC').toUpperCase();
  if (
    !normalized.includes('GABARITO OFICIAL DEFINITIVO') &&
    !normalized.includes('GABARITOS OFICIAIS DEFINITIVOS')
  ) {
    throw new Error('UECE: esperado gabarito definitivo');
  }
  if (!normalized.split('\f', 1)[0]!.includes(`VESTIBULAR ${edition} DA UECE`)) {
    throw new Error(`UECE: gabarito incompatível com a edição ${edition}`);
  }
  const keys = {
    ESPANHOLA: new Map<number, Answer>(),
    FRANCESA: new Map<number, Answer>(),
    INGLESA: new Map<number, Answer>(),
  };
  const annex = normalized
    .split('\f')
    .find(
      (page) =>
        page.includes(`VESTIBULAR ${edition} DA UECE`) &&
        page.includes('GABARITOS OFICIAIS DEFINITIVOS') &&
        /QUESTÃO\s+DISCIPLINA\s+GAB\.\s*1\s+GAB\.\s*2\s+GAB\.\s*3\s+GAB\.\s*4/.test(page),
    );
  if (annex) {
    const disciplines = [
      ...SUBJECTS.map(([, subject]) =>
        subject === 'Português' ? 'LÍNGUA PORTUGUESA' : subject.toUpperCase(),
      ),
      ...LANGUAGES.map((language) => `LÍNGUA ${language}`),
    ].join('|');
    const row = new RegExp(
      `\\b(\\d{1,2}) +(${disciplines}) +([A-DX]) +([A-DX]) +([A-DX]) +([A-DX])(?=\\s|$)`,
      'g',
    );
    for (const match of annex.matchAll(row)) {
      const number = Number(match[1]);
      const discipline = match[2]!;
      const answer = match[2 + booklet] as Answer | undefined;
      const language = LANGUAGES.find((name) => discipline === `LÍNGUA ${name}`);
      const subject = SUBJECTS.find(([end]) => number <= end)?.[1];
      if (
        !answer ||
        number < 1 ||
        number > LAST ||
        (number <= COMMON
          ? language ||
            discipline !== (subject === 'Português' ? 'LÍNGUA PORTUGUESA' : subject?.toUpperCase())
          : !language)
      )
        throw new Error('UECE: numeração ou disciplina incompatível no anexo');
      for (const name of language ? [language] : LANGUAGES) {
        const key = keys[name];
        if (key.has(number)) throw new Error('UECE: resposta duplicada no anexo');
        key.set(number, answer);
      }
    }
  }
  const lines = normalized
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  let currentLanguage: Language | undefined;
  for (let i = 0; !annex && i < lines.length; i++) {
    const line = lines[i]!;
    const combined = KEY_HEADER.exec(line);
    const language = LANGUAGE_HEADER.exec(line);
    if (language) currentLanguage = language[1] as Language;
    const selectedLanguage = (combined?.[1] as Language | undefined) ?? currentLanguage;
    const selectedBooklet = combined?.[2] ?? BOOKLET_HEADER.exec(line)?.[1];
    if (!selectedLanguage || Number(selectedBooklet) !== booklet) continue;
    const key = keys[selectedLanguage];
    if (key.size) throw new Error('UECE: tabela de idioma duplicada');
    for (let offset = 0; offset < LAST; offset += 30) {
      const numbers = lines[++i]?.split(/\s+/) ?? [];
      const answers = lines[++i]?.split(/\s+/) ?? [];
      if (
        numbers.length !== Math.min(30, LAST - offset) ||
        answers.length !== numbers.length ||
        numbers.some(
          (number, j) =>
            !/^\d{1,2}\*?$/.test(number) || Number(number.replace(/\*$/, '')) !== offset + j + 1,
        ) ||
        answers.some((answer) => !/^[A-DX]$/.test(answer))
      ) {
        throw new Error('UECE: numeração ou respostas do gabarito incompatíveis');
      }
      answers.forEach((answer, j) => key.set(offset + j + 1, answer as Answer));
    }
  }
  for (const language of LANGUAGES) {
    const key = keys[language];
    if (key.size !== LAST) throw new Error(`UECE: gabarito ${language} incompleto`);
    for (let n = 1; n <= COMMON; n++) {
      if (key.get(n) !== keys.ESPANHOLA.get(n)) {
        throw new Error(`UECE: gabaritos discordam na questão comum ${n}`);
      }
    }
  }
  return keys;
}

export function extractUece(
  file: string,
  keys: Record<Language, Key>,
  edition: string,
  booklet: number,
  pages: PdfPage[] = readPdf(file),
): ExtractedQuestion[] {
  const header = pages
    .slice(0, 2)
    .flatMap((page) => page.lines.map((line) => line.text))
    .join(' ');
  const footer = new RegExp(
    `^O N[ÚU]MERO DO GABARITO DESTE CADERNO DE PROVA [ÉE] ${booklet}\\.`,
    'i',
  );
  const identifiedBooklet =
    new RegExp(`N[ÚU]MERO DO GABARITO:\\s*${booklet}\\b`, 'i').test(header) ||
    pages.slice(2).some((page) => page.lines.some((line) => footer.test(line.text)));
  if (
    !new RegExp(`VESTIBULAR\\s+${edition.replace('.', '\\.')}\\b`, 'i').test(header) ||
    !identifiedBooklet
  ) {
    throw new Error(`UECE: prova incompatível com edição ${edition}, gabarito ${booklet}`);
  }
  const content = pages.slice(2);
  const flows = flowLines(content, {
    topMargin: 58,
    bottomMargin: 36,
    columnBands: false,
    splitBefore: ALT,
    isJunk: (line, page) =>
      /^(?:O N[ÚU]MERO DO GABARITO DESTE CADERNO|P[ÁA]GINA\s+\d+)/i.test(line.text) ||
      (line.top > page.height * 0.9 && /^P[ÁA]GINA$/i.test(line.text)) ||
      /^R\s*A\s*S\s*C\s*U\s*N\s*H\s*O$/i.test(line.text) ||
      (line.top > 760 && /^\d+$/.test(line.text)),
  });
  const sections: Record<'common' | Language, FlowLine[]> = {
    common: [],
    ESPANHOLA: [],
    FRANCESA: [],
    INGLESA: [],
  };
  let section: keyof typeof sections = 'common';
  let closedCommon = false;
  for (const flow of flows) {
    const text = flow.line.text;
    const heading = LANGUAGE_HEADER.exec(text);
    if (heading) {
      const next = heading[1]!.toUpperCase() as Language;
      if (sections[next].length) throw new Error(`UECE: seção ${next} duplicada`);
      section = next;
      sections[next].push(flow);
    } else if (/^LÍNGUA ESTRANGEIRA$/i.test(text)) {
      closedCommon = true;
    } else if (!SUBJECT_HEADER.test(text) && (section !== 'common' || !closedCommon)) {
      sections[section].push(flow);
    }
  }

  const pageMap = new Map(content.map((page) => [page.number, page]));
  const all: ExtractedQuestion[] = [];
  for (const lang of ['common', ...LANGUAGES] as const) {
    const common = lang === 'common';
    const first = common ? 1 : COMMON + 1;
    const last = common ? COMMON : LAST;
    const flow = sections[lang];
    const marker = ({ line }: FlowLine) => {
      const match = QUESTION.exec(line.text);
      return match &&
        (!line.headText || /^\d{2}\.(?:\s|$)/.test(line.headText.trim()) || line.headBold)
        ? { number: Number(match[1]), rest: line.text.slice(match[0].length) }
        : null;
    };
    const contextRanges = new Map<FlowLine, number[]>();
    let previous = first - 1;
    let passage: FlowLine | undefined;
    for (const line of flow) {
      if (
        common
          ? previous < 12 && PORTUGUESE_TEXT.test(line.line.text)
          : LANGUAGE_HEADER.test(line.line.text)
      ) {
        if (passage) {
          const range = contextRanges.get(passage)!;
          range[1] = Math.min(range[1]!, previous);
        }
        passage = line;
        contextRanges.set(line, [previous + 1, common ? 12 : LAST]);
      }
      if (common && previous === 46 && CHEMISTRY_DATA.test(line.line.text)) {
        contextRanges.set(line, [47, 54]);
      }
      if (marker(line)?.number === previous + 1) previous++;
    }
    const raws = assembleQuestions(
      content,
      flow,
      {
        questionStart: marker,
        accept: (next, prior) => next === (prior || first - 1) + 1 && next <= last,
        preambleStart: (line) => contextRanges.get(line) ?? null,
      },
      flows,
    );
    if (raws.length !== last - first + 1) {
      throw new Error(
        `UECE: seção ${lang} incompleta, ${raws.length}/${last - first + 1} extraídas`,
      );
    }
    for (const raw of raws) {
      const key = keys[common ? 'ESPANHOLA' : lang];
      const answer = key.get(raw.number);
      const built = buildQuestion(file, raw, {
        altRe: ALT,
        expectedAlternatives: 4,
        softHyphen: true,
        figures: { images: raw.images, pages: pageMap, tiled: true },
      });
      const subject = common
        ? SUBJECTS.find(([end]) => raw.number <= end)?.[1]
        : { ESPANHOLA: 'Espanhol', FRANCESA: 'Francês', INGLESA: 'Inglês' }[lang];
      all.push({
        number: raw.number,
        ...built,
        correctLetter: answer === 'X' ? undefined : answer,
        annulled: answer === 'X',
        externalId: common ? undefined : `${lang.toLowerCase()}-${raw.number}`,
        subject,
        warnings: [
          ...built.warnings,
          ...layoutWarnings(built),
          ...(EMPHASIS_REFERENCE.test(built.statement)
            ? ['destaque tipográfico necessário não preservado']
            : []),
          ...((!common || raw.number <= 12) && !raw.context.length
            ? ['texto de referência não encontrado']
            : []),
          ...(lang === 'FRANCESA' ? ['classificação de francês ainda indisponível'] : []),
        ],
      });
    }
  }
  return all;
}

export function ueceSource(year: number): Source {
  return {
    async listExams(): Promise<ExamRef[]> {
      return EDITIONS.filter(([examYear]) => examYear === year).map(([, session, proof, key]) => ({
        institution: 'uece',
        year,
        label: `UECE ${year}.${session} · 1ª fase`,
        key: String(session),
        phase: '1ª fase',
        externalPrefix: `uece-${year}-${session}`,
        sourceUrl: BASE + proof,
        gabaritoUrl: BASE + key,
        expectedAlternatives: 4,
        expectedQuestions: TOTAL,
      }));
    },
    async extract(exam) {
      const [proof, key] = await Promise.all([
        fetchPdf(exam.sourceUrl!, `${exam.externalPrefix}-prova.pdf`),
        fetchPdf(exam.gabaritoUrl!, `${exam.externalPrefix}-gabarito.pdf`),
      ]);
      const edition = `${exam.year}.${exam.key}`;
      return extractUece(proof, parseUeceGabarito(pdfToText(key), edition, 1), edition, 1);
    },
  };
}
