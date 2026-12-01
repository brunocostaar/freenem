import { execFileSync } from 'node:child_process';
import type { ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowLine } from '../pdf/flow.js';
import { readPdf, type PdfLine, type PdfPage } from '../pdf/layout.js';
import { buildQuestion } from '../pdf/question.js';
import { sourceWarnings } from './section-warnings.js';
import { fetchPdf } from './pdf.js';

export const UFSM_YEARS = [2025];
const BASE = 'https://www.ufsm.br/app/uploads/sites/342/2024/09/';
const OPTION = /^([A-E])(?:\s|$)/;
const READING = /\bquestões\s+(\d{2}(?:\s*(?:,|e)\s*\d{2})+)/i;

export function inlineReadingEnd(lines: FlowLine[], start: number): number | undefined {
  const first = lines[start]!;
  let paragraph: number | undefined;
  for (let i = start + 1; i < lines.length; i++) {
    const { line, col } = lines[i]!;
    if (line.page !== first.line.page || col !== first.col) break;
    if (/^[A-E]$/.test(line.headText ?? line.text)) return paragraph;
    const previous = lines[i - 1]!.line;
    if (
      line.left === first.line.left &&
      line.width > 100 &&
      /[.!?]$/.test(previous.text) &&
      line.top - previous.top - previous.height >= 6
    )
      paragraph = i;
  }
}
type Section = 'comum' | 'espanhol' | 'ingles';
type Answer = Letter | 'ANULADA';

export function parseUfsmKey(text: string, prova: number): Record<Section, Map<number, Answer>> {
  if (
    !text.includes('VESTIBULAR') ||
    !text.includes('2025') ||
    !text.includes('GABARITO DEFINITIVO') ||
    !new RegExp(`PROVA ${prova}\\b`).test(text)
  )
    throw new Error('UFSM: gabarito definitivo incompatível');
  const result = {
    comum: new Map<number, Answer>(),
    espanhol: new Map<number, Answer>(),
    ingles: new Map<number, Answer>(),
  };
  let language: Section = 'comum';
  for (const line of text.split('\n')) {
    if (line.includes('Língua Espanhola')) language = 'espanhol';
    if (line.includes('Língua Inglesa')) language = 'ingles';
    for (const [, n, a] of line.matchAll(/^\s*(\d{2})[ \t]+(ANULADA|[A-E])\s*$/g)) {
      const number = Number(n);
      const key = number <= 37 ? result.comum : result[language];
      if (number !== (number <= 37 ? 1 : 38) + key.size || (number > 37 && language === 'comum'))
        throw new Error('UFSM: numeração do gabarito incompatível');
      key.set(number, a as Answer);
    }
  }
  if (result.comum.size !== 37 || result.espanhol.size !== 3 || result.ingles.size !== 3)
    throw new Error('UFSM: gabarito incompleto');
  return result;
}

