import { EMPHASIS_REFERENCE, type BuiltQuestion } from '../pdf/question.js';

const TABLE =
  /\b(?:(?:tabelas?|quadros?|gráficos?)\s+(?:a seguir|abaixo|acima|anteriores?)|(?:n[oa]s?|pel[oa]s?)\s+(?:quadros?|tabelas?))\b/i;
const FORMULA = /[√∈±₀-₉]|\b(?:[A-Z][a-z]?\s+){3,}\([slg]\)|\b\d\s*[×x]\s*10\b/;
const SPILL =
  /\b(?:RASCUNHO|Anotações|(?:Leia|Considere).{0,70}responder às questões|Texto\s+(?:I|II|III)\b)\b/i;

export const SHARED_INSTRUCTIONS =
  /^(?:OBSERVA[ÇC][ÃA]O\s*\(para todas as quest[õo]es|Em todas as quest[õo]es\b)/i;

export function layoutWarnings({
  statement,
  alternatives,
}: Pick<BuiltQuestion, 'statement' | 'alternatives'>): string[] {
  const last = alternatives.at(-1)?.text.trim() ?? '';
  const siblings = alternatives.slice(0, -1).map(({ text }) => text.trim().length);
  const lengthOutlier =
    siblings.length >= 3 && last.length >= 160 && last.length > 2.5 * Math.max(...siblings);
  const spill =
    /(?:^|\n\n)(?:FÍSICA|QUÍMICA|MATEMÁTICA|BIOLOGIA)\s*(?:\n|$)|\b(?:Note e adote:|Em todas as questões\b|Leia o Texto \d+ para responder às questões\b)|\bP[áa]gina(?:\s+\d+)?\s*$|\bPAG\s+\d+\s*\/\s*\d+/i.test(
      last,
    );
  const flattened = statement
    .split(/\n\n/)
    .some(
      (paragraph) =>
        [...paragraph.matchAll(/\(\s*\)/g)].length >= 2 ||
        /(?:^|\s)(?:I|1)\\?\.\s+.+\s(?:II|2)\\?\.\s+.+\s(?:III|3)\\?\.\s+/s.test(paragraph),
    );
  return [
    ...(lengthOutlier || spill
      ? ['ordem de leitura: possível conteúdo extra na última alternativa']
      : []),
    ...(flattened ? ['ordem de leitura: estrutura das afirmações não preservada'] : []),
  ];
}

export function sourceWarnings(question: BuiltQuestion): string[] {
  return [
    ...new Set([
      ...question.warnings,
      ...(question.images.length ? ['figura requer conferência com o caderno'] : []),
      ...(EMPHASIS_REFERENCE.test(question.statement)
        ? ['destaque tipográfico necessário não preservado']
        : []),
      ...(TABLE.test(question.statement) && !question.images.length
        ? ['quadro/tabela: estrutura não preservada']
        : []),
      ...([question.statement, ...question.alternatives.map(({ text }) => text)].some((text) =>
        FORMULA.test(text),
      )
        ? ['fórmula/símbolos: representação pode estar incompleta']
        : []),
      ...(question.alternatives.some(({ text }) => SPILL.test(text))
        ? ['texto de referência misturado às alternativas']
        : []),
    ]),
  ];
}
