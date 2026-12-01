import { createHash, X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import https from 'node:https';
import { rootCertificates } from 'node:tls';
import type { ExamRef, ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines } from '../pdf/flow.js';
import { readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion, EMPHASIS_REFERENCE } from '../pdf/question.js';
import { fetchPdf, pdfToText } from './pdf.js';
import { recoverUfmg2025 } from './ufmg-2025-transcriptions.js';

const BASE = 'https://backend.copeve.ufmg.br/uploads/';
const INTERMEDIATE = 'https://secure.globalsign.com/cacert/gsrsaovsslca2018.crt';
const FINGERPRINT =
  'B6:76:FF:A3:17:9E:88:12:09:3A:1B:5E:AF:EE:87:6A:E7:A6:AA:F2:31:07:8D:AD:1B:FB:21:CD:28:93:76:4A';
export const UFMG_YEARS = [2025];
const ALT = /^([A-D])\)(?:\s|$)/;
const OBJECTIVE = /^QUEST[ÃA]O\s+(\d{2})(?: LÍNGUA (ESPANHOLA|INGLESA))?$/i;
const SECTION =
  /^(?:[►\s]*(?:(?:LINGUAGENS|MATEMÁTICA|CIÊNCIAS DA NATUREZA) E SUAS TECNOLOGIAS|CIÊNCIAS HUMANAS E SOCIAIS APLICADAS)|►+)$/i;
const INCOMPLETE_EQUATION = /ƒ\s*:\s*,|\(\s*\)\s*=|\d\s*<\s*<\s*\d/;

async function copeveDownload(url: string): Promise<Buffer> {
  if (!url.startsWith(BASE)) throw new Error('URL fora do acervo da Copeve');
  const certificate = await fetch(INTERMEDIATE, { signal: AbortSignal.timeout(15_000) });
  if (!certificate.ok) throw new Error(`GlobalSign: HTTP ${certificate.status}`);
  const pin = new X509Certificate(Buffer.from(await certificate.arrayBuffer()));
  if (pin.fingerprint256 !== FINGERPRINT) throw new Error('Certificado intermediário inesperado');
  return new Promise((resolve, reject) => {
    https
      .get(
        url,
        { ca: [...rootCertificates, pin.toString()], signal: AbortSignal.timeout(30_000) },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            reject(new Error(`Copeve: HTTP ${res.statusCode} em ${url}`));
            return;
          }
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('error', reject);
          res.on('end', () => resolve(Buffer.concat(chunks)));
        },
      )
      .on('error', reject);
  });
}

export function parseUfmgGabarito(text: string): Map<number, Letter> {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const out = new Map<number, Letter>();
  if (!/\bFINAL\b/i.test(text) || !/FINAL\s+1\s+LINGUAGENS/i.test(text))
    throw new Error('UFMG: esperado gabarito final do caderno 1');
  for (const [i, line] of lines.entries()) {
    if (!/^\d{1,2}(?:\s+\d{1,2})+$/.test(line)) continue;
    const numbers = line.split(/\s+/).map(Number);
    const answers = (lines[i + 1] ?? '').split(/\s+/);
    if (numbers.length !== answers.length || answers.some((answer) => !/^[A-D]$/.test(answer)))
      throw new Error('UFMG: linha do gabarito incompatível');
    for (const [j, number] of numbers.entries()) {
      if (number !== out.size + 1) throw new Error('UFMG: numeração do gabarito incompatível');
      out.set(number, answers[j] as Letter);
    }
  }
  if (out.size !== 45) throw new Error(`UFMG: ${out.size}/45 respostas`);
  return out;
}

