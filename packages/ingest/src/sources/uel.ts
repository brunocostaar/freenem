import type { ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowLine } from '../pdf/flow.js';
import { readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion, EMPHASIS_REFERENCE } from '../pdf/question.js';
import { fetchPdf, fetchText, pdfToText } from './pdf.js';

const EDITIONS = {
  2026: {
    selection: 370,
    activity: 20969,
    ingles: [25, 32, 33, 46, 48],
    espanhol: [31, 32, 33, 37, 38],
  },
  2027: {
    selection: 400,
    activity: 21824,
    ingles: [56, 57, 58, 59, 60],
    espanhol: [56, 57, 58, 59, 60],
  },
};
export const UEL_YEARS = Object.keys(EDITIONS).map(Number);
type Language = 'ingles' | 'espanhol';
type Answer = Letter | '*';
const BASE = 'https://www.cops.uel.br';
const EXPECTED = 60;
const ALT = /^([a-e])\)(?:\s|$)/i;
const PAGE = /^\d+\s*\/\s*\d+$/;
const TABLE_REFERENCE =
  /\b(?:tabelas?|quadros?|gráficos?)\s+(?:a seguir|abaixo|acima|anteriores?)\b/i;
const FORMULA = /[√∈±₀-₉]|\b(?:[A-Z][a-z]?\s+){3,}\([slg]\)|\b\d\s*[×x]\s*10\b/;
const HEADER = /^(?:Vestibular UEL \d{4}|O tema d[ae] |Parte [23]:)/i;
const SOLUTION = /^(?:Alternativa correta|Conteúdo programático)\s*:/i;
const PASSAGE = /\bresponda\s+[àa]s\s+questões\s+(?:de\s+)?(\d{1,2})\s+(?:a|e)\s+(\d{1,2})\b/i;

export function parseUelKey(text: string, year: number, language: Language): Map<number, Answer> {
  const name = language === 'ingles' ? 'INGLESA' : 'ESPANHOLA';
  if (
    !text.includes(`VESTIBULAR UEL ${year}`) ||
    !text.includes(`LÍNGUA ${name}`) ||
    !text.includes('GABARITO OFICIAL DEFINITIVO') ||
    (language === 'ingles' && !/TIPO 1\b/.test(text))
  )
    throw new Error('UEL: gabarito definitivo incompatível com o caderno');
  const result = new Map<number, Answer>();
  for (const [, n, a] of text.matchAll(/^\s*(\d{1,2})[ \t]+([A-E*])[ \t]*$/gm)) {
    if (Number(n) !== result.size + 1) throw new Error('UEL: numeração do gabarito incompatível');
    result.set(Number(n), a as Answer);
  }
  if (result.size !== EXPECTED) throw new Error(`UEL: ${result.size}/${EXPECTED} respostas`);
  return result;
}

export function extractUel(
  file: string,
  key: Map<number, Answer>,
  pages: PdfPage[] = readPdf(file),
  render = true,
): ExtractedQuestion[] {
  if (pages.some((page) => page.lines.some(({ text }) => SOLUTION.test(text))))
    throw new Error('UEL: caderno comentado não pode ser importado');
  const content = pages.filter((page) => page.lines.some((line) => PAGE.test(line.text)));
  const flow = flowLines(content, {
    topMargin: 25,
    bottomMargin: 28,
    columnBands: false,
    splitBefore: ALT,
    isJunk: (line) => HEADER.test(line.text) || PAGE.test(line.text),
  });
  const marker = ({ line }: FlowLine) => {
    const text = line.headText ?? line.text;
    return /^\d{1,2}$/.test(text) &&
      line.size >= 8 &&
      (Math.abs(line.left - 33) <= 1 || Math.abs(line.left - 319) <= 1)
      ? { number: Number(text), rest: line.text.slice(text.length).trim() }
      : null;
  };
  const preambles = new Map<FlowLine, number[]>();
  for (let i = 0; i < flow.length; i++) {
    const first = flow[i]!;
    if (!/^Leia\b/i.test(first.line.text)) continue;
    const text = [
      first,
      ...flow
        .slice(i + 1, i + 3)
        .filter(
          (next) =>
            next.col === first.col &&
            next.line.page === first.line.page &&
            next.line.top - first.line.top <= 32 &&
            !marker(next) &&
            !ALT.test(next.line.text),
        ),
    ]
      .map(({ line }) => line.text)
      .join(' ')
      .replace(/ques-\s+tões/i, 'questões');
    const match = PASSAGE.exec(text);
    if (match) preambles.set(first, [Number(match[1]), Number(match[2])]);
  }
  const raws = assembleQuestions(content, flow, {
    questionStart: marker,
    preambleStart: (f) => preambles.get(f) ?? null,
    accept: (n, last) => n === last + 1 && key.has(n),
  });
  if (raws.length !== key.size) throw new Error(`UEL: ${raws.length}/${key.size} extraídas`);
  const figurePages = new Map(content.map((p) => [p.number, p]));
  return raws.map((raw) => {
    const built = buildQuestion(file, raw, {
      altRe: ALT,
      expectedAlternatives: 5,
      softHyphen: true,
      figures: { images: render ? raw.images : [], pages: figurePages, tiled: true },
    });
    const answer = key.get(raw.number);
    return {
      number: raw.number,
      ...built,
      correctLetter: answer === '*' ? undefined : answer,
      annulled: answer === '*',
      warnings: [
        ...built.warnings,
        ...(built.images.length ? ['figura requer conferência com o caderno'] : []),
        ...(TABLE_REFERENCE.test(built.statement) && !built.images.length
          ? ['quadro/tabela: estrutura não preservada']
          : []),
        ...([built.statement, ...built.alternatives.map(({ text }) => text)].some((text) =>
          FORMULA.test(text),
        )
          ? ['fórmula/símbolos: representação pode estar incompleta']
          : []),
        ...(EMPHASIS_REFERENCE.test(built.statement)
          ? ['destaque tipográfico necessário não preservado']
          : []),
        ...(built.alternatives.some(({ text }) =>
          /\b(?:Leia .{0,80}responda|Adaptado de:|RASCUNHO)\b/i.test(text),
        )
          ? ['texto de referência misturado às alternativas']
          : []),
      ],
    };
  });
}

