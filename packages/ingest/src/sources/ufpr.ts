import type { ExamRef, ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowSpec } from '../pdf/flow.js';
import { readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion, EMPHASIS_REFERENCE } from '../pdf/question.js';
import { layoutWarnings, SHARED_INSTRUCTIONS } from './section-warnings.js';
import { fetchPdf, pdfToText } from './pdf.js';

export const UFPR_YEARS = [2023, 2024, 2025, 2026, 2027];
const Q = /^(\*{1,2})?\s*(\d{2})\s*[-–](?:\s+|$)/;
const ALT = /^(?:►\s*)?([A-E])\)(?:\s+|$)/i;
const LANGUAGES = /^(ALEMÃO|ESPANHOL|FRANCÊS|INGLÊS|ITALIANO|JAPONÊS|POLONÊS)$/;
const ANNULMENT = /^(\*{1,2})\s*Questão anulada\b/i;
const EXTERNAL_LITERATURE =
  /\b(?:leitura integral|integr(?:al)?idade d[ao]s? (?:(?:duas|duas das) )?(?:livros?|obras?)|histórias envolvendo .{1,80}personagens mencionad[oa]s na abertura|considere as seguintes afirmativas:\s*1\. A obra\b|questão .{1,40} nos dois livros|podemos acompanhar a trajetória de personagens|o conto de .{1,60} tem como pano de fundo)/i;
const EXTERNAL_PHILOSOPHY =
  /^Com a narrativa d[ao] .{1,40}, ao final (?:d[ao]|de) .{1,40}, .{1,40}:$/i;
const SUBJECTS = new Map([
  ['MATEMÁTICA', 'Matemática'],
  ['FÍSICA', 'Física'],
  ['QUÍMICA', 'Química'],
  ['BIOLOGIA', 'Biologia'],
  ['GEOGRAFIA', 'Geografia'],
  ['HISTÓRIA', 'História'],
  ['LÍNGUA PORTUGUESA', 'Português'],
  ['LITERATURA', 'Literatura'],
  ['LITERATURA BRASILEIRA', 'Literatura'],
  ['FILOSOFIA', 'Filosofia'],
  ['SOCIOLOGIA', 'Sociologia'],
]);
type Section = 'common' | 'ingles' | 'espanhol';
const sectionOf = (heading: string): Section | null =>
  heading === 'INGLÊS' ? 'ingles' : heading === 'ESPANHOL' ? 'espanhol' : null;
type Key = Map<Section, Map<number, Letter | 'ANULADA'>>;

const legacyFormat = { lastCommon: 82, last: 90, alternatives: 5 };
const currentFormat = { lastCommon: 73, last: 80, alternatives: 4 };

export function parseUfprGabarito(text: string, format = legacyFormat): Key {
  const key: Key = new Map([
    ['common', new Map()],
    ['ingles', new Map()],
    ['espanhol', new Map()],
  ]);
  let section: Section | null = 'common';
  let number: number | undefined;
  const lines = text.split(/[\r\n\f]+/).map((line) => line.trim());
  const annulmentMarks = new Set(lines.flatMap((line) => ANNULMENT.exec(line)?.[1] ?? []));
  for (const line of lines) {
    if (LANGUAGES.test(line)) {
      section = sectionOf(line);
      number = undefined;
    }
    if (!section) continue;
    const bucket = key.get(section)!;
    const marker = Q.exec(line);
    if (marker) {
      number = Number(marker[2]);
      if (marker[1] && annulmentMarks.has(marker[1])) bucket.set(number, 'ANULADA');
    }
    const answer = /(?:^|\s)►\s*([A-E])\)/i.exec(line);
    if (number === undefined || !answer) continue;
    if (bucket.has(number)) throw new Error(`UFPR: resposta repetida para ${section}/${number}`);
    if (format.alternatives === 4 && answer[1]!.toUpperCase() === 'E')
      throw new Error(`UFPR: resposta inválida para ${section}/${number}`);
    bucket.set(number, answer[1]!.toUpperCase() as Letter);
  }
  for (const [section, bucket] of key) {
    const first = section === 'common' ? 1 : format.lastCommon + 1;
    const last = section === 'common' ? format.lastCommon : format.last;
    if (
      bucket.size !== last - first + 1 ||
      Array.from({ length: last - first + 1 }, (_, i) => first + i).some((n) => !bucket.has(n))
    )
      throw new Error(`UFPR: gabarito definitivo incompleto (${section})`);
  }
  return key;
}

