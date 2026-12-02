import { describe, expect, it } from 'vitest';
import type { ExtractedQuestion } from './index.js';
import { extractUel, joinUelBooklets, parseUelKey, uelOriginalPair } from './sources/uel.js';

const q = (number: number, statement: string, correctLetter: 'A' | 'B'): ExtractedQuestion => ({
  number,
  statement,
  correctLetter,
  alternatives: [
    { letter: 'A', text: 'Primeira' },
    { letter: 'B', text: 'Segunda' },
  ],
});
const languages = { ingles: [3], espanhol: [2] };
const english = [
  q(1, 'Questão comum um', 'A'),
  q(2, 'Questão comum dois', 'B'),
  q(3, 'English', 'A'),
];
const spanish = [
  q(1, 'Questão comum dois', 'B'),
  q(2, 'Español', 'B'),
  q(3, 'Questão comum um', 'A'),
];

describe('UEL', () => {
  it('usa a prova sem comentários e o gabarito definitivo de cada idioma', () => {
    const links = [
      'en prova',
      'en provisório',
      'en comentada',
      'en definitivo',
      'es prova',
      'es provisório',
      'es comentada',
      'es definitivo',
    ];
    expect(uelOriginalPair(links, 'ingles')).toEqual({ proof: 'en prova', key: 'en definitivo' });
    expect(uelOriginalPair(links, 'espanhol')).toEqual({ proof: 'es prova', key: 'es definitivo' });
  });
  it('rejeita o caderno se contiver soluções da banca', () => {
    expect(() =>
      extractUel(
        '',
        new Map(),
        [
          {
            number: 1,
            width: 595,
            height: 841,
            images: [],
            lines: [
              {
                text: 'Alternativa correta: a',
                page: 1,
                top: 100,
                left: 50,
                width: 200,
                height: 12,
                size: 10,
                bold: true,
                color: '#000000',
              },
            ],
          },
        ],
        false,
      ),
    ).toThrow('caderno comentado');
  });
  it('combina questões comuns pelo conteúdo e mantém as duas variantes de idioma', () => {
    expect(
      joinUelBooklets(english, spanish, languages).map((row) => [row.statement, row.externalId]),
    ).toEqual([
      ['Questão comum um', undefined],
      ['Questão comum dois', undefined],
      ['English', 'ingles-3'],
      ['Español', 'espanhol-2'],
    ]);
  });

  it('rejeita divergência entre os gabaritos de questões com conteúdo igual', () => {
    expect(() =>
      joinUelBooklets(english, [q(1, 'Questão comum dois', 'A'), ...spanish.slice(1)], languages),
    ).toThrow('gabaritos divergem');
  });

  it('lê anulação no gabarito definitivo e rejeita outra versão', () => {
    const key =
      'VESTIBULAR UEL 2026 – LÍNGUA INGLESA – TIPO 1\nGABARITO OFICIAL DEFINITIVO\n' +
      Array.from({ length: 60 }, (_, i) => `${i + 1} ${i === 24 ? '*' : 'B'}`).join('\n');
    expect(parseUelKey(key, 2026, 'ingles').get(25)).toBe('*');
    expect(() => parseUelKey(key.replace('TIPO 1', 'TIPO 2'), 2026, 'ingles')).toThrow(
      'incompatível',
    );
  });
});