export function extractUfsm(
  file: string,
  key: ReturnType<typeof parseUfsmKey>,
  pages: PdfPage[] = readPdf(file),
  render = true,
): ExtractedQuestion[] {
  const spanish = pages.findIndex((p) => p.lines.some((l) => l.text === 'Língua Espanhola'));
  const english = pages.findIndex((p) => p.lines.some((l) => l.text === 'Língua Inglesa'));
  if (spanish < 2 || english <= spanish)
    throw new Error('UFSM: separadores de idioma não encontrados');
  const sheet = pages.findIndex(
    (p, i) =>
      i > english &&
      p.lines.some((l) => l.text === 'Anotações' && l.left < 40 && l.top < 65) &&
      !p.lines.some((l) => l.bold && /^(38|39|40)$/.test(l.text) && l.width > 8),
  );
  const sections = {
    comum: pages.slice(1, spanish),
    espanhol: pages.slice(spanish, english),
    ingles: pages.slice(english, sheet < 0 ? undefined : sheet),
  };
  const marker = (line: PdfLine) => {
    const text = line.headText ?? line.text;
    return /^\d{2}$/.test(text) &&
      (line.headBold ?? line.bold) &&
      (Math.abs(line.left - 33) <= 2 || Math.abs(line.left - 316) <= 2)
      ? { number: Number(text), rest: line.text.slice(text.length).trim() }
      : null;
  };
  return (Object.keys(sections) as Section[]).flatMap((section) => {
    const chunk = sections[section];
    const flow = flowLines(chunk, {
      topMargin: 30,
      bottomMargin: 54,
      keepWhite: (line) => marker(line) !== null || (/^[A-E]$/.test(line.text) && line.width > 10),
      splitBefore: /^(?:[A-E]|\d{2})$/,
      startsFullWidthBand: (l) =>
        /para responder às questões/i.test(l.text) && l.left < 90 && l.width > 280,
      isJunk: (l) =>
        /^(?:Anotações|Língua (?:Espanhola|Inglesa)|SE VOCÊ OPTOU|UFSM \d{4}|Processo Seletivo Vestibular UFSM|Universidade Federal de Santa Maria)/i.test(
          l.text,
        ) || l.width === 0,
    });
    const preambles = new Map<FlowLine, number[]>();
    const inlineMarkers = new Map<FlowLine, number>();
    for (let i = 0; i < flow.length; i++) {
      const f = flow[i]!;
      const match = READING.exec(f.line.text);
      if (!match || !/^(?:Para responder|Leia)/i.test(f.line.text)) continue;
      const numbers = [...match[1]!.matchAll(/\d{2}/g)].map(([n]) => Number(n));
      const previous = flow[i - 1];
      if (previous && marker(previous.line)?.number === numbers[0]) {
        const end = inlineReadingEnd(flow, i);
        if (end === undefined) continue;
        inlineMarkers.set(flow[end]!, numbers[0]!);
        flow.splice(i - 1, 1);
        i--;
      }
      preambles.set(f, numbers);
    }
    if (section !== 'comum' && preambles.size === 0 && flow[0])
      preambles.set(flow[0], [38, 39, 40]);
    const raws = assembleQuestions(chunk, flow, {
      questionStart: (f) => {
        const number = inlineMarkers.get(f);
        return number === undefined ? marker(f.line) : { number, rest: f.line.text };
      },
      preambleStart: (f) => preambles.get(f) ?? null,
      accept: (n, last) =>
        key[section].has(n) && n === (last ? last + 1 : section === 'comum' ? 1 : 38),
    });
    if (raws.length !== key[section].size)
      throw new Error(`UFSM: ${section} ${raws.length}/${key[section].size} extraídas`);
    const pageMap = new Map(chunk.map((p) => [p.number, p]));
    return raws.map((raw) => {
      const built = buildQuestion(file, raw, {
        altRe: OPTION,
        expectedAlternatives: 5,
        softHyphen: true,
        figures: { images: render ? raw.images : [], pages: pageMap, tiled: true },
      });
      const answer = key[section].get(raw.number);
      return {
        ...built,
        number: raw.number,
        warnings: sourceWarnings(built),
        correctLetter: answer === 'ANULADA' ? undefined : answer,
        annulled: answer === 'ANULADA',
        ...(section === 'comum'
          ? {}
          : {
              language: section,
              subject: section === 'ingles' ? 'Inglês' : 'Espanhol',
              externalId: `${section}-${raw.number}`,
            }),
      };
    });
  });
}

export function ufsmSource(year: number): Source {
  if (year !== 2025) throw new Error(`UFSM ${year}: edição não cadastrada`);
  return {
    async listExams() {
      return [1, 2, 3].map((prova) => ({
        institution: 'ufsm',
        year,
        label: `UFSM ${year} · Prova ${prova}`,
        phase: `Prova ${prova}`,
        externalPrefix: `ufsm-${year}-p${prova}`,
        expectedQuestions: 43,
        sourceUrl: `${BASE}PROVA-${prova}-PROCESSO-SELETIVO-VESTIBULAR-UFSM-${year}.pdf`,
        gabaritoUrl: `${BASE}GABARITO-DEFINITIVO-PROCESSO-SELETIVO-VESTIBULAR-PROVA-${prova}-UFSM-${year}.pdf`,
      }));
    },
    async extract(exam) {
      const prova = Number(exam.phase?.slice(-1));
      const prefix = `ufsm-${year}-${prova}`;
      if (!exam.sourceUrl || !exam.gabaritoUrl)
        throw new Error('UFSM: caderno ou gabarito ausente');
      const [proof, key] = await Promise.all([
        fetchPdf(exam.sourceUrl, `${prefix}-proof.pdf`),
        fetchPdf(exam.gabaritoUrl, `${prefix}-key.pdf`),
      ]);
      return extractUfsm(
        proof,
        parseUfsmKey(execFileSync('pdftotext', ['-raw', key, '-'], { encoding: 'utf8' }), prova),
      );
    },
  };
}
