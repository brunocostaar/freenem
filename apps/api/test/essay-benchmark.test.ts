import { COMPETENCY_LEVELS } from '@freenem/shared';
import { describe, expect, it } from 'vitest';
import { qwk } from '../scripts/essay-benchmark.js';
import { parseFixture } from '../scripts/essay-benchmark-input.js';

describe('essay:bench QWK', () => {
  const levels = [...COMPETENCY_LEVELS];

  it('mede concordância perfeita entre notas com variação', () => {
    expect(qwk([0, 120, 200], [0, 120, 200], levels)).toBe(1);
  });

  it('pondera a discordância observada pela esperada', () => {
    // Distâncias quadráticas em níveis: observado = 1/3; esperado = 15/9.
    expect(qwk([0, 40, 80], [0, 80, 80], levels)).toBeCloseTo(1 - 1 / 3 / (15 / 9));
  });
});

describe('essay:bench JSONL', () => {
  const essay = {
    id: 'gradesThousand:tema:1',
    theme: 'Mobilidade urbana',
    text: 'Um parágrafo.\n\nOutro parágrafo.',
    human: [120, 160, 80, 200, 0, 560],
  };

  it('lê as notas, o tema e o texto individual de cada linha', () => {
    const second = { ...essay, id: 'gradesThousand:tema:2' };
    expect(parseFixture(`${JSON.stringify(essay)}\r\n\r\n${JSON.stringify(second)}\r\n`)).toEqual([
      essay,
      second,
    ]);
  });

  it('rejeita entrada vazia', () => {
    expect(() => parseFixture('\n')).toThrow('Nenhuma redação no JSONL.');
  });

  it.each([
    ['JSON malformado', '{'],
    ['ID duplicado', JSON.stringify(essay)],
    ['tema em branco', JSON.stringify({ ...essay, id: '2', theme: ' ' })],
    [
      'nota fora da escala',
      JSON.stringify({ ...essay, id: '2', human: [120, 150, 80, 200, 0, 550] }),
    ],
    [
      'total inconsistente',
      JSON.stringify({ ...essay, id: '2', human: [120, 160, 80, 200, 0, 600] }),
    ],
  ])('identifica a linha com %s', (_, line) => {
    expect(() => parseFixture(`${JSON.stringify(essay)}\n${line}\n`)).toThrow('linha 2');
  });
});
