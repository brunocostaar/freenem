import { describe, expect, it } from 'vitest';
import { matchItemCodes, statementHash, type InepAnswer } from './inep-duplicates.js';
import type { ItemRow } from './tri.js';

const answers: InepAnswer[] = Array.from({ length: 25 }, (_, i) => ({
  id: String(i + 46),
  number: i + 46,
  area: 'humanas',
  answer: 'ABCDE'[i % 5]!,
}));
const items: ItemRow[] = answers.map((q) => ({
  position: q.number,
  area: q.area,
  item: `item-${q.id}`,
  answer: q.answer,
  a: null,
  b: null,
  c: null,
  color: 'AZUL',
  prova: '1',
  lang: null,
}));

describe('duplicatas do INEP', () => {
  it('localiza o caderno pelo vetor de respostas e ignora correspondências inconclusivas', () => {
    expect(matchItemCodes(items, answers, 'azul').get('46')).toBe('item-46');
    expect(matchItemCodes(items, answers.slice(0, 5), 'azul').size).toBe(0);
    const ambiguous = items.map((item) => ({ ...item, prova: '2', item: `b-${item.item}` }));
    expect(matchItemCodes([...items, ...ambiguous], answers, 'azul').size).toBe(0);
  });

  it('ignora formatação e permutação das opções, sem confundir perguntas com o mesmo texto-base', () => {
    const options = ['primeira', 'segunda', 'terceira', 'quarta', 'quinta'];
    const stem = 'Qual é a explicação para esta transformação?';
    const hash = statementHash(stem, options);
    expect(hash).toBeDefined();
    expect(
      statementHash('QUAL E A EXPLICACAO\npara esta transformacao!', [...options].reverse()),
    ).toBe(hash);
    expect(statementHash(stem, [...options.slice(1), 'outra'])).not.toBe(hash);
    expect(statementHash(stem, [...options.slice(1), ''])).toBeUndefined();
  });
});