export function extractUfmg(
  file: string,
  key: Map<number, Letter>,
  pages: PdfPage[] = readPdf(file),
): ExtractedQuestion[] {
  const content = pages.slice(3);
  const topMargin = 55;
  const flows = flowLines(content, {
    topMargin,
    bottomMargin: 18,
    singleColumn: true,
    isJunk: (line) => SECTION.test(line.text),
    splitBefore: ALT,
    altMarker: ALT,
  });
  const end = flows.findIndex(({ line }) => /^QUEST[ÃA]O DISCURSIVA$/i.test(line.text));
  const pageOf = (marker: RegExp) => flows.find(({ line }) => marker.test(line.text))?.line.page;
  const spanish = pageOf(/^QUESTÃO 12 LÍNGUA ESPANHOLA$/i);
  const english = pageOf(/^QUESTÃO 12 LÍNGUA INGLESA$/i);
  const math = pageOf(/^QUESTÃO 15$/i);
  if (end < 0 || !spanish || !english || !math || !(spanish < english && english < math))
    throw new Error('UFMG: seções do caderno incompletas');
  const collect = (isSectionPage: (page: number) => boolean, first: number) =>
    assembleQuestions(
      content.filter((page) => isSectionPage(page.number)),
      flows.slice(0, end).filter(({ line }) => isSectionPage(line.page)),
      {
        questionStart({ line }) {
          const marker = OBJECTIVE.exec(line.text);
          return marker && line.bold ? { number: Number(marker[1]), rest: '' } : null;
        },
        preambleStart({ line }) {
          const range = /para responder às questões\s+(\d{2})\s+e\s+(\d{2})/i.exec(line.text);
          return range ? [Number(range[1]), Number(range[2])] : null;
        },
        accept: (number, previous) =>
          number === (previous ? previous + 1 : first) && key.has(number),
      },
    );
  const raws = collect(
    (page) => page < spanish || (page >= english && page < flows[end]!.line.page),
    1,
  );
  const spanishRaws = collect((page) => page >= spanish && page < english, 12);
  if (raws.length !== key.size || spanishRaws.length !== 3)
    throw new Error(
      `UFMG: ${raws.length}/${key.size} extraídas, ${spanishRaws.length}/3 de espanhol`,
    );
  const figurePages = new Map(content.map((page) => [page.number, page]));
  return [...raws, ...spanishRaws].map((raw) => {
    const question = buildQuestion(file, raw, {
      altRe: ALT,
      expectedAlternatives: 4,
      softHyphen: true,
      figures: { images: raw.images, pages: figurePages, tiled: true },
    });
    return {
      number: raw.number,
      ...question,
      warnings: [
        ...question.warnings,
        ...(EMPHASIS_REFERENCE.test(question.statement)
          ? ['destaque tipográfico necessário não preservado']
          : []),
        ...([question.statement, ...question.alternatives.map(({ text }) => text)].some((text) =>
          INCOMPLETE_EQUATION.test(text),
        )
          ? ['fórmula/símbolos: equação com termos ausentes']
          : []),
      ],
      externalId: raw.page >= spanish && raw.page < english ? `es-${raw.number}` : undefined,
      language:
        raw.number >= 12 && raw.number <= 14
          ? raw.page < english
            ? 'espanhol'
            : 'ingles'
          : undefined,
      correctLetter: key.get(raw.number),
      subject: raw.number >= 15 && raw.number <= 23 ? 'Matemática' : undefined,
    };
  });
}

export function ufmgSource(year: number): Source {
  if (!UFMG_YEARS.includes(year)) throw new Error(`UFMG ${year}: edição não cadastrada`);
  const exam: ExamRef = {
    institution: 'ufmg',
    year,
    label: `Seriado UFMG ${year} · 1ª etapa`,
    phase: '1ª etapa',
    externalPrefix: `ufmg-${year}-seriado-1`,
    sourceUrl: `${BASE}Caderno_1_SERIADO_UFMG_2025_a816686677.pdf`,
    gabaritoUrl: `${BASE}Gabarito_Final_Caderno_1_Seriado_2025_bfaa4e5b55.pdf`,
    expectedAlternatives: 4,
    expectedQuestions: 48,
  };
  return {
    listExams: async () => [exam],
    async extract() {
      const key = await fetchPdf(
        exam.gabaritoUrl!,
        `ufmg-${year}-caderno1-gabarito.pdf`,
        copeveDownload,
      );
      const file = await fetchPdf(exam.sourceUrl!, `ufmg-${year}-caderno1.pdf`, copeveDownload);
      const booklet = createHash('sha256')
        .update(await readFile(file))
        .digest('hex');
      return extractUfmg(file, parseUfmgGabarito(pdfToText(key))).map((question) =>
        recoverUfmg2025(booklet, question),
      );
    },
  };
}
