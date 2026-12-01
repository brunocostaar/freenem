import { EMPHASIS_REFERENCE, type BuiltQuestion } from '../pdf/question.js';

const TABLE =
  /\b(?:(?:tabelas?|quadros?|gráficos?)\s+(?:a seguir|abaixo|acima|anteriores?)|(?:n[oa]s?|pel[oa]s?)\s+(?:quadros?|tabelas?))\b/i;
const FORMULA = /[√∈±₀-₉]|\b(?:[A-Z][a-z]?\s+){3,}\([slg]\)|\b\d\s*[×x]\s*10\b/;
const SPILL =
  /\b(?:RASCUNHO|Anotações|(?:Leia|Considere).{0,70}responder às questões|Texto\s+(?:I|II|III)\b)\b/i;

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