const fingerprint = (text: string) =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const contentKey = (row: ExtractedQuestion) =>
  [row.statement, ...row.alternatives.map(({ text }) => text)].map(fingerprint).join('|');

function similarContent(a: ExtractedQuestion, b: ExtractedQuestion): boolean {
  const left = a.alternatives.map(({ text }) => fingerprint(text));
  const right = b.alternatives.map(({ text }) => fingerprint(text));
  const sharedChoices = left.filter((text, i) => text.length >= 8 && text === right[i]).length;
  const matchingChoices = left.filter((text, i) => text && text === right[i]).length;
  const leftStem = fingerprint(a.statement);
  const rightStem = fingerprint(b.statement);
  return (
    (leftStem.length >= 30 && leftStem === rightStem) ||
    (matchingChoices >= 4 &&
      leftStem.length >= 90 &&
      leftStem.slice(0, 90) === rightStem.slice(0, 90)) ||
    (sharedChoices >= 3 && leftStem.slice(0, 30) === rightStem.slice(0, 30)) ||
    (sharedChoices === 5 && new Set(left).size === 5 && left.join('').length >= 100)
  );
}

export function joinUelBooklets(
  english: ExtractedQuestion[],
  spanish: ExtractedQuestion[],
  languageNumbers: Record<Language, number[]>,
): ExtractedQuestion[] {
  const variants = (rows: ExtractedQuestion[], language: Language) =>
    rows
      .filter(({ number }) => languageNumbers[language].includes(number))
      .map((q) => ({
        ...q,
        language,
        subject: language === 'ingles' ? 'Inglês' : 'Espanhol',
        externalId: `${language}-${q.number}`,
      }));
  const en = english.filter(({ number }) => !languageNumbers.ingles.includes(number));
  const es = spanish.filter(({ number }) => !languageNumbers.espanhol.includes(number));
  const remaining = new Set(es);
  const common = en.map((q) => {
    const exact = es.filter((candidate) => contentKey(candidate) === contentKey(q));
    const matches = exact.length ? exact : es.filter((candidate) => similarContent(q, candidate));
    if (matches.length !== 1)
      throw new Error(`UEL: correspondência de conteúdo não verificada para a questão ${q.number}`);
    const match = matches[0]!;
    if (!remaining.delete(match))
      throw new Error(`UEL: correspondência repetida para a questão ${q.number}`);
    if (q.annulled !== match.annulled || q.correctLetter !== match.correctLetter)
      throw new Error(
        `UEL: gabaritos divergem nas questões correspondentes ${q.number}/${match.number}`,
      );
    return exact.length
      ? q
      : {
          ...q,
          warnings: [...(q.warnings ?? []), 'conteúdo dos cadernos requer comparação'],
        };
  });
  if (remaining.size) throw new Error('UEL: questões comuns sem correspondência');
  return [...common, ...variants(english, 'ingles'), ...variants(spanish, 'espanhol')];
}

export function uelOriginalPair(links: string[], language: Language) {
  if (links.length !== 8) throw new Error('UEL: links oficiais do tipo 1 não encontrados');
  const offset = language === 'ingles' ? 0 : 4;
  return { proof: links[offset]!, key: links[offset + 3]! };
}

export function uelSource(year: number): Source {
  const edition = EDITIONS[year as keyof typeof EDITIONS];
  if (!edition) throw new Error(`UEL ${year}: edição não cadastrada`);
  const catalog = `${BASE}/v2/ProvasGabaritos/DivulgacaoProvasGabaritos1DiaVestibularDefinitivo/Selecao/${edition.selection}/Atividade/${edition.activity}`;
  return {
    async listExams() {
      return [
        {
          institution: 'uel',
          year,
          label: `UEL ${year} · Conhecimentos Gerais`,
          sourceUrl: catalog,
          phase: 'Conhecimentos Gerais',
          externalPrefix: `uel-${year}`,
          expectedQuestions: 65,
        },
      ];
    },
    async extract() {
      const html = await fetchText(catalog);
      const links = [
        ...html.matchAll(
          /<a\b[^>]*href="(https:\/\/www\.cops\.uel\.br\/v2\/download\.php\?Acesso=[^"]+)"[^>]*>\s*(?:Prova Tipo 1|Gab\. Tipo 1)\s*<\/a>/gi,
        ),
      ].map((match) => match[1]!);
      const read = async (language: Language) => {
        const prefix = `uel-${year}-${language}`;
        const original = uelOriginalPair(links, language);
        const [proof, key] = await Promise.all([
          fetchPdf(original.proof, `${prefix}-prova-original.pdf`),
          fetchPdf(original.key, `${prefix}-gabarito.pdf`),
        ]);
        return extractUel(proof, parseUelKey(pdfToText(key), year, language));
      };
      const [english, spanish] = await Promise.all([read('ingles'), read('espanhol')]);
      return joinUelBooklets(english, spanish, edition);
    },
  };
}
