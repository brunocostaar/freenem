import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { col, pageXml, pdfXml } from './pdf/fixtures.js';
import { parsePdfXml } from './pdf/layout.js';
import * as pdfLayout from './pdf/layout.js';
import { extractUpe, parseUpeKey, requiredFigureCrops, upeSource } from './sources/upe.js';

const key2027 = [
  'GABARITO DEFINITIVO',
  '3ª FASE – 1º DIA',
  ...Array.from({ length: 17 }, (_, i) => `${i + 1}   A   ${i + 24}   B`),
  ...Array.from({ length: 6 }, (_, i) => `${i + 18}   ${i === 2 ? 'DE' : 'C'}   D`),
  ...Array.from({ length: 5 }, (_, i) => `${i + 41}   B`),
].join('\n');

describe('UPE SSA3', () => {
  it('conta as figuras referenciadas no enunciado, nos rótulos ou nas alternativas', () => {
    expect(requiredFigureCrops('Abaixo são apresentadas cinco fórmulas estruturais.', [])).toBe(5);
    expect(requiredFigureCrops('Observe as figuras abaixo:\n\nA B\n\nC D', [])).toBe(4);
    expect(requiredFigureCrops('Compare as estruturas a seguir.', ['I e II', 'II e III'])).toBe(3);
    expect(requiredFigureCrops('Avalie as afirmações abaixo.', ['I e II', 'II e III'])).toBe(0);
    expect(requiredFigureCrops('Na figura a seguir, analise os pontos.', ['10', '20'])).toBe(0);
  });

  it('seleciona os cadernos verificados do arquivo de 2019 e de 2022', async () => {
    const exams2019 = await upeSource(2019).listExams();
    expect(exams2019.map((exam) => exam.expectedQuestions)).toEqual([52, 58]);
    expect(exams2019[0]?.gabaritoUrl).toContain(
      '/SSA3/GABARITO-DEFINITIVO-RETIFICADO-SSA3-1-DIA.pdf',
    );
    const exams2022 = await upeSource(2022).listExams();
    expect(exams2022.map((exam) => exam.expectedQuestions)).toEqual([52, 58]);
    expect(exams2022[0]?.sourceUrl).toContain('/ssa3/CADERNO-DE-PROVAS-SSA3-1DIA-29-10.pdf');
    expect(exams2022[1]?.sourceUrl).toContain('/ssa3/CADERNO-DE-PROVAS-SSA3-2DIA-29-10.pdf');
    expect(exams2022[1]?.gabaritoUrl).toContain('/ssa3/GABARITO-DEFINITIVO-SSA3-2-DIA.pdf');
  });

  it('usa o diretório oficial dos cadernos e gabaritos de 2026', async () => {
    const exams = (await upeSource(2026).listExams()).filter((exam) =>
      exam.phase?.startsWith('SSA3'),
    );
    expect(exams).toHaveLength(2);
    for (const exam of exams) {
      for (const url of [exam.sourceUrl, exam.gabaritoUrl]) {
        expect(new URL(url!).pathname).toMatch(/^\/arquivos\/ssa3_2026\/[^/]+\.pdf$/);
      }
    }
  });

  it('registra o segundo dia de 2021 e valida seu gabarito oficial sem ano no cabeçalho', async () => {
    const exams = await upeSource(2021).listExams();
    expect(exams).toHaveLength(1);
    expect(exams[0]).toMatchObject({
      key: '3:2',
      expectedQuestions: 58,
      sourceUrl: expect.stringContaining(
        '/processo2021/arquivos/ssa3/CADERNO-DE-PROVAS-3FASE-2DIA.pdf',
      ),
    });
    const key = [
      'GABARITO DEFINITIVO SSA 3 - 2º DIA',
      ...Array.from({ length: 58 }, (_, i) => `${i + 1} A`),
    ].join('\n');
    expect(parseUpeKey(key, 2021, 2).common.size).toBe(58);
    expect(() => parseUpeKey(key, 2022, 2)).toThrow(/incompatível/);
    expect(() => parseUpeKey(key, 2021, 1)).toThrow(/incompatível/);
  });

  it('registra o segundo dia do SSA1 de 2023 e seu gabarito definitivo', async () => {
    const exam = (await upeSource(2023).listExams()).find((item) => item.key === '1:2');
    expect(exam).toMatchObject({
      expectedQuestions: 45,
      externalPrefix: 'upe-ssa1-2023-2',
      sourceUrl: expect.stringContaining(
        '/processo2023/arquivos/ssa1/CADERNO-DE-PROVAS-SSA1-2DIA.pdf',
      ),
      gabaritoUrl: expect.stringContaining(
        '/processo2023/arquivos/ssa1/GABARITO-DEFINITIVO-SSA1-2-DIA.pdf',
      ),
    });
  });

  it('distingue as duas etapas iniciais e valida as variantes do primeiro dia', async () => {
    const exams = await upeSource(2024).listExams();
    expect(
      exams.filter((exam) => exam.phase?.startsWith('SSA1')).map((exam) => exam.expectedQuestions),
    ).toEqual([49, 45]);
    expect(
      exams.filter((exam) => exam.phase?.startsWith('SSA2')).map((exam) => exam.expectedQuestions),
    ).toEqual([51, 45]);
    const stage1Key = [
      '1ª FASE - 2024',
      'GABARITO DEFINITIVO-1ºDIA',
      ...Array.from({ length: 19 }, (_, i) => `${i + 1}   A   ${i + 24}   B`),
      ...Array.from({ length: 4 }, (_, i) => `${i + 20}   C   D`),
      '43 A   44 B   45 E',
    ].join('\n');
    const answers = parseUpeKey(stage1Key, 2024, 1, 1);
    expect([answers.common.get(19), answers.ingles.get(20), answers.espanhol.get(20)]).toEqual([
      'A',
      'C',
      'D',
    ]);
    expect(() => parseUpeKey(stage1Key, 2024, 1, 2)).toThrow(/incompatível/);
  });

  it('valida as duas variantes de língua e preserva a natureza das respostas não singulares', () => {
    const key = parseUpeKey(key2027, 2027, 1);
    expect(key.ingles.get(20)).toBe('multiple');
    expect(key.espanhol.get(20)).toBe('D');
    expect(key.common.size).toBe(39);
    expect(() => parseUpeKey(key2027, 2027, 2)).toThrow(/incompatível/);
    expect(() => parseUpeKey(key2027.replace('20   DE   D', '20   DE'), 2027, 1)).toThrow(/20/);
    const oldKey = [
      '3ª FASE - 2024',
      'GABARITO DEFINITIVO- 2º DIA',
      ...Array.from({ length: 58 }, (_, i) => `${i + 1}  ${i === 21 ? 'E ANULADA' : 'A'}`),
    ].join('\n');
    expect(parseUpeKey(oldKey, 2024, 2).common.get(22)).toBe('annulled');
    expect(() => parseUpeKey(oldKey, 2023, 2)).toThrow(/incompatível/);
  });

  it('detecta marcadores partidos e bloqueia notação, figuras e alternativas não preservadas', () => {
    const key = parseUpeKey(
      [
        '3ª FASE - 2022',
        'GABARITO DEFINITIVO - 2º DIA',
        ...Array.from({ length: 58 }, (_, i) => `${i + 1} A`),
      ].join('\n'),
      2022,
      2,
    );
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        ...Array.from({ length: 58 }, (_, i) =>
          pageXml(
            i + 2,
            [
              ...col(40, 24, ['SSA – 3ª FASE 2º DIA']),
              ...(i === 21
                ? [
                    ...col(40, 36, ['FÍSICA']),
                    ...col(40, 48, [
                      'Nas questões com respostas numéricas, considere os dados abaixo.',
                    ]),
                  ]
                : []),
              ...(i === 21
                ? [
                    ...col(40, 60, ['2'], 12, 6),
                    ...col(46, 60, ['2. Calcule a velocidade nas condições indicadas.']),
                  ]
                : col(40, 60, [`${i + 1}. Calcule a velocidade nas condições indicadas.`])),
              ...col(
                40,
                72,
                i === 22
                  ? ['a) A b) B c) C d) D e) E']
                  : i === 17 || i === 18 || i === 19
                    ? []
                    : ['a) (2) 1/2 c', 'b) 10', 'c) Segunda', 'd) Terceira', 'e) Quarta'],
              ),
              ...(i === 17
                ? col(40, 160, ['As estruturas são apresentadas abaixo:'], 12).concat(
                    col(40, 190, ['OH HO Cl O O OH Cl']),
                    col(40, 220, [
                      'Compare os compostos.',
                      'a) Uma',
                      'b) Duas',
                      'c) Três',
                      'd) Quatro',
                      'e) Cinco',
                    ]),
                  )
                : []),
              ...(i === 18 || i === 19
                ? [
                    ...col(40, 110, ['Abaixo são apresentadas duas fórmulas estruturais.']),
                    ...col(40, 170, ['I II']),
                    ...col(40, 300, [
                      'Compare os compostos.',
                      'a) Uma',
                      'b) Duas',
                      'c) Três',
                      'd) Quatro',
                      'e) Cinco',
                    ]),
                  ]
                : []),
            ],
            i === 18
              ? [[220, 40, 50, 45]]
              : i === 19
                ? [
                    [220, 40, 50, 45],
                    [220, 160, 50, 45],
                  ]
                : [],
          ),
        ),
        pageXml(60, []),
      ]),
    );
    const png = new PNG({ width: 40, height: 40 });
    png.data.fill(255);
    png.data.fill(0, 0, png.data.length / 2);
    const crop = vi.spyOn(pdfLayout, 'cropPng').mockReturnValue(PNG.sync.write(png));
    const rows = (() => {
      try {
        return extractUpe('unused.pdf', key, 2022, 2, pages);
      } finally {
        crop.mockRestore();
      }
    })();
    expect(rows).toHaveLength(58);
    expect(rows[21]?.statement).toBe('Calcule a velocidade nas condições indicadas.');
    expect(rows[21]?.warnings).toContain(
      'fórmula/símbolos: posição de índices ou expoentes não verificada',
    );
    expect(rows[21]?.warnings).toContain('ordem de leitura: constantes da seção não verificadas');
    expect(rows[20]?.alternatives.at(-1)?.text).toBe('Quarta');
    expect(rows[22]?.warnings).toContain(
      'ordem de leitura: alternativas horizontais não separadas',
    );
    expect(rows[17]?.warnings).toContain('estrutura química sem recorte confiável');
    expect(rows[18]?.images).toHaveLength(1);
    expect(rows[18]?.warnings).toContain('quantidade de figuras sem recortes verificados');
    expect(rows[19]?.images).toHaveLength(2);
    expect(rows[19]?.warnings).not.toContain('quantidade de figuras sem recortes verificados');
  });

  it('exclui a variante com duas respostas sem perder a outra língua ou a questão seguinte', () => {
    const question = (n: number) => [
      `${n} . Enunciado completo para a questão.`,
      'a) Primeira',
      'b) Segunda',
      'c) Terceira',
      'd) Quarta',
      'e) Última',
    ];
    const lines = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => question(from + i)).flat();
    const content = [
      ['LÍNGUA PORTUGUESA', ...lines(1, 8)],
      [
        ...question(9),
        '10. Considere o retângulo ABCD representado na imagem.',
        ...question(10).slice(1),
        ...lines(11, 15),
        'Utilize as informações a seguir para resolver as questões 16 e 17.',
        'As áreas dos desertos estão em milhares de quilômetros quadrados.',
        ...lines(16, 17),
      ],
      [
        'Questões de 18 a 23 (Opção Inglês)',
        'Text for questions 18 and 19.',
        'Referência em inglês.',
        ...lines(18, 22),
        ...question(23),
        'Source: example.org. Accessed on: May 7th, 2026.',
      ],
      ['Questões de 18 a 23 (Opção Espanhol)', ...lines(18, 23)],
      [
        'MATEMÁTICA',
        ...lines(24, 29),
        'Com base nesses dados, responda aos itens 30 e 31.',
        '30. Qual é a medida aproximada? Adote .',
        ...question(30).slice(1),
        ...question(31),
      ],
      [
        ...lines(32, 39),
        ...question(40).map((line, i) =>
          i === 1 ? 'a) i = 0,18 A e U = 1,8 V; i = 0 A e U = 0 V 2 2 3 3' : line,
        ),
      ],
      [
        '41. A energia é E = (− 13,6 Z 2 /n 2 ) eV.',
        ...question(41).slice(1),
        '42. Observe os dados no quadro a seguir.',
        'Elemento Características Descoberto em 1940.',
        'Neptúnio Sua obtenção original consta no quadro.',
        ...question(42).slice(1),
        'RASCUNHO',
      ],
      [
        'O relatório descreve as medidas da área.',
        'Use a malha quadriculada ao lado.',
        'Com base nesses dados, responda aos itens 43, 44 e 45.',
        ...lines(43, 45),
      ],
    ];
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, col(40, 30, ['SSA – 3ª FASE 1º DIA'])),
        pageXml(3, []),
        pageXml(4, []),
        ...content.map((rows, i) =>
          pageXml(i + 5, [
            ...col(40, 39, ['SSA', '3ª FASE (2024-2026) 1º DIA'], 0),
            ...col(40, 55, rows, 11),
          ]),
        ),
        pageXml(13, col(40, 45, ['INSTRUÇÕES FORA DA PROVA'])),
      ]),
    );
    const rows = extractUpe('unused.pdf', parseUpeKey(key2027, 2027, 1), 2027, 1, pages);
    expect(rows).toHaveLength(50);
    expect(rows.find((row) => row.number === 1)?.bookletSubject).toBe('Português');
    expect(rows.find((row) => row.number === 24)?.bookletSubject).toBe('Matemática');
    expect(rows.find((row) => row.externalId === 'ingles-21')?.bookletSubject).toBeUndefined();
    expect(rows.find((row) => row.number === 30)?.warnings).toEqual(
      expect.arrayContaining([
        'texto de referência não verificado',
        'fórmula/símbolos: posição de índices ou expoentes não verificada',
      ]),
    );
    expect(rows.find((row) => row.externalId === 'ingles-20')).toBeUndefined();
    expect(rows.find((row) => row.externalId === 'espanhol-20')?.correctLetter).toBe('D');
    expect(rows.find((row) => row.externalId === 'ingles-21')?.correctLetter).toBe('C');
    expect(rows.find((row) => row.externalId === 'ingles-23')?.warnings).toContain(
      'texto de referência misturado às alternativas',
    );
    expect(rows.find((row) => row.number === 15)?.alternatives.at(-1)?.text).toBe('Última');
    expect(rows.find((row) => row.number === 10)?.warnings).toContain(
      'figura sem recorte confiável',
    );
    for (const number of [16, 17])
      expect(rows.find((row) => row.number === number)?.statement).toContain(
        'As áreas dos desertos estão em milhares de quilômetros quadrados.',
      );
    expect(rows.find((row) => row.number === 41)?.warnings).toContain(
      'fórmula/símbolos: posição de índices ou expoentes não verificada',
    );
    expect(rows.find((row) => row.number === 40)?.warnings).toContain(
      'fórmula/símbolos: posição de índices ou expoentes não verificada',
    );
    expect(rows.find((row) => row.number === 42)?.warnings).toContain(
      'quadro/tabela: estrutura não preservada',
    );
    expect(rows.find((row) => row.number === 42)?.alternatives.at(-1)?.text).toBe('Última');
    for (const number of [43, 44, 45]) {
      const row = rows.find((row) => row.number === number)!;
      expect(row.statement).toContain('O relatório descreve as medidas da área.');
      expect(row.warnings).not.toContain('texto de referência não verificado');
      expect(row.warnings).toContain('malha quadriculada de referência não preservada');
    }
    for (const row of rows) expect(row.statement).not.toContain('3ª FASE');
    expect(rows.at(-1)?.alternatives.at(-1)?.text).toBe('Última');
  });
});
