import { describe, expect, it } from 'vitest';
import { inlineReadingEnd, parseUfsmKey } from './sources/ufsm.js';
import { extractUfu, parseUfuKey } from './sources/ufu.js';
import type { PdfPage } from './pdf/layout.js';
import { expectedAlternativesOf } from './quality.js';

const UFSM_KEY = [
  'GABARITO DEFINITIVO',
  'PROVA 3',
  '2025',
  'VESTIBULAR',
  ...Array.from(
    { length: 37 },
    (_, i) => `${String(i + 1).padStart(2, '0')} ${i === 7 ? 'ANULADA' : 'A'}`,
  ),
  'Língua Espanhola',
  '38 B',
  '39 C',
  '40 D',
  'Língua Inglesa',
  '38 C',
  '39 D',
  '40 E',
].join('\n');
const keys = [
  ...Array.from({ length: 15 }, (_, i) => i + 1),
  ...Array.from({ length: 15 }, (_, i) => (i % 5) + 16),
  ...Array.from({ length: 45 }, (_, i) => i + 21),
];
const UFU_KEY = [
  'Concurso Seletivo Vestibular 2026-2',
  'Gabarito Oficial Definitivo',
  'Tipo 01    Tipo 02    Tipo 03    Tipo 04',
  ...keys.map((n, i) => `${n} ${i === 20 ? 'D' : 'A'}   ${n} B   ${n} C   ${n} D`),
].join('\n');

function pages(numbers: number[]): PdfPage[] {
  return numbers.map((number, i) => {
    const page = i + 1;
    return {
      number: page,
      width: 595,
      height: 841,
      images: [],
      lines: [
        `QUESTÃO ${String(number).padStart(2, '0')}`,
        'Enunciado completo para uma questão objetiva da prova oficial.',
        'A) Primeira',
        'B) Segunda',
        'C) Terceira',
        'D) Quarta',
      ].map((text, j) => ({
        page,
        top: 43 + j * 20,
        left: 35,
        width: 400,
        height: 12,
        size: 10,
        bold: j === 0,
        color: '#000000',
        text,
      })),
    };
  });
}

describe('UFSM', () => {
  it('separa a primeira questão de um texto-base impresso depois da numeração', () => {
    const lines = [
      ['Para responder às questões 07 e 08, considere a figura.', 81],
      ['A passagem termina aqui.', 597],
      ['Considere, então, a figura e a força magnética,', 619],
      ['cuja direção e cujo sentido são, respectivamente,', 633],
      ['A paralela ao eixo x.', 723],
    ] as const;
    const flow = lines.map(([text, top], seq) => ({
      col: 0 as const,
      band: 0,
      seq,
      line: {
        ...pages([7])[0]!.lines[0]!,
        text,
        left: 28,
        top,
        height: 14,
        ...(seq === 4 ? { headText: 'A' } : {}),
      },
    }));
    expect(inlineReadingEnd(flow, 0)).toBe(2);
  });
  it('lê anulações e preserva as chaves separadas de espanhol e inglês', () => {
    const key = parseUfsmKey(UFSM_KEY, 3);
    expect(key.comum.get(8)).toBe('ANULADA');
    expect(key.espanhol.get(38)).toBe('B');
    expect(key.ingles.get(38)).toBe('C');
    expect(() => parseUfsmKey(UFSM_KEY, 2)).toThrow('incompatível');
    expect(() => parseUfsmKey(UFSM_KEY.replace('39 C', '38 C'), 3)).toThrow('numeração');
  });
});

describe('UFU', () => {
  it('valida todas as colunas do gabarito de quatro tipos', () => {
    expect(([1, 2, 3, 4] as const).map((type) => parseUfuKey(UFU_KEY, type)[0])).toEqual([
      'A',
      'B',
      'C',
      'D',
    ]);
    expect(() =>
      parseUfuKey(UFU_KEY.replace('1 A   1 B   1 C   1 D', '1 A   1 B   2 C   1 D'), 1),
    ).toThrow('numeração');
    expect(expectedAlternativesOf('ufu')).toBe(4);
  });

  it('vincula as variantes de número repetido ao idioma e ao gabarito corretos', () => {
    const rows = extractUfu(
      '',
      '',
      parseUfuKey(UFU_KEY, 1),
      [pages(keys.filter((_, i) => i < 20 || i >= 25)), pages(keys.slice(20, 25))],
      false,
    );
    expect(rows).toHaveLength(75);
    expect(rows.find((q) => q.externalId === 'espanhol-16')?.correctLetter).toBe('A');
    expect(rows.find((q) => q.externalId === 'frances-16')?.correctLetter).toBe('D');
    expect(rows.find((q) => q.externalId === 'frances-16')?.sourceUrl).toContain(
      '4849ef4e3811c4b64c2029b7f6f67139',
    );
    expect(rows.find((q) => q.externalId === 'ingles-16')?.sourceUrl).toBeUndefined();
    expect(rows.find((q) => q.externalId === 'ingles-16')?.correctLetter).toBe('A');
  });
});
