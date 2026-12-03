import { describe, expect, it } from 'vitest';
import { col, pageXml, pdfXml, type T } from '../pdf/fixtures.js';
import { parsePdfXml } from '../pdf/layout.js';
import { extractUfg, parseUfgKey, ufgSource } from './ufg.js';

describe('UFG', () => {
  it('mantém a página de continuação e atribui o texto às duas questões impressas', () => {
    const q = (
      n: number,
      top: number,
      choices = ['(A) um', '(B) dois', '(C) três', '(D) quatro', '(E) cinco'],
    ): T[] => col(40, top, [`QUESTÃO ${String(n).padStart(2, '0')}`, 'Enunciado.', ...choices]);
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, col(40, 70, ['UFG para o ano de 2027', 'TURNO MATUTINO', 'TIPO A'])),
        pageXml(2, [
          ...col(40, 60, ['OPÇÃO INGLÊS', 'Questões de 01 a 06']),
          ...q(1, 100),
          ...q(2, 215),
          ...q(3, 330, ['(A) um', '(B) dois']),
        ]),
        pageXml(3, col(40, 60, ['(C) três', '(D) quatro', '(E) cinco'])),
        pageXml(4, [
          ...q(4, 60),
          ...col(40, 160, [
            'Leia o Texto 1 para responder às questões 05 e 06 .',
            'Passagem compartilhada.',
          ]),
          ...q(5, 210),
          ...q(6, 330),
        ]),
        pageXml(5, [
          ...col(40, 60, ['OPÇÃO ESPANHOL', 'Questões de 01 a 06']),
          ...Array.from({ length: 6 }, (_, i) => q(i + 1, 100 + 105 * i)).flat(),
        ]),
        pageXml(6, col(40, 60, ['OPÇÃO FRANCÊS', 'Questões de 01 a 06'])),
        ...Array.from({ length: 3 }, (_, p) =>
          pageXml(7 + p, [
            ...(p === 0 ? col(40, 60, ['Questões de 07 a 24']) : []),
            ...Array.from({ length: 6 }, (_, i) => q(7 + 6 * p + i, 100 + 105 * i)).flat(),
          ]),
        ),
      ]),
    );
    const key = new Map(Array.from({ length: 24 }, (_, i) => [i + 1, 'A'] as const));
    const [, , third, fourth, fifth, sixth] = extractUfg(
      'x.pdf',
      { common: key, inglês: key, espanhol: key, francês: key },
      2027,
      'matutino',
      pages,
    );
    expect(third?.alternatives.map(({ text }) => text)).toEqual([
      'um',
      'dois',
      'três',
      'quatro',
      'cinco',
    ]);
    expect(fourth?.alternatives.at(-1)?.text).toBe('cinco');
    expect(fifth?.statement).toContain('Passagem compartilhada.');
    expect(sixth?.statement).toContain('Passagem compartilhada.');
  });
  it('registra as duas provas oficiais de tipo A com seus gabaritos finais', async () => {
    const exams = await ufgSource(2027).listExams();
    expect(exams.map((exam) => [exam.externalPrefix, exam.expectedQuestions])).toEqual([
      ['ufg-2027-matutino', 30],
      ['ufg-2027-vespertino', 72],
    ]);
    expect(exams[1]?.gabaritoUrl).toContain(
      '/gabarito_final/gabarito%20final%20A%20vespertino.pdf',
    );
  });

  it('separa as opções de língua e valida a concordância das questões comuns', () => {
    const table = (language: string, answer: string) =>
      [
        `TECNOLOGIAS – OPÇÃO ${language}`,
        ...Array.from({ length: 6 }, (_, i) => [
          Array.from({ length: 4 }, (_, j) => String(i * 4 + j + 1).padStart(2, '0')).join(' '),
          i === 0 ? `${answer} A A A` : 'A A A A',
        ]).flat(),
      ].join('\n');
    const text = [
      'Processo Seletivo Vestibular UFG para o ano de 2027',
      'GABARITO FINAL\nTIPO A\nMATUTINO',
      table('INGLÊS', 'B'),
      table('ESPANHOL', 'X'),
      table('FRANCÊS', 'E'),
    ].join('\n');
    const keys = parseUfgKey(text, 2027, 'matutino');
    expect([keys.inglês.get(1), keys.espanhol.get(1), keys.common.get(7)]).toEqual(['B', 'X', 'A']);
    expect(() => parseUfgKey(text, 2026, 'matutino')).toThrow(/incompatível/);
    expect(() =>
      parseUfgKey(text.replace('21 22 23 24\nA A A A', '21 22 23 24\nB A A A'), 2027, 'matutino'),
    ).toThrow(/discordam/);
  });
});
