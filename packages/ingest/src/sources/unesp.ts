import type { ExamRef, ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowLine } from '../pdf/flow.js';
import { readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion } from '../pdf/question.js';
import { fetchPdf, pdfToText } from './pdf.js';

export const UNESP_YEARS = [2022];
const ALT = /^\(([A-E])\)(?:\s|$)/;
const MARKER = /^QUEST[ÃA]O\s+(\d{2})$/i;
const EXPECTED = 90;
const INCOMPLETE_FIGURES = new Set([65]);
const SINGLE_PASSAGE = /para responder à questão\s+(\d{2})\b/i;
type Answer = Letter | 'ANULADA';

export function parseUnespGabarito(text: string): Map<number, Answer> {
  if (
    !/VESTIBULAR 2022/i.test(text) ||
    !/CURSOS DA ÁREA DE BIOLÓGICAS\s+VERSÃO 1\b/i.test(text) ||
    !/VNSP2105/i.test(text)
  )
    throw new Error('UNESP: esperado gabarito de Biológicas, versão 1, VNSP2105');
  const result = new Map<number, Answer>();
  for (const [, raw, answer] of text.matchAll(/(\d{1,2})\s*-\s*(ANULAD[AO]|[A-E]|\*)(?!\w)/g)) {
    const number = Number(raw);
    if (number !== result.size + 1) throw new Error('UNESP: numeração do gabarito incompatível');
    result.set(number, /^[A-E]$/.test(answer!) ? (answer as Letter) : 'ANULADA');
  }
  if (result.size !== EXPECTED) throw new Error(`UNESP: ${result.size}/${EXPECTED} respostas`);
  return result;
}

export function extractUnesp(
  file: string,
  key: Map<number, Answer>,
  pages: PdfPage[] = readPdf(file),
): ExtractedQuestion[] {
  const table = pages.findIndex(
    (p) =>
      p.lines.some((line) => /^Classificação Periódica$/i.test(line.text)) &&
      !p.lines.some((line) => MARKER.test(line.text)),
  );
  const content = pages.slice(2, table < 0 ? undefined : table).map((page) => ({
    ...page,
    images: page.images.map((image) => ({
      ...image,
      left: image.left + Math.min(0, image.width),
      top: image.top + Math.min(0, image.height),
      width: Math.abs(image.width),
      height: Math.abs(image.height),
    })),
  }));
  const rawFlows = flowLines(content, {
    topMargin: 20,
    bottomMargin: 35,
    keepWhite: (line) => MARKER.test(line.text),
    splitBefore: ALT,
    altMarker: ALT,
  });
  const flows: FlowLine[] = [];
  for (let i = 0; i < rawFlows.length; i++) {
    const f = rawFlows[i]!;
    const next = rawFlows[i + 1];
    if (
      /para responder às ques-$/i.test(f.line.text) &&
      next?.line.page === f.line.page &&
      next.col === f.col &&
      /^tões\s/i.test(next.line.text)
    ) {
      flows.push({ ...f, line: { ...f.line, text: f.line.text.slice(0, -1) + next.line.text } });
      i++;
    } else flows.push(f);
  }
  const singular = new Map(
    flows.flatMap((flow, i) => {
      if (!/^(?:Examine|Observe|Analise|Leia|Considere)\b/i.test(flow.line.text)) return [];
      let heading = flow.line.text;
      let target = SINGLE_PASSAGE.exec(heading);
      for (let j = i + 1; !target && j <= i + 2; j++) {
        const next = flows[j];
        const previous = flows[j - 1]!;
        if (
          !next ||
          next.line.page !== flow.line.page ||
          next.col !== flow.col ||
          next.band !== flow.band ||
          Math.abs(next.line.left - flow.line.left) > 5 ||
          next.line.top - previous.line.top > previous.line.height * 1.5 ||
          MARKER.test(next.line.text) ||
          ALT.test(next.line.text)
        )
          break;
        heading += ` ${next.line.text}`;
        target = SINGLE_PASSAGE.exec(heading);
      }
      return target ? [[flow, Number(target[1])] as const] : [];
    }),
  );
  const raws = assembleQuestions(content, flows, {
    questionStart({ line }) {
      const marker = MARKER.exec(line.text);
      return marker && line.bold ? { number: Number(marker[1]), rest: '' } : null;
    },
    preambleStart(flow) {
      const target = singular.get(flow);
      if (target !== undefined) return [target];
      const m = /para responder às questões(?: de)?\s+(\d{2})\s+(?:a|e)\s+(\d{2})/i.exec(
        flow.line.text,
      );
      return m ? [Number(m[1]), Number(m[2])] : null;
    },
    accept: (number, previous) => number === previous + 1 && key.has(number),
  });
  if (raws.length !== key.size) throw new Error(`UNESP: ${raws.length}/${key.size} extraídas`);
  const figurePages = new Map(content.map((page) => [page.number, page]));
  return raws.map((raw) => {
    const answer = key.get(raw.number);
    const built = buildQuestion(file, raw, {
      altRe: ALT,
      expectedAlternatives: 5,
      softHyphen: true,
      figures: { images: raw.images, pages: figurePages, tiled: true },
    });
    return {
      number: raw.number,
      ...built,
      warnings: [
        ...built.warnings,
        ...(INCOMPLETE_FIGURES.has(raw.number)
          ? ['figura sem recorte confiável: rótulos fora da imagem embutida']
          : []),
        ...(built.alternatives.some(({ text }) => /^log\s+\d.*\d\s*$/i.test(text))
          ? ['fórmula/símbolos: base do logaritmo sem posição verificada']
          : []),
      ],
      correctLetter: answer !== 'ANULADA' ? answer : undefined,
      annulled: answer === 'ANULADA',
    };
  });
}

export function unespSource(year: number): Source {
  if (!UNESP_YEARS.includes(year)) throw new Error(`UNESP ${year}: edição não cadastrada`);
  const exam: ExamRef = {
    institution: 'unesp',
    year,
    label: 'UNESP 2022 · 1ª fase (Biológicas)',
    phase: '1ª fase',
    externalPrefix: 'unesp-2022-1f-biologicas',
    sourceUrl: 'https://vestibular.unesp.br/Home/documentos/provafase1_biologicas',
    gabaritoUrl:
      'https://www.curso-objetivo.br/vestibular/resolucao-comentada/unesp/2022/1fase/1dia/UNESP2022_1fase_gabarito.pdf',
    attribution: 'UNESP 2022 · 1ª fase (Biológicas) — prova oficial da VUNESP',
    expectedQuestions: EXPECTED,
  };
  return {
    listExams: async () => [exam],
    async extract() {
      const file = await fetchPdf(exam.sourceUrl!, 'unesp-2022-biologicas-prova.pdf');
      const key = await fetchPdf(exam.gabaritoUrl!, 'unesp-2022-biologicas-gabarito.pdf');
      return extractUnesp(file, parseUnespGabarito(pdfToText(key)));
    },
  };
}