const passageRange = (text: string): number[] | null => {
  const match =
    /(?:referência para as questões|com base n[oa]s? textos?.*?responda as questões|refers to questions|reference to questions|referencia para las (?:preguntas|cuestiones))\s+(\d{1,2}(?:(?:\s*,\s*|\s+(?:a|e|to|and|y)\s+)\d{1,2})+)\b/i.exec(
      text,
    );
  return match?.[1]?.match(/\d+/g)?.map(Number) ?? null;
};

const spec: FlowSpec = {
  questionStart({ line }) {
    const marker = Q.exec(line.text);
    return marker && (line.headBold ?? line.bold)
      ? { number: Number(marker[2]), rest: line.text.slice(marker[0].length).trim() }
      : null;
  },
};

export function extractUfpr(
  file: string,
  key: Key,
  pages: PdfPage[] = readPdf(file),
  format = legacyFormat,
): ExtractedQuestion[] {
  const groups = new Map<Section, PdfPage[]>([
    ['common', []],
    ['ingles', []],
    ['espanhol', []],
  ]);
  let current: Section | null = 'common';
  for (const page of pages.slice(2)) {
    const headings = page.lines
      .filter((line) => line.bold && LANGUAGES.test(line.text))
      .sort((a, b) => a.top - b.top);
    let top = 0;
    const add = (bottom: number) => {
      if (!current || bottom <= top) return;
      const lines = page.lines.filter((line) => line.top >= top && line.top < bottom);
      const images = page.images.filter((image) => image.top >= top && image.top < bottom);
      if (lines.length || images.length) groups.get(current)!.push({ ...page, lines, images });
    };
    for (const heading of headings) {
      add(heading.top);
      current = sectionOf(heading.text);
      top = heading.top;
    }
    add(page.height);
  }
  const out: ExtractedQuestion[] = [];
  for (const [section, pages] of groups) {
    const flows = flowLines(pages, {
      singleColumn: true,
      topMargin: 25,
      bottomMargin: 16,
      splitBefore: ALT,
      altMarker: ALT,
      isJunk: (line) =>
        /^\*+\s*Questão (?:anulada|com resposta alterada)\b/i.test(line.text) ||
        LANGUAGES.test(line.text) ||
        /^\d+\s*\/\s*\d+$/.test(line.text),
    });
    let subject: string | undefined;
    let readingInstructions = false;
    let hasInstructions = false;
    const needsInstructions = new Set<number>();
    const subjects = new Map<number, string>();
    const body = flows.filter((flow) => {
      const heading = SUBJECTS.get(flow.line.text);
      if (heading) {
        subject = heading;
        readingInstructions = false;
        hasInstructions = false;
        return false;
      }
      const marker = spec.questionStart(flow);
      if (marker) {
        readingInstructions = false;
        if (subject) subjects.set(marker.number, subject);
        if (hasInstructions) needsInstructions.add(marker.number);
      } else if (subject && SHARED_INSTRUCTIONS.test(flow.line.text)) {
        readingInstructions = true;
        hasInstructions = true;
      }
      return !readingInstructions;
    });
    const answers = key.get(section)!;
    const passages = new Map(
      body.flatMap((flow, i) => {
        const { line } = flow;
        const next = body[i + 1]?.line;
        const text =
          /(?:referência para|referencia para las)\s*$/i.test(line.text) &&
          next?.page === line.page &&
          Math.abs(next.left - line.left) < 8 &&
          next.top - line.top <= line.height * 1.5
            ? `${line.text} ${next.text}`
            : line.text;
        const range = passageRange(text);
        return range?.every((n) => answers.has(n)) ? [[flow, range] as const] : [];
      }),
    );
    const raws = assembleQuestions(pages, body, {
      ...spec,
      preambleStart: (flow) => passages.get(flow) ?? null,
      accept: (number, previous) =>
        answers.has(number) &&
        number === (previous || (section === 'common' ? 0 : format.lastCommon)) + 1,
    });
    if (raws.length !== answers.size || raws.some(({ number }) => !answers.has(number))) {
      throw new Error(`UFPR: extraídas ${raws.length}/${answers.size} questões (${section})`);
    }
    const figurePages = new Map(pages.map((page) => [page.number, page]));
    for (const raw of raws) {
      const built = buildQuestion(file, raw, {
        altRe: ALT,
        expectedAlternatives: format.alternatives,
        softHyphen: true,
        figures: { images: raw.images, pages: figurePages, tiled: true },
      });
      const answer = answers.get(raw.number);
      const text = [built.statement, ...built.alternatives.map((a) => a.text)].join('\n');
      const unverifiedGlyph =
        /[\p{Co}\uFFFD\u{1D400}-\u{1D7FF}]/u.test(text) ||
        (format === currentFormat && /\b(?:CO|O) [₂2]\b/u.test(text));
      const subject = subjects.get(raw.number);
      const normalizedStatement = built.statement.replace(/\s+/g, ' ');
      const outsideReading =
        (subject === 'Literatura' && EXTERNAL_LITERATURE.test(normalizedStatement)) ||
        (subject === 'Filosofia' && EXTERNAL_PHILOSOPHY.test(normalizedStatement));
      const lostEmphasis =
        format === currentFormat &&
        [built.statement, ...built.alternatives.map(({ text }) => text)].some((text) =>
          EMPHASIS_REFERENCE.test(text),
        );
      out.push({
        number: raw.number,
        externalId: section === 'espanhol' ? `es-${raw.number}` : undefined,
        correctLetter: answer !== 'ANULADA' ? answer : undefined,
        annulled: answer === 'ANULADA',
        language: section === 'common' ? undefined : section,
        subject,
        statement: built.statement,
        alternatives: built.alternatives,
        images: built.images,
        warnings: [
          ...built.warnings,
          ...layoutWarnings(built),
          ...(needsInstructions.has(raw.number)
            ? ['ordem de leitura: instruções da disciplina não preservadas']
            : []),
          ...(unverifiedGlyph ? ['fórmula/símbolos: glifos não verificados'] : []),
          ...(outsideReading ? ['obra de referência fora do caderno'] : []),
          ...(lostEmphasis ? ['destaque tipográfico necessário não preservado'] : []),
        ],
      });
    }
  }
  return out;
}

export function ufprSource(year: number): Source {
  if (!UFPR_YEARS.includes(year)) throw new Error(`UFPR ${year}: edição não cadastrada`);
  const format = year === 2027 ? currentFormat : legacyFormat;
  const file = year === 2027 ? 'geral.pdf' : 'Geral.pdf';
  const url = `https://servicos.nc.ufpr.br/documentos/ps${year}/provas/${year <= 2024 ? '' : 'definitivo/'}${file}`;
  const exam: ExamRef = {
    institution: 'ufpr',
    year,
    label: `UFPR ${year} · 1ª fase`,
    phase: '1ª fase',
    externalPrefix: `ufpr-${year}-1f`,
    sourceUrl: url,
    gabaritoUrl: url,
    attribution: `UFPR ${year} · 1ª fase — prova oficial com gabarito definitivo (nc.ufpr.br)`,
    expectedQuestions: 2 * format.last - format.lastCommon,
    expectedAlternatives: format.alternatives,
  };
  return {
    listExams: async () => [exam],
    async extract() {
      const pdf = await fetchPdf(url, `ufpr-${year}-definitivo.pdf`);
      return extractUfpr(pdf, parseUfprGabarito(pdfToText(pdf), format), undefined, format);
    },
  };
}
