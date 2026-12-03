import { describe, expect, it } from 'vitest';
import { col, pageXml, pdfXml } from './pdf/fixtures.js';
import { parsePdfXml } from './pdf/layout.js';
import { extractUece, parseUeceGabarito } from './sources/uece.js';

const edition = '2026.1';
const header = `GABARITO OFICIAL DEFINITIVO DO VESTIBULAR ${edition} DA UECE`;
const languages = ['ESPANHOLA', 'FRANCESA', 'INGLESA'] as const;

const table = (language: string, booklet: number, languageAnswer: string, common = 'A') =>
  [
    `LÍNGUA ${language} – GABARITO DEFINITIVO ${booklet}`,
    ...[0, 30, 60].flatMap((offset) => {
      const numbers = Array.from({ length: Math.min(30, 85 - offset) }, (_, i) => offset + i + 1);
      return [
        numbers.map((n) => String(n).padStart(2, '0')).join(' '),
        numbers.map((n) => (n <= 77 ? common : languageAnswer)).join(' '),
      ];
    }),
  ].join('\n');

const keyText = [
  header,
  table('ESPANHOLA', 1, 'B'),
  table('FRANCESA', 1, 'C'),
  table('INGLESA', 1, 'X'),
  ...languages.map((lang) => table(lang, 2, 'D', 'C')),
].join('\n');

describe('UECE', () => {
  it('lê as colunas por caderno no anexo definitivo de 2025.2', () => {
    const common = [
      [12, 'LÍNGUA PORTUGUESA'],
      [22, 'MATEMÁTICA'],
      [30, 'HISTÓRIA'],
      [38, 'GEOGRAFIA'],
      [46, 'FÍSICA'],
      [54, 'QUÍMICA'],
      [62, 'BIOLOGIA'],
      [67, 'EDUCAÇÃO FÍSICA'],
      [72, 'FILOSOFIA'],
      [77, 'SOCIOLOGIA'],
    ] as const;
    const rows = Array.from(
      { length: 77 },
      (_, i) => `${i + 1}   ${common.find(([end]) => end > i)![1]}  A B C D`,
    );
    const variants = languages.flatMap((language) =>
      Array.from(
        { length: 8 },
        (_, i) => `${78 + i}   LÍNGUA ${language}  D C B ${language === 'INGLESA' ? 'X' : 'A'}`,
      ),
    );
    const annex = [
      'GABARITOS OFICIAIS DEFINITIVOS DO VESTIBULAR 2025.2 DA UECE',
      'QUESTÃO DISCIPLINA GAB. 1 GAB. 2 GAB. 3 GAB. 4',
      ...rows.slice(0, 51).map((row, i) => `${row}   ${[...rows.slice(51), ...variants][i] ?? ''}`),
    ].join('\n');
    const selected = parseUeceGabarito(annex, '2025.2', 4);
    expect([
      selected.ESPANHOLA.get(77),
      selected.ESPANHOLA.get(78),
      selected.INGLESA.get(85),
    ]).toEqual(['D', 'A', 'X']);
    expect(() =>
      parseUeceGabarito(annex.replace('77   SOCIOLOGIA', '76   SOCIOLOGIA'), '2025.2', 4),
    ).toThrow(/duplicada/);
  });

  it('confere as 85 respostas por idioma e caderno e distingue anulações', () => {
    const result = parseUeceGabarito(keyText, edition, 1);
    expect(result.ESPANHOLA.get(77)).toBe('A');
    expect(result.ESPANHOLA.get(78)).toBe('B');
    expect(result.FRANCESA.get(78)).toBe('C');
    expect(result.INGLESA.get(85)).toBe('X');
    expect(parseUeceGabarito(keyText, edition, 2).INGLESA.get(78)).toBe('D');
    expect(() => parseUeceGabarito(keyText, '2025.1', 1)).toThrow(/edição/);
    expect(() => parseUeceGabarito(keyText.replace('76 77 78', '76 77 77'), edition, 1)).toThrow(
      /numeração/,
    );
    expect(() =>
      parseUeceGabarito(
        keyText.replace(table('FRANCESA', 1, 'C'), table('FRANCESA', 1, 'C', 'D')),
        edition,
        1,
      ),
    ).toThrow(/discordam/);
  });

  it('vincula os textos e não mistura alternativas ou gabaritos nos limites das seções', () => {
    const statements: Record<number, string> = {
      3: 'Considere os conectores destacados nos itens a seguir.',
      5: 'Os termos destacados denotam uma figura de linguagem.',
      7: 'Assinale o sentido do conectivo destacado no enunciado.',
    };
    const questions = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => [
        `${String(from + i).padStart(2, '0')}. ${statements[from + i] ?? 'Enunciado da questão.'}`,
        'A) Primeira',
        'B) Segunda',
        'C) Terceira',
        'D) Última',
      ]).flat();
    const pages = [
      pageXml(1, col(34, 70, [`VESTIBULAR ${edition}`, 'NÚMERO DO GABARITO: 1'])),
      pageXml(2, col(34, 70, ['01. Instrução fora do caderno de questões'])),
      pageXml(
        3,
        col(
          34,
          70,
          [
            'TEXTO 1',
            'Primeira referência.',
            ...questions(1, 6),
            'R A S C U N H O',
            'Texto II',
            'Segunda referência.',
            ...questions(7, 12),
          ],
          10,
        ),
      ),
      ...Array.from({ length: 6 }, (_, i) => {
        const start = 13 + i * 11;
        const end = Math.min(77, start + 10);
        const lines =
          start === 46
            ? [
                ...questions(46, 46),
                'DADOS QUE PODEM SER USADOS NESTA PROVA',
                'Elemento de referência',
                ...questions(47, end),
              ]
            : questions(start, end);
        return pageXml(4 + i, col(34, 70, lines, 10));
      }),
      ...languages.map((lang, i) =>
        pageXml(
          10 + i,
          col(34, 70, [`LÍNGUA ${lang}`, `Referência ${lang}.`, ...questions(78, 85)], 10),
        ),
      ),
    ];
    const result = extractUece(
      '',
      parseUeceGabarito(keyText, edition, 1),
      edition,
      1,
      parsePdfXml(pdfXml(pages)),
    );
    expect(result).toHaveLength(101);
    for (const number of [3, 5, 7]) {
      expect(result[number - 1]?.warnings).toContain(
        'destaque tipográfico necessário não preservado',
      );
    }
    expect(result[5]?.alternatives.at(-1)?.text).toBe('Última');
    expect(result[6]?.statement).toContain('Segunda referência.');
    expect(result[6]?.statement).not.toContain('Primeira referência.');
    expect(result[45]?.alternatives.at(-1)?.text).toBe('Última');
    expect(result[46]?.statement).toContain('Elemento de referência');
    expect(
      result.filter((q) => q.number === 78).map((q) => [q.externalId, q.correctLetter, q.annulled]),
    ).toEqual([
      ['espanhola-78', 'B', false],
      ['francesa-78', 'C', false],
      ['inglesa-78', undefined, true],
    ]);
    expect(result.at(-1)?.statement).toContain('Referência INGLESA.');
  });
});
