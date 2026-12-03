import type { ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines } from '../pdf/flow.js';
import { readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion } from '../pdf/question.js';
import { fetchPdf, pdfToText } from './pdf.js';
import { sourceWarnings } from './section-warnings.js';

const BASE = 'https://sistemas.institutoverbena.ufg.br';
const EDITIONS = {
  2026: [
    'Caderno Linguagens Codigos e suas Tecnologias Matutino Tipo A',
    'Caderno Matematica ciencias da natureza e ciencias humanas vespertino Tipo A',
    'gabarito final tipo A',
  ],
  2027: [
    'prova matutino tipo A vestibular ufg 2027',
    'prova vespertino tipo A vestibular ufg 2027',
    'gabarito final A',
  ],
} as const;
export const UFG_YEARS = Object.keys(EDITIONS).map(Number);
const SESSIONS = ['matutino', 'vespertino'] as const;
type Session = (typeof SESSIONS)[number];
type Answer = Letter | 'X';
type Key = Map<number, Answer>;
const ALT = /^\(([A-E])\)\s*/;
const MARK = /^QUESTÃO (\d{2})\s*$/i;
const LANGUAGE = /OPÇÃO (INGLÊS|ESPANHOL|FRANCÊS)/i;
const LANGUAGE_RANGE = /^Questões de 0[17] a (?:06|24)$/i;

export function parseUfgKey(text: string, year: number, session: Session) {
  const lines = text
    .normalize('NFC')
    .toUpperCase()
    .split(/\s*\n\s*/);
  if (
    !new RegExp(`UFG PARA O ANO DE ${year}\\b`).test(lines.join(' ')) ||
    !lines.includes('GABARITO FINAL') ||
    !lines.includes('TIPO A') ||
    !lines.includes(session.toUpperCase())
  )
    throw new Error('UFG: gabarito incompatível');
  const keys = {
    common: new Map<number, Answer>(),
    inglês: new Map<number, Answer>(),
    espanhol: new Map<number, Answer>(),
    francês: new Map<number, Answer>(),
  };
  let language: 'inglês' | 'espanhol' | 'francês' | undefined;
  const [start, end] = session === 'matutino' ? [1, 24] : [25, 96];
  for (const [i, line] of lines.entries()) {
    const heading = LANGUAGE.exec(line);
    if (heading) language = heading[1]!.toLowerCase() as typeof language;
    if (!/^\d{2}(?:\s+\d{2}){3}$/.test(line)) continue;
    const nums = line.split(/\s+/).map(Number);
    const answers = lines[i + 1]?.split(/\s+/);
    const key = session === 'matutino' && language ? keys[language] : keys.common;
    if (
      !answers ||
      answers.length !== 4 ||
      nums.some((n, j) => n !== start + key.size + j || n > end || !/^[A-EX]$/.test(answers[j]!))
    )
      throw new Error('UFG: numeração ou resposta incompatível');
    nums.forEach((n, j) => key.set(n, answers[j] as Answer));
  }
  if (session === 'matutino') {
    for (const key of [keys.inglês, keys.espanhol, keys.francês]) {
      if (key.size !== end) throw new Error('UFG: gabarito de idioma incompleto');
      for (let n = 7; n <= end; n++) {
        const answer = key.get(n)!;
        if (keys.common.has(n) && keys.common.get(n) !== answer)
          throw new Error('UFG: gabaritos discordam nas questões comuns');
        keys.common.set(n, answer);
      }
    }
  } else if (keys.common.size !== end - start + 1) throw new Error('UFG: gabarito incompleto');
  return keys;
}

