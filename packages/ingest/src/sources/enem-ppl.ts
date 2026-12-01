import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { EnemArea } from '@freenem/shared';
import type { ExamRef, ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowLine, type FlowSpec } from '../pdf/flow.js';
import { readPdf, type PdfLine, type PdfPage } from '../pdf/layout.js';
import { buildQuestion } from '../pdf/question.js';
import { CACHE_DIR } from '../paths.js';
import { downloadInep, listRemoteZip, readRemoteEntry } from '../remote-zip.js';
import { pdfToText } from './pdf.js';
import {
  APPLICATION_NAMES,
  editionKey,
  modernBooklet,
  type InepDay,
  type InepEdition,
  type InepLanguage,
} from './inep-editions.js';

/**
 * ENEM PPL (Programa Prisional / 2ª aplicação) — provas oficiais do INEP, caderno 1 (azul) do dia 1
 * e caderno 7 (azul) do dia 2. Dia 1: Linguagens (Q1–5 inglês OU espanhol, depois 6–45) + Humanas
 * (46–90); dia 2: Natureza (91–135) + Matemática (136–180). Questões anuladas não são importadas.
 */
export function pplFiles(year: number, day: InepDay): { prova: string; gabarito: string } {
  return modernBooklet(year, 'reaplicacao_PPL', day, day === 1 ? 1 : 7);
}

async function fetchInepPdf(url: string, name: string, entryName?: string): Promise<string> {
  const dest = path.join(CACHE_DIR, 'pdf', name);
  if (existsSync(dest)) return dest;
  const buf = entryName ? await downloadAnswerKey(url, entryName) : await downloadInep(url);
  if (!buf) throw new Error(`HTTP 404 em ${url}`);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, buf);
  return dest;
}

async function downloadAnswerKey(url: string, name: string) {
  const entries = await listRemoteZip(url);
  const entry = entries.find((e) => e.name.endsWith(`/${name}`));
  if (!entry) throw new Error(`Gabarito ${name} não encontrado em ${url}`);
  return readRemoteEntry(url, entry);
}

// ---------------------------------------------------------------- gabarito

export type PplGabarito = Map<
  number,
  { single?: Letter | 'ANULADA'; pair?: (Letter | 'ANULADA')[] }
>;

/**
 * Gabarito em tabela: "1  D  B   46  D". Nas questões 1–5 do dia 1 vêm duas respostas
 * (inglês, espanhol); nas demais, uma. "ANULADO" marca questão anulada.
 */
export function parsePplGabarito(text: string, day: InepDay): PplGabarito {
  const out: PplGabarito = new Map();
  const [lo, hi] = day === 1 ? [1, 90] : [91, 180];
  for (const line of text.split('\n')) {
    const toks = line.trim().split(/\s+/).filter(Boolean);
    let n: number | null = null;
    let answers: (Letter | 'ANULADA')[] = [];
    const flush = () => {
      if (n !== null && answers.length > 0 && !out.has(n)) {
        out.set(n, answers.length >= 2 ? { pair: answers } : { single: answers[0] });
      }
    };
    for (const t of toks) {
      if (/^\d{1,3}$/.test(t)) {
        flush();
        const v = Number(t);
        n = v >= lo && v <= hi ? v : null;
        answers = [];
      } else if (/^\*?[A-E]$/.test(t)) answers.push(t.slice(-1) as Letter);
      else if (/^ANULAD[OA]$/i.test(t)) answers.push('ANULADA');
      else {
        flush();
        n = null;
        answers = [];
      }
    }
    flush();
  }
  return out;
}

// ------------------------------------------------------------------ parser

/** `QUESTÃO 05` / `Questão 5`, em negrito, sozinho na linha. */
export const pplSpec: FlowSpec = {
  questionStart(f) {
    const { text, headText, headBold, bold } = f.line;
    const marker = /^questao(\d{1,3})\.?$/;
    const m =
      ((headBold ?? bold) && marker.exec(compactLabel(headText ?? text))) ||
      (bold && marker.exec(compactLabel(text)));
    return m ? { number: Number(m[1]), rest: '' } : null;
  },
};

const compactLabel = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}|\s/gu, '')
    .toLowerCase();
const languageHeader = (text: string) =>
  /^questoesde(?:0?1a0?5|91a95)\(opcao:?(ingles|espanhol)\)/.exec(compactLabel(text))?.[1];

