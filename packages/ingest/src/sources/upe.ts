import type { ExamRef, ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowLine } from '../pdf/flow.js';
import { readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion, EMPHASIS_REFERENCE } from '../pdf/question.js';
import { fetchPdf, pdfToText } from './pdf.js';

const BASE = 'https://processodeingresso.upe.pe.gov.br';
const EDITIONS = [
  [
    2023,
    '/processo2023/arquivos/ssa3/',
    'CADERNO-DE-PROVAS-SSA3-1DIA.pdf',
    'GABARITO-DEFINITIVO-SSA3-1-DIA-2023.pdf',
    'CADERNO-DE-PROVAS-SSA3-2DIA.pdf',
    'GABARITO-DEFINITIVO-SSA3-2-DIA-2023.pdf',
  ],
  [
    2024,
    '/processo2024/arquivos/ssa3/',
    'CADERNO-DE-PROVAS-SSA3-1-DIA.pdf',
    'GABARITO-DEFINITIVO-3-FASE-1DIA-2024.pdf',
    'CADERNO-DE-PROVAS-SSA3-2-DIA.pdf',
    'SSA3-GABARITO-DEFINITIVO-SSA3-2-DIA-2024.pdf',
  ],
  [
    2025,
    '/processo2025/arquivos/ssa3_2025/',
    null,
    null,
    'CADERNO_DE_PROVAS_-_SSA_3_2025_-_2_DIA_20241124.pdf',
    'GABARITO_DEFINITIVO_-_SSA_3_2_DIA_-_2025_20241211.pdf',
  ],
  [
    2026,
    '/arquivos/ssa3_2026/',
    '202511240834_-_CADERNO_DE_PROVAS_SSA_3_-_1_DIA.pdf',
    '202512121831_-_GABARITO_DEFINITIVO_-_SSA_3_1_DIA.pdf',
    '202511301455_-_CADERNO_DE_PROVAS_SSA_3_-_2_DIA.pdf',
    '202512121830_-_GABARITO_DEFINITIVO_-_SSA_3_-_2_DIA.pdf',
  ],
  [
    2027,
    '/arquivos/ssa3_2027/',
    '20261101_-_CADERNO_SSA_3_-_1_DIA.pdf',
    '20261110_-_Gabarito_Definitivo_-_SSA-3_2027_Dia_1.pdf',
    '20261102_-_CADERNO_SSA_3_-_2_DIA.pdf',
    '20261110_-_Gabarito_Definitivo_-_SSA-3_2027_Dia_2.pdf',
  ],
] as const;
export const UPE_YEARS = EDITIONS.map(([year]) => year);
type Day = 1 | 2;
type Language = 'ingles' | 'espanhol';
type Answer = Letter | 'annulled' | 'multiple';
type Key = Record<'common' | Language, Map<number, Answer>>;
const layout = (year: number, day: Day) => ({
  last: day === 1 ? (year < 2025 ? 42 : 45) : year < 2025 ? 58 : 50,
  firstLanguage: year < 2025 ? 25 : 18,
  lastLanguage: year < 2025 ? 34 : 23,
});
const ALT = /^([a-e])\)(?:\s|$)/i;
const NUMBER = /^(\d{1,2})\s*\.{1,2}(?!\d)\s*/;
const ANSWER = '(?:[A-E] +ANULAD[AO]|ANULAD[AO]|NULA|[A-E]{1,5})';
const SECTION =
  /^(?:LÍNGUA PORTUGUESA|MATEMÁTICA(?: E SUAS TECNOLOGIAS)?|FILOSOFIA|BIOLOGIA|QUÍMICA|FÍSICA|HISTÓRIA|GEOGRAFIA|SOCIOLOGIA|CIÊNCIAS DA NATUREZA E SUAS TECNOLOGIAS|CIÊNCIAS HUMANAS E SOCIAIS APLICADAS(?: E SUAS TECNOLOGIAS)?|LINGUAGENS(?: E SUAS TECNOLOGIAS)?)$/;
