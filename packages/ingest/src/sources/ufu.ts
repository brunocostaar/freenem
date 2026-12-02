import type { ExtractedQuestion, Letter, Source } from '../index.js';
import { assembleQuestions, flowLines, type FlowLine } from '../pdf/flow.js';
import { readPdf, type PdfPage } from '../pdf/layout.js';
import { buildQuestion } from '../pdf/question.js';
import { fetchPdf, pdfToText } from './pdf.js';
import { sourceWarnings } from './section-warnings.js';

export const UFU_YEARS = [2026];
const DOWNLOAD = 'https://www.portalselecao.ufu.br/servicos/arquivo_administrativo/download/';
const PROOF = DOWNLOAD + '3ac44bdb7fb0bbd5c8b3f4db0218d05e';
const FRENCH = DOWNLOAD + '4849ef4e3811c4b64c2029b7f6f67139';
const KEY = DOWNLOAD + 'b54b25d3e55ecd6033db40a728a21ca1';
const MARK = /^QUESTÃO\s+(\d{2})\b/;
const ALT = /^([A-D])\)\s*/;
const HEAD =
  /^(?:LÍNGUA PORTUGUESA|LITERATURA|ESPANHOL|FRANCÊS|INGLÊS|MATEMÁTICA|BIOLOGIA|FÍSICA|QUÍMICA|HISTÓRIA|GEOGRAFIA|FILOSOFIA|SOCIOLOGIA|.* E SUAS TECNOLOGIAS)$/;
// Divisões impressas no caderno oficial 2026-2 Tipo 1 (PROOF).
const DISCIPLINES = [
  [10, 'Português'],
  [15, 'Literatura'],
  [20, undefined],
  [30, 'Matemática'],
  [35, 'Biologia'],
  [40, 'Física'],
  [45, 'Química'],
  [50, 'Geografia'],
  [55, 'História'],
  [60, 'Filosofia'],
  [65, 'Sociologia'],
] as const;
const positions = [
  ...Array.from({ length: 15 }, (_, i) => i + 1),
  ...Array.from({ length: 15 }, (_, i) => (i % 5) + 16),
  ...Array.from({ length: 45 }, (_, i) => i + 21),
];
type Answer = Letter | 'ANULADA';

export function parseUfuKey(text: string, type: 1 | 2 | 3 | 4): Answer[] {
  if (
    !text.includes('Concurso Seletivo Vestibular 2026-2') ||
    !text.includes('Gabarito Oficial Definitivo') ||
    !/Tipo 01\s+Tipo 02\s+Tipo 03\s+Tipo 04/.test(text)
  )
    throw new Error('UFU: gabarito definitivo incompatível');
  const answers: Answer[] = [];
  for (const line of text.split('\n')) {
    const pairs = [...line.matchAll(/(?:^|\s)(\d{1,2})\s+(ANULADA|[A-D])(?=\s|$)/g)];
    if (!pairs.length) continue;
    if (pairs.length !== 4 || pairs.some((pair) => Number(pair[1]) !== positions[answers.length]))
      throw new Error('UFU: numeração do gabarito incompatível');
    answers.push(pairs[type - 1]![2] as Answer);
  }
  if (answers.length !== positions.length) throw new Error('UFU: gabarito incompleto');
  return answers;
}

