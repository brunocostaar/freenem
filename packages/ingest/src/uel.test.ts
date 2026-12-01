import { describe, expect, it } from 'vitest';
import type { ExtractedQuestion } from './index.js';
import { joinUelBooklets, parseUelKey } from './sources/uel.js';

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