const DISCIPLINES = new Map([
  ['LÍNGUA PORTUGUESA', 'Português'],
  ['MATEMÁTICA', 'Matemática'],
  ['MATEMÁTICA E SUAS TECNOLOGIAS', 'Matemática'],
  ['FILOSOFIA', 'Filosofia'],
  ['BIOLOGIA', 'Biologia'],
  ['QUÍMICA', 'Química'],
  ['FÍSICA', 'Física'],
  ['HISTÓRIA', 'História'],
  ['GEOGRAFIA', 'Geografia'],
  ['SOCIOLOGIA', 'Sociologia'],
]);

export function parseUpeKey(text: string, year: number, day: Day): Key {
  if (
    !/GABARITO\s+DEFINITIVO/i.test(text) ||
    !/3ª\s+FASE/i.test(text) ||
    !new RegExp(`\\b${day}[º°]\\s+DIA`, 'i').test(text) ||
    (year < 2027 && !new RegExp(`3ª\\s+FASE\\s*-\\s*${year}\\b`, 'i').test(text))
  )
    throw new Error(`UPE: gabarito incompatível com ${year}, dia ${day}`);

  const { last, firstLanguage, lastLanguage } = layout(year, day);
  const key: Key = { common: new Map(), ingles: new Map(), espanhol: new Map() };
  const pair = new RegExp(`(?<!\\S)(\\d{1,2}) +(${ANSWER})(?!\\S)`, 'g');
  const languagePair = new RegExp(`^\\s*(\\d{1,2}) +(${ANSWER}) +(${ANSWER})(?!\\S)`);
  const put = (section: keyof Key, number: number, token: string) => {
    if (key[section].has(number)) throw new Error(`UPE: resposta repetida ${section} ${number}`);
    const value = /^[A-E]$/.test(token)
      ? (token as Letter)
      : /^[A-E]{2,5}$/.test(token)
        ? 'multiple'
        : 'annulled';
    key[section].set(number, value);
  };
  let spanish = false;
  for (const line of text.split('\n')) {
    if (year < 2025 && day === 1 && /^\s*ESPANHOL\b/.test(line)) spanish = true;
    const languageColumns = year >= 2025 && day === 1 ? languagePair.exec(line) : null;
    if (
      languageColumns &&
      Number(languageColumns[1]) >= firstLanguage &&
      Number(languageColumns[1]) <= lastLanguage
    ) {
      const number = Number(languageColumns[1]);
      put('ingles', number, languageColumns[2]!);
      put('espanhol', number, languageColumns[3]!);
    }
    for (const match of line.matchAll(pair)) {
      const number = Number(match[1]);
      if (day === 1 && number >= firstLanguage && number <= lastLanguage) {
        if (year < 2025) put(spanish ? 'espanhol' : 'ingles', number, match[2]!);
      } else put('common', number, match[2]!);
    }
  }
  for (let n = 1; n <= last; n++) {
    const variants = day === 1 && n >= firstLanguage && n <= lastLanguage;
    if (variants ? !key.ingles.has(n) || !key.espanhol.has(n) : !key.common.has(n))
      throw new Error(`UPE: gabarito sem resposta para ${n}`);
  }
  if (
    key.common.size + key.ingles.size + key.espanhol.size !==
    last + (day === 1 ? lastLanguage - firstLanguage + 1 : 0)
  )
    throw new Error('UPE: numeração do gabarito incompatível');
  return key;
}

const SPANISH = /^(?:ESPANHOL|Questões de \d+ a \d+ \(Opção Espanhol\))$/i;
const ENGLISH =
  /^(?:(?:INGLÊS|Questões de \d+ a \d+ \(Opção Inglês\))$|As questões de 18 a 23 avaliam o conhecimento de língua estrangeira)/i;
