import { describe, expect, it } from 'vitest';
import { col, pageXml, pdfXml } from '../pdf/fixtures.js';
import { parsePdfXml } from '../pdf/layout.js';
import { extractUfjf, parseUfjfKey, ufjfSource } from './ufjf.js';

const keyText = `PROGRAMA DE INGRESSO SELETIVO MISTO – PISM 2026
MÓDULO 1 – DIA 2
GABARITO DAS QUESTÕES OBJETIVAS
Literaturas  01  02  03  04  05
             D   B   D   E   B
Biologia     06  07  08  09  10
             D   B   C   C   E
Física       11  12  13  14  15
             D   C   E   ANULADA   D
História     16  17  18  19  20
             B   B   C   D   E`;

describe('UFJF/PISM', () => {
  it('uses the official objective key for the specified module and day', async () => {
    const exams = await ufjfSource(2026).listExams();
    expect(exams).toHaveLength(6);
    expect(exams[0]?.gabaritoUrl).toContain('D1-P1_alterado.pdf');
    const key = parseUfjfKey(keyText, 2026, 1, 2);
    expect(key.get(14)).toEqual({ subject: 'Física', answer: 'ANULADA' });
    expect(() => parseUfjfKey(keyText, 2026, 2, 2)).toThrow('incompatível');
    expect(() => parseUfjfKey(keyText.replace('19  20', '19  21'), 2026, 1, 2)).toThrow(
      'numeração',
    );
  });

  it('stops at the discursive section without mixing its text into the last alternative', () => {
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        ...Array.from({ length: 20 }, (_, i) =>
          pageXml(
            i + 2,
            col(64, 90, [
              `QUESTÃO ${i + 1}.`,
              'Leia o enunciado da questão e selecione a resposta.',
              '(A) Primeira',
              '(B) Segunda',
              '(C) Terceira',
              '(D) Quarta',
              '(E) Quinta',
              ...(i === 19 ? ['História - Discursivas', 'QUESTÃO 1.', 'Resposta discursiva'] : []),
            ]),
          ),
        ),
      ]),
    );
    const questions = extractUfjf('x.pdf', parseUfjfKey(keyText, 2026, 1, 2), pages, [12]);
    expect(questions).toHaveLength(20);
    expect(questions[11]?.warnings).toContain('errata oficial exige revisão da questão');
    expect(questions[13]).toMatchObject({ number: 14, annulled: true });
    expect(questions[19]?.alternatives[4]?.text).toBe('Quinta');
  });
});