const isJunk = (l: PdfLine, page: PdfPage) =>
  (/^\d{1,2}$/.test(l.text) && l.top > page.height - 60) || // número da página
  /^\*[A-Z0-9]{6,}\*$/i.test(l.text) ||
  /^(LC|CH|CN|MT)\s*-\s*\d/.test(l.text) || // rodapé "LC - 1° dia | Caderno 1 - AZUL"
  /^(ENEM\s*20\d\d\s*)+$/i.test(l.text) || // marca d'água
  /^RASCUNHO$/i.test(l.text) ||
  (l.top > page.height - 100 &&
    page.lines.some(
      (o) => Math.abs(o.top - l.top) <= 4 && /caderno|tecnologias|^º\s*DIA/i.test(o.text),
    )) ||
  (/^Quest[õo]es de \d+ a \d+/i.test(l.text) && !languageHeader(l.text)) ||
  /^(LINGUAGENS, C[ÓO]DIGOS|CI[ÊE]NCIAS (HUMANAS|DA NATUREZA)|MATEM[ÁA]TICA E SUAS)/i.test(
    l.text,
  ) ||
  /^E SUAS TECNOLOGIAS$/i.test(l.text);

/**
 * Limpa o XML do `pdftohtml`: remove marcas d'água (fonte minúscula, repetidas), elementos duplicados
 * (o INEP sobrepõe a letra da alternativa duas vezes) e troca a letra solta da alternativa por "(A)".
 */
const DIGITAL_MARKER = /^questao(\d{1,3})(?:-|$)/;