const CONTEXT =
  /^(?:(?:Leia |Considere )?(?:o[s]? )?(?:Textos?|Dados|Información|Observe a[s]? (?:figuras?|imagens?)|Utilize as informações a seguir|O enunciado a seguir refere-se às).{0,95}?(?:quest(?:ões|ion(?:es|s))|itens))\s*(?:de\s+)?(\d+(?:\s*(?:,|e|y|and|a|até)\s*\d+)*)\b/i;
const NUMBERED_TEXT = /^(?:Textos?|Texts?|Texto-base|Texto verbal)\s+(\d+)\s*[:.–-]?\s*$/i;
const NUMBERED_CONTEXT =
  /^(?:Textos?|Texts?)\s+(\d+)\s*\((?:for question|para [ao]s? quest(?:ão|ões))\s+(\d+[^)]*)\)$/i;
const TEXT_MIXED_IN_CHOICE =
  /\b(?:Disponível em:|Acesso em:|Source:|Accessed on:|Fuente:|Acceso en:|Vol\s+\d+\..*\bEd\.|(?:Vamos|Conti\w+|Leia, então|Sobre esse aspecto).{0,70}\bTexto\s+\d+|Text(?:o)?\s+\d+\s*\(for question|RASCUNHO\b|Dados:\s*(?:Considere|valor da))/i;
const FLATTENED_FORMULA =
  /\b\d+\s*[x×]\s*10\s*[−-]\s*\d|\b[a-z]\s+[2-9]\s*[/)]|\(\s*\)\s*=|\(\s*,\s*\d|\b(?:Adote|Considere(?:\s+e)?|de comprimento|abscissa|variável|imagem de)\s+(?:[.,?]|=\s*\d)/i;
const DISPLACED_CONTEXT =
  /(?:refere-se às questões|com base nesses dados, responda aos itens)\s+(\d+(?:\s*(?:,|e)\s*\d+)+)\b/i;
const TABLE_REFERENCE =
  /\b(?:(?:quadros?|tabelas?)\s+(?:a seguir|abaixo|acima|anteriores?)|(?:n[oa]s?|pel[oa]s?)\s+(?:quadros?|tabelas?))\b/i;

export function extractUpe(
  file: string,
  key: Key,
  year: number,
  day: Day,
  pages: PdfPage[] = readPdf(file),
): ExtractedQuestion[] {
  const { last, firstLanguage, lastLanguage } = layout(year, day);
  const headers = pages[1]?.lines.map((line) => line.text).join(' ') ?? '';
  if (
    !/SSA\s*[–-]\s*3ª FASE/i.test(headers) ||
    !new RegExp(`\\b${day}[º°]\\s+DIA`, 'i').test(headers)
  )
    throw new Error(`UPE: caderno incompatível com o dia ${day}`);
  const content = pages.slice(day === 1 ? 4 : 1, -1);
  const widths = new Map(content.map((page) => [page.number, page.width]));
  const flow = flowLines(content, {
    singleColumn: true,
    topMargin: 34,
    bottomMargin: 33,
    splitBefore: ALT,
    isJunk: (line, page) =>
      (line.top < 50 && /^(?:SSA(?:\s*[–-]?\s*3ª FASE)?|3ª FASE\b)/i.test(line.text)) ||
      /^[12][º°]\s+DIA$|^Questões de \d+ a \d+$|^R\s*A\s*S\s*C\s*U\s*N\s*H\s*O$/i.test(line.text) ||
      (line.top > page.height - 75 && /^\d+$/.test(line.text) && line.left > page.width * 0.8),
  });
  const subjects = new Map<FlowLine, string>();
  let subject: string | undefined;
  for (const entry of flow) {
    const { text } = entry.line;
    if (SECTION.test(text) || ENGLISH.test(text) || SPANISH.test(text)) {
      subject = DISCIPLINES.get(text);
    } else if (subject) {
      subjects.set(entry, subject);
    }
  }
  const body = flow.filter(({ line }) => !SECTION.test(line.text));
  const first = body.findIndex(({ line }) => ENGLISH.test(line.text));
  const second = body.findIndex(({ line }) => SPANISH.test(line.text));
  if (day === 1 && (first < 0 || second <= first))
    throw new Error('UPE: seções de idiomas não encontradas');
  const marker = ({ line }: FlowLine) => {
    const match = NUMBER.exec(line.text);
    if (!match) return null;
    const rest = line.text.slice(match[0].length);
    const repeated = NUMBER.exec(rest);
    const duplicate = repeated?.[1] === match[1];
    return line.left < widths.get(line.page)! / 2 || duplicate
      ? { number: Number(match[1]), rest: duplicate ? rest.slice(repeated![0].length) : rest }
      : null;
  };
  const after =
    day === 1
      ? body.findIndex((line, i) => i > second && marker(line)?.number === lastLanguage + 1)
      : -1;
  if (day === 1 && after < 0) throw new Error('UPE: fim da seção de espanhol não encontrado');
  const runs =
    day === 1
      ? [
          { lines: body.slice(0, first), from: 1, to: firstLanguage - 1 },
          {
            lines: body.slice(first + 1, second),
            from: firstLanguage,
            to: lastLanguage,
            language: 'ingles' as const,
          },
          {
            lines: body.slice(second + 1, after),
            from: firstLanguage,
            to: lastLanguage,
            language: 'espanhol' as const,
          },
          { lines: body.slice(after), from: lastLanguage + 1, to: last },
        ]
      : [{ lines: body, from: 1, to: last }];
  const figurePages = new Map(content.map((page) => [page.number, page]));
  const questions: ExtractedQuestion[] = [];
  for (const { lines, from, to, language } of runs) {
    const starts = new Map<FlowLine, number[]>();
    const bookletSubjects = new Map<number, string>();
    const displacedContext = new Set<number>();
    const numberedPreambles = new Set<number>();
    let next = from;
    let pageStart = 0;
    for (const [i, f] of lines.entries()) {
      if (lines[pageStart]?.line.page !== f.line.page) pageStart = i;
      const hit = marker(f);
      if (hit?.number === next && next <= to) {
        const heading = subjects.get(f);
        if (heading) bookletSubjects.set(next, heading);
        next++;
        continue;
      }
      const context = NUMBERED_CONTEXT.exec(f.line.text)?.[2] ?? CONTEXT.exec(f.line.text)?.[1];
      const displaced = DISPLACED_CONTEXT.exec(f.line.text)?.[1];
      if (displaced) {
        const numbers = displaced.match(/\d+/g)!.map(Number);
        if (numbers[0] === next && numbers.every((n) => n <= to)) {
          const subsequent = lines[i + 1];
          const opening = lines.slice(pageStart, i);
          if (
            !context &&
            opening.length > 0 &&
            opening.length <= 12 &&
            opening.every((entry) => !marker(entry) && !ALT.test(entry.line.text)) &&
            marker(subsequent ?? f)?.number === next
          ) {
            starts.set(opening[0]!, numbers);
          } else if (!context) {
            numbers.forEach((n) => displacedContext.add(n));
          }
        }
      }
      if (context) {
        const numbers = context.match(/\d+/g)!.map(Number);
        if (numbers[0] === next && numbers.every((n) => n >= next && n <= to))
          starts.set(f, numbers);
      } else if (NUMBERED_TEXT.test(f.line.text) && next <= to) {
        starts.set(f, [next]);
        numberedPreambles.add(next);
      }
    }
    const raws = assembleQuestions(
      content,
      lines,
      {
        questionStart: marker,
        accept: (n, prior) => n === (prior || from - 1) + 1 && n <= to,
        preambleStart: (line) => starts.get(line) ?? null,
      },
      body,
    );
    if (raws.length !== to - from + 1)
      throw new Error(
        `UPE: ${language ?? 'comum'} ${from}–${to}, extraídas ${raws.map((raw) => raw.number).join(',')}`,
      );
    for (const raw of raws) {
      const answer = key[language ?? 'common'].get(raw.number)!;
      if (answer === 'multiple') continue;
      const built = buildQuestion(file, raw, {
        altRe: ALT,
        expectedAlternatives: 5,
        softHyphen: true,
        figures: { images: raw.images, pages: figurePages, tiled: true },
      });
      const references = [...built.statement.matchAll(/\b(?:Textos?|Texts?)\s+(\d+)\b/gi)].map(
        (m) => m[1],
      );
      const contextLabels = raw.context.flatMap(({ line }) => {
        const label = NUMBERED_TEXT.exec(line.text)?.[1] ?? NUMBERED_CONTEXT.exec(line.text)?.[1];
        return label ? [label] : [];
      });
      const missingContext =
        references.some((ref) => ref !== undefined && !contextLabels.includes(ref)) ||
        ((language ||
          numberedPreambles.has(raw.number) ||
          /(?:textos?|tirinhas?|figuras?)\s+(?:anteriores?|acima)/i.test(built.statement)) &&
          !raw.context.length);
      questions.push({
        number: raw.number,
        ...built,
        correctLetter: answer === 'annulled' ? undefined : answer,
        annulled: answer === 'annulled',
        language,
        bookletSubject: bookletSubjects.get(raw.number),
        subject:
          language === 'ingles' ? 'Inglês' : language === 'espanhol' ? 'Espanhol' : undefined,
        externalId: language ? `${language}-${raw.number}` : undefined,
        warnings: [
          ...built.warnings,
          ...(TABLE_REFERENCE.test(built.statement) && !built.images?.length
            ? ['quadro/tabela: estrutura não preservada']
            : []),
          ...(/\bmalha quadriculada\s+(?:ao lado|a seguir|abaixo|acima)\b/i.test(built.statement) &&
          !built.images.length
            ? ['malha quadriculada de referência não preservada']
            : []),
          ...(missingContext || displacedContext.has(raw.number)
            ? ['texto de referência não verificado']
            : []),
          ...(EMPHASIS_REFERENCE.test(built.statement)
            ? ['destaque tipográfico necessário não preservado']
            : []),
          ...([built.statement, ...built.alternatives.map(({ text }) => text)].some((text) =>
            FLATTENED_FORMULA.test(text),
          )
            ? ['fórmula/símbolos: posição de índices ou expoentes não verificada']
            : []),
          ...(built.alternatives.some(({ text }) => TEXT_MIXED_IN_CHOICE.test(text))
            ? ['texto de referência misturado às alternativas']
            : []),
        ],
      });
    }
  }
  return questions;
}

export function upeSource(year: number): Source {
  return {
    async listExams(): Promise<ExamRef[]> {
      const edition = EDITIONS.find(([y]) => y === year);
      if (!edition) return [];
      const [, root, proof1, key1, proof2, key2] = edition;
      return ([1, 2] as const).flatMap((day) => {
        const proof = day === 1 ? proof1 : proof2;
        const key = day === 1 ? key1 : key2;
        if (!proof || !key) return [];
        const { last, firstLanguage, lastLanguage } = layout(year, day);
        return {
          institution: 'upe',
          year,
          label: `UPE SSA3 ${year} · ${day}º dia`,
          key: String(day),
          phase: `SSA3 · ${day}º dia`,
          externalPrefix: `upe-ssa3-${year}-${day}`,
          sourceUrl: BASE + root + proof,
          gabaritoUrl: BASE + root + key,
          expectedQuestions: last + (day === 1 ? lastLanguage - firstLanguage + 1 : 0),
        };
      });
    },
    async extract(exam) {
      const [proof, key] = await Promise.all([
        fetchPdf(exam.sourceUrl!, `${exam.externalPrefix}-prova.pdf`),
        fetchPdf(exam.gabaritoUrl!, `${exam.externalPrefix}-gabarito.pdf`),
      ]);
      const day = exam.key === '1' ? 1 : 2;
      return extractUpe(proof, parseUpeKey(pdfToText(key), exam.year, day), exam.year, day);
    },
  };
}