export function extractUfg(
  file: string,
  keys: ReturnType<typeof parseUfgKey>,
  year: number,
  session: Session,
  pages: PdfPage[] = readPdf(file),
): ExtractedQuestion[] {
  const cover = pages[0]?.lines.map(({ text }) => text).join(' ') ?? '';
  if (
    !new RegExp(`UFG para o ano de ${year}\\b`, 'i').test(cover) ||
    !new RegExp(`TURNO ${session}\\b`, 'i').test(cover) ||
    !/TIPO A\b/i.test(cover)
  )
    throw new Error('UFG: caderno incompatível');
  const body = pages.slice(1);
  const isQuestionPage = (page: PdfPage) =>
    page.lines.some(({ text }) => MARK.test(text) || LANGUAGE.test(text));
  const content = body.slice(
    body.findIndex(isQuestionPage),
    body.findLastIndex(isQuestionPage) + 1,
  );
  const flow = flowLines(content, {
    topMargin: 35,
    bottomMargin: 33,
    columnBands: false,
    splitBefore: ALT,
    isJunk: ({ text }) =>
      /^(?:VESTIBULAR UFG\/\d+|PROCESSO SELETIVO|IV\/UFG|RASCUNHO|Tabela Periódica|Linguagens, Códigos e suas Tecnologias|Matemática e suas Tecnologias|Ciências (?:da Natureza|Humanas) e suas Tecnologias)(?:\s|$)/i.test(
        text,
      ),
  });
  const boundaries = (session === 'matutino' ? ['inglês', 'espanhol', 'francês'] : []).map(
    (language) => flow.findIndex(({ line }) => line.text.toLowerCase() === `opção ${language}`),
  );
  const common = flow.findIndex(({ line }) => /^Questões de 07 a 24$/i.test(line.text));
  if (
    session === 'matutino' &&
    (boundaries.some((v, i) => v < 0 || (i > 0 && v <= boundaries[i - 1]!)) ||
      common <= boundaries[2]!)
  )
    throw new Error('UFG: ordem das seções de idiomas incompatível');
  const sections: { key: Key; lo: number; hi: number; first: number; subject?: string }[] =
    session === 'matutino'
      ? [
          {
            key: keys.inglês,
            lo: boundaries[0]! + 1,
            hi: boundaries[1]!,
            first: 1,
            subject: 'Inglês',
          },
          {
            key: keys.espanhol,
            lo: boundaries[1]! + 1,
            hi: boundaries[2]!,
            first: 1,
            subject: 'Espanhol',
          },
          { key: keys.common, lo: common + 1, hi: flow.length, first: 7 },
        ]
      : [{ key: keys.common, lo: 0, hi: flow.length, first: 25 }];
  const figurePages = new Map(content.map((page) => [page.number, page]));
  return sections.flatMap(({ key, lo, hi, first, subject }) => {
    const last = subject ? 6 : session === 'matutino' ? 24 : 96;
    const raws = assembleQuestions(
      content,
      flow.slice(lo, hi).filter(({ line }) => !LANGUAGE_RANGE.test(line.text)),
      {
        questionStart: ({ line }) => {
          const hit = MARK.exec(line.text);
          return hit ? { number: Number(hit[1]), rest: '' } : null;
        },
        preambleStart: ({ line }) => {
          const match =
            /^Leia o Texto \d+ para responder às questões (\d{2}) e (\d{2})\s*\.?$/i.exec(
              line.text,
            );
          if (!match) return null;
          const targets = match.slice(1).map(Number);
          return targets.every((n) => n >= first && n <= last) ? targets : null;
        },
        accept: (n, prev) => n === (prev || first - 1) + 1 && n <= last,
      },
    );
    if (raws.length !== last - first + 1)
      throw new Error(
        `UFG: seção ${subject ?? session} incompleta (${raws.length}/${last - first + 1})`,
      );
    return raws.map((raw) => {
      const built = buildQuestion(file, raw, {
        altRe: ALT,
        expectedAlternatives: 5,
        figures: { images: raw.images, pages: figurePages },
      });
      built.statement = built.statement
        .replace(/(https?:\/\/[^\s]+-)\s+(?=[\w][^\s]*\/)/g, '$1')
        .replace(/(Acesso em: [^\n]{0,35}\b\d{4}\s*\.(?: \[Adaptado\]\.)?) (?=\p{Lu})/gu, '$1\n\n');
      const answer = key.get(raw.number)!;
      const text = [built.statement, ...built.alternatives.map((choice) => choice.text)];
      const number = raw.number;
      return {
        number,
        ...built,
        correctLetter: answer === 'X' ? undefined : answer,
        annulled: answer === 'X',
        externalId: subject
          ? `${subject === 'Inglês' ? 'ingles' : 'espanhol'}-${number}`
          : undefined,
        subject,
        bookletSubject: number >= 25 && number <= 48 ? 'Matemática' : undefined,
        warnings: [
          ...sourceWarnings(built),
          ...(text.some((part) =>
            /[\p{Co}\uFFFD]|\b[A-Za-z]\d{1,2}\b|\b\d+\s*(?:[×÷=±]|mol\b)|\d\s*[A-Za-z]²/u.test(
              part,
            ),
          ) ||
          (number >= 25 && number <= 72)
            ? ['fórmula/símbolos: representação requer conferência com o caderno']
            : []),
          ...(text
            .slice(1)
            .some((part) =>
              /(?:^|\n)(?:Leia|Observe|Considere) (?:os? |as? )?(?:textos?|figuras?|gráficos?|mapas?)\b|\bQUESTÃO\s+\d/i.test(
                part,
              ),
            ) ||
          /(?:textos?|figuras?|gráficos?|mapas?|tabelas?)\s+(?:anteriores?|acima)|responda às questões/i.test(
            built.statement,
          )
            ? ['texto ou figura de referência não verificado']
            : []),
        ],
      };
    });
  });
}

export function ufgSource(year: number): Source {
  const edition = EDITIONS[year as keyof typeof EDITIONS];
  return {
    async listExams() {
      if (!edition) return [];
      const root = `${BASE}/${year - 1}/vestibular-ufg/sistema/provas_gabaritos`;
      return SESSIONS.map((session, i) => ({
        institution: 'ufg',
        year,
        label: `UFG ${year} · ${session}`,
        key: session,
        phase: session,
        externalPrefix: `ufg-${year}-${session}`,
        sourceUrl: `${root}/provas/${encodeURIComponent(edition[i]!)}.pdf`,
        gabaritoUrl: `${root}/gabarito_final/${encodeURIComponent(`${edition[2]} ${session}`)}.pdf`,
        expectedQuestions: i === 0 ? 30 : 72,
      }));
    },
    async extract(exam) {
      const session = exam.key as Session;
      const [proof, key] = await Promise.all([
        fetchPdf(exam.sourceUrl!, `${exam.externalPrefix}-prova.pdf`),
        fetchPdf(exam.gabaritoUrl!, `${exam.externalPrefix}-gabarito.pdf`),
      ]);
      return extractUfg(proof, parseUfgKey(pdfToText(key), year, session), year, session);
    },
  };
}