export function cleanPplPages(pages: PdfPage[], digital = false): void {
  for (const page of pages) {
    const seen = new Set<string>();
    const kept: PdfLine[] = [];
    for (const l of page.lines) {
      if (l.size < 4) continue;
      const key = `${Math.round(l.top)}|${Math.round(l.left)}|${l.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // letra da alternativa: elemento solto, seguido do texto na mesma linha (±4pt de altura)
      const isLetter =
        /^[A-E]$/.test(l.text) &&
        l.width <= 20 &&
        ((digital && l.bold) ||
          page.lines.some(
            (o) =>
              o !== l &&
              Math.abs(o.top - l.top) <= 4 &&
              o.left >= l.left + 8 &&
              o.left <= l.left + 30 &&
              !/^[A-E]$/.test(o.text),
          ));
      if (isLetter)
        kept.push({
          ...l,
          text: `(${l.text})`,
          bold: false,
          ...(digital ? { color: '#000000' } : {}),
        });
      else if (digital && DIGITAL_MARKER.test(compactLabel(l.text)))
        kept.push({ ...l, color: '#000000' });
      else kept.push(l);
    }
    page.lines = kept;
  }
}

/** PDFs cuja fonte não tem mapeamento Unicode (ex.: 2021) viram lixo: detecta pela falta de palavras comuns. */
export function looksGarbled(pages: PdfPage[]): boolean {
  const txt = pages
    .flatMap((p) => p.lines)
    .filter((l) => l.size >= 4)
    .map((l) => l.text)
    .join(' ');
  if (txt.length < 5000) return true;
  // texto sadio tem < 0,3% de símbolos de programação; o ilegível passa de 1%
  const sym = (txt.match(/[&*+^{}~<>_`\\|@#]/g) ?? []).length;
  return sym / txt.length > 0.006;
}

/** Textos curtos de alternativa/enunciado: marca de página etc. não entram (veja `isJunk`). */
function segment(flows: FlowLine[], from: number, to: number): FlowLine[] {
  return flows.slice(from, to);
}

export interface PplRaw {
  number: number;
  language?: 'ingles' | 'espanhol';
  built: ReturnType<typeof buildQuestion>;
}

interface Layout {
  legacy?: boolean;
  digital?: boolean;
  language?: InepLanguage;
}

export function areaOfPpl(n: number): EnemArea {
  if (n <= 45) return 'linguagens';
  if (n <= 90) return 'humanas';
  if (n <= 135) return 'natureza';
  return 'matematica';
}

/** Lê as questões de um dia (sem gabarito). */
export function extractPplDay(
  file: string,
  day: InepDay,
  pages: PdfPage[] = readPdf(file),
  layout: Layout = {},
): PplRaw[] {
  cleanPplPages(pages, layout.digital);
  if (looksGarbled(pages)) {
    throw new Error(
      'texto do PDF ilegível (fonte sem mapeamento Unicode); sem OCR disponível, ano ignorado',
    );
  }
  const contentPages = pages.filter(
    (p) => !p.lines.some((l) => /\b4\s*[°ºª]?\s*capa\b/i.test(l.text)),
  );
  const figurePages = new Map(contentPages.map((page) => [page.number, page]));
  const flows = flowLines(contentPages, {
    topMargin: layout.digital ? 0 : 20,
    bottomMargin: 36,
    singleColumn: layout.digital,
    isJunk,
    altMarker: /^\(([A-E])\)/,
  });
  const questionStart: FlowSpec['questionStart'] = layout.digital
    ? (f) => {
        const match = DIGITAL_MARKER.exec(compactLabel(f.line.headText ?? f.line.text));
        return match ? { number: Number(match[1]), rest: '' } : null;
      }
    : pplSpec.questionStart;
  const run = (part: FlowLine[], first: number, language?: 'ingles' | 'espanhol'): PplRaw[] => {
    const spec: FlowSpec = {
      questionStart,
      accept: (n, last) => (last === 0 ? n === first : n > last && n <= last + 3),
    };
    return assembleQuestions(contentPages, part, spec, flows).map((raw) => ({
      number: raw.number,
      language,
      built: buildQuestion(file, raw, {
        altRe: /^\(([A-E])\)\s*/,
        expectedAlternatives: 5,
        inepFigures: { images: raw.images, pages: figurePages },
      }),
    }));
  };
  const headerIdx = (lang: 'ingles' | 'espanhol') =>
    flows.findIndex((f) => {
      return languageHeader(f.line.text) === lang;
    });
  const dropHeaders = (fs: FlowLine[]) => fs.filter((f) => !languageHeader(f.line.text));

  const languageDay = layout.legacy ? 2 : 1;
  const first = day === 1 ? 1 : 91;
  if (day !== languageDay) return run(flows, first);
  if (layout.language) {
    const questions = run(dropHeaders(flows), first);
    return questions.map((q) => (q.number < first + 5 ? { ...q, language: layout.language } : q));
  }

  const iEn = headerIdx('ingles');
  const iEs = headerIdx('espanhol');
  if (iEn < 0 || iEs < 0) throw new Error('cabeçalhos de língua estrangeira não encontrados');
  const i6 = flows.findIndex((f, i) => {
    if (i <= iEs) return false;
    const h = questionStart(f);
    return h?.number === first + 5;
  });
  if (i6 < 0) throw new Error(`questão ${first + 5} não encontrada`);
  return [
    ...run(dropHeaders(segment(flows, iEn, iEs)), first, 'ingles'),
    ...run(dropHeaders(segment(flows, iEs, i6)), first, 'espanhol'),
    ...run(dropHeaders(segment(flows, i6, flows.length)), first + 5),
  ];
}

export function extractPpl(
  file: string,
  day: InepDay,
  gabarito: PplGabarito,
  pages?: PdfPage[],
  layout: Layout = {},
): ExtractedQuestion[] {
  const out: ExtractedQuestion[] = [];
  for (const r of extractPplDay(file, day, pages, layout)) {
    const g = gabarito.get(r.number);
    let answer: Letter | 'ANULADA' | undefined;
    if (g?.pair) answer = g.pair[r.language === 'espanhol' ? 1 : 0];
    else answer = g?.single;
    out.push({
      number: r.number,
      externalId: r.language ? `${r.number}-${r.language}` : String(r.number),
      statement: r.built.statement,
      alternatives: r.built.alternatives.map((a) => ({ letter: a.letter, text: a.text })),
      correctLetter: answer && answer !== 'ANULADA' ? answer : undefined,
      annulled: answer === 'ANULADA',
      language: r.language,
      area: layout.legacy
        ? r.number <= 45
          ? 'humanas'
          : r.number <= 90
            ? 'natureza'
            : r.number <= 135
              ? 'linguagens'
              : 'matematica'
        : areaOfPpl(r.number),
      images: r.built.images,
      warnings: [...r.built.warnings, ...(answer ? [] : ['sem gabarito'])],
    });
  }
  return out;
}

export function inepSource(edition: InepEdition): Source {
  const { year, day, application, color, legacy } = edition;
  const name = APPLICATION_NAMES[application];
  const label = `ENEM${name ? ` ${name}` : ''} ${year} · Dia ${day}`;
  const key = editionKey(edition);
  const [first] = edition.booklets;
  const ref: ExamRef = {
    institution: 'enem',
    year,
    label,
    phase: name ? `${name} · Dia ${day}` : `Dia ${day}`,
    key,
    color,
    sourceUrl: first!.prova,
    gabaritoUrl: first!.gabarito,
    externalPrefix: application === 'regular' ? `enem-${year}` : `enem-${application}-${year}`,
    attribution: `${label} — prova oficial do INEP (download.inep.gov.br)`,
    license: 'Prova © INEP — uso educacional com atribuição; remoção a pedido',
    expectedAlternatives: 5,
    expectedQuestions: day === (legacy ? 2 : 1) ? 95 : 90,
    publishable: true,
  };
  return {
    async listExams() {
      return [ref];
    },
    async extract() {
      const questions: ExtractedQuestion[] = [];
      for (const [i, booklet] of edition.booklets.entries()) {
        const cachePrefix = edition.existing ? `enem-ppl-${year}-d${day}` : `inep-${key}-${i}`;
        const [file, gab] = await Promise.all([
          fetchInepPdf(booklet.prova, `${cachePrefix}-prova.pdf`),
          fetchInepPdf(booklet.gabarito, `${cachePrefix}-gabarito.pdf`, booklet.gabaritoZipEntry),
        ]);
        const extracted = extractPpl(file, day, parsePplGabarito(pdfToText(gab), day), undefined, {
          legacy,
          digital: application === 'digital',
          language: booklet.language,
        });
        for (const question of extracted) {
          if (i === 0 || question.language === booklet.language)
            questions.push({ ...question, sourceUrl: booklet.prova });
        }
      }
      return questions;
    },
  };
}