export function extractUfu(
  main: string,
  french: string,
  answers: Answer[],
  pages = [readPdf(main), readPdf(french)],
  render = true,
): ExtractedQuestion[] {
  const parse = (file: string, content: PdfPage[], first: number, indices: number[]) => {
    const start = content.findIndex((p) =>
      p.lines.some((l) => Number(MARK.exec(l.text)?.[1]) === positions[first]),
    );
    const end = content.findIndex(
      (p, i) => i > start && p.lines.some((l) => /^REDAÇÃO$/.test(l.text)),
    );
    if (start < 0) throw new Error('UFU: início da prova objetiva não encontrado');
    const chunk = content.slice(start, end < 0 ? undefined : end);
    const flow = flowLines(chunk, {
      singleColumn: true,
      topMargin: 37,
      bottomMargin: 40,
      splitBefore: ALT,
      isJunk: (l) =>
        l.width === 0 ||
        HEAD.test(l.text) ||
        /^(?:PROCESSO SELETIVO UFU|CADERNO TIPO|RASCUNHO|Página\s+\d+)/i.test(l.text),
    });
    const marker = ({ line }: FlowLine) => {
      const match = MARK.exec(line.text);
      return match
        ? { number: Number(match[1]), rest: line.text.slice(match[0].length).trim() }
        : null;
    };
    let cursor = 0;
    const raws = assembleQuestions(chunk, flow, {
      questionStart: marker,
      accept: (n) => {
        if (n !== positions[indices[cursor]!]) return false;
        cursor++;
        return true;
      },
    });
    if (raws.length !== indices.length)
      throw new Error(`UFU: ${raws.length}/${indices.length} extraídas`);
    const pageMap = new Map(chunk.map((p) => [p.number, p]));
    return raws.map((raw, i) => {
      const idx = indices[i]!;
      const language =
        idx >= 15 && idx < 30
          ? (['espanhol', 'frances', 'ingles'] as const)[Math.floor((idx - 15) / 5)]
          : undefined;
      const built = buildQuestion(file, raw, {
        altRe: ALT,
        expectedAlternatives: 4,
        softHyphen: true,
        figures: { images: render ? raw.images : [], pages: pageMap, tiled: true },
      });
      const answer = answers[idx];
      const flattenedChoices =
        built.alternatives.length === 4 &&
        built.alternatives.every(({ text }) => /^\d+(?:,\d+)?(?:\s+\d+(?:,\d+)?){2,}$/.test(text));
      return {
        ...built,
        number: raw.number,
        warnings: [
          ...sourceWarnings(built),
          ...(flattenedChoices ? ['quadro/tabela: estrutura não preservada'] : []),
        ],
        ...(language === 'frances' ? { sourceUrl: FRENCH } : {}),
        correctLetter: answer === 'ANULADA' ? undefined : answer,
        annulled: answer === 'ANULADA',
        bookletSubject: DISCIPLINES.find(([end]) => raw.number <= end)?.[1],
        ...(language
          ? {
              language: language === 'frances' ? undefined : language,
              externalId: `${language}-${raw.number}`,
              subject: { ingles: 'Inglês', espanhol: 'Espanhol', frances: 'Francês' }[language],
            }
          : {}),
      };
    });
  };
  const mainIndices = positions.map((_, i) => i).filter((i) => i < 20 || i >= 25);
  return [
    ...parse(main, pages[0]!, 0, mainIndices),
    ...parse(french, pages[1]!, 20, [20, 21, 22, 23, 24]),
  ];
}

export function ufuSource(year: number): Source {
  if (year !== 2026) throw new Error(`UFU ${year}: edição não cadastrada`);
  return {
    async listExams() {
      return [
        {
          institution: 'ufu',
          year,
          label: 'UFU 2026-2 · Tipo 1',
          phase: 'Prova objetiva',
          externalPrefix: 'ufu-2026-2-tipo1',
          sourceUrl: PROOF,
          gabaritoUrl: KEY,
          expectedQuestions: 75,
          expectedAlternatives: 4,
        },
      ];
    },
    async extract() {
      const [main, french, key] = await Promise.all([
        fetchPdf(PROOF, 'ufu-2026-proof.pdf'),
        fetchPdf(FRENCH, 'ufu-2026-frances-proof.pdf'),
        fetchPdf(KEY, 'ufu-2026-key.pdf'),
      ]);
      return extractUfu(main, french, parseUfuKey(pdfToText(key), 1));
    },
  };
}
