import { describe, expect, it } from 'vitest';
import { parseUfgKey, ufgSource } from './ufg.js';

describe('UFG', () => {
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
