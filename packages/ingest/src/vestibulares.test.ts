import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { classifyVestibular, detectLanguage } from './classify-vestibular.js';
import { assembleQuestions, flowLines } from './pdf/flow.js';
import { col, pageXml, pdfXml, type T } from './pdf/fixtures.js';
import * as layout from './pdf/layout.js';
import { joinParagraphs, mdEscape, mergeRows, parsePdfXml } from './pdf/layout.js';
import { buildQuestion, splitAlternatives } from './pdf/question.js';
import { checkQuality, expectedAlternativesOf } from './quality.js';
import {
  boxedNotes,
  extractFuvest,
  fuvestSource,
  fuvestSpec,
  parseFuvestGabarito,
  type Gabarito,
} from './sources/fuvest.js';
import { layoutWarnings } from './sources/section-warnings.js';
import { extractUfrgs, parseUfrgsGabarito, ufrgsSource } from './sources/ufrgs.js';
import {
  extractUnicamp,
  parseUnicampGabarito,
  unicampLiteratureWarning,
  unicampSource,
} from './sources/unicamp.js';
import { unicampBookletSubject } from './sources/unicamp-disciplines.js';

const L = (letter: string, text: string) => `(${letter}) ${text}`;
const ucol = (left: number, top: number, texts: string[]) => col(left, top, texts, 12, 200);
const alts5 = (p: string) => ['A', 'B', 'C', 'D', 'E'].map((l) => L(l, `${p} alternativa ${l}`));

describe('parsePdfXml', () => {
  it('lê linhas, negrito, entidades e fontes globais (definidas na 1ª página)', () => {
    const xml = pdfXml([
      pageXml(1, [{ top: 50, left: 34, text: 'Ana & Bia', bold: true, font: 1 }]),
      pageXml(2, [
        { top: 20, left: 34, text: 'branco', font: 2 },
        { top: 60, left: 34, text: 'normal' },
      ]),
    ]);
    const pages = parsePdfXml(xml);
    expect(pages).toHaveLength(2);
    expect(pages[0]?.lines[0]).toMatchObject({ text: 'Ana & Bia', bold: true, size: 13 });
    expect(pages[1]?.lines[0]).toMatchObject({ color: '#ffffff', size: 8 });
    expect(pages[1]?.lines[1]).toMatchObject({ bold: false, size: 10, color: '#000000' });
  });
});

describe('mergeRows / joinParagraphs / mdEscape', () => {
  const mk = (top: number, left: number, text: string, width = 40) =>
    ({
      page: 1,
      top,
      left,
      width,
      height: 10,
      text,
      bold: false,
      size: 10,
      color: '#000',
    }) as const;
  it('cola elementos da mesma linha, mesmo com `top` 1px diferente', () => {
    const rows = mergeRows([
      mk(100, 34, 'Instrução:'),
      mk(101, 80, 'As questões'),
      mk(120, 34, 'x'),
    ]);
    expect(rows.map((r) => r.text)).toEqual(['Instrução: As questões', 'x']);
  });
  it('splitBefore separa células de uma grade de alternativas', () => {
    const rows = mergeRows(
      [mk(100, 34, 'a) 1300 km.', 60), mk(100, 200, 'c) 1500 km.', 60)],
      3,
      /^[a-d]\)/,
    );
    expect(rows.map((r) => r.text)).toEqual(['a) 1300 km.', 'c) 1500 km.']);
  });
  it('junta linhas em parágrafos e desfaz a hifenização do Unicamp', () => {
    const a = mk(100, 34, 'a fronteira é essencial-');
    const b = mk(111, 34, 'mente política e tem-');
    const c = mk(122, 34, '-se que');
    const d = mk(160, 34, 'Outro parágrafo.');
    expect(joinParagraphs([a, b, c, d], { softHyphen: true })).toBe(
      'a fronteira é essencialmente política e tem-se que\n\nOutro parágrafo.',
    );
  });
  it('escapa Markdown/KaTeX do texto da prova', () => {
    expect(mdEscape('R$ 5 * 2 _x_')).toBe('R\\$ 5 \\* 2 \\_x\\_');
    expect(mdEscape('1. item')).toBe('1\\. item');
  });
});

describe('splitAlternatives', () => {
  const ln = (text: string, top: number) =>
    ({
      page: 1,
      top,
      left: 34,
      width: 200,
      height: 10,
      text,
      bold: false,
      size: 10,
      color: '#000',
    }) as const;
  it('usa a última cadeia A..E (ignora "(A)" citado no enunciado)', () => {
    const lines = [
      ln('Considere as opções (A) e (B) do texto', 10),
      ln('(A) citada no enunciado', 22),
      ...['A', 'B', 'C', 'D', 'E'].map((x, i) => ln(`(${x}) resp ${x}`, 40 + i * 12)),
    ];
    const r = splitAlternatives(lines, /^\(([A-E])\)\s*/);
    expect(r.stem).toHaveLength(2);
    expect(r.alts.map((a) => a.letter)).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('mantém fórmulas com glifos de codificação incorreta em revisão', () => {
    const stem = 'No triângulo retângulo ܣܤܥ, a hipotenusa mede ͳʹܿ݉.';
    const lines = [stem, ...alts5('Q')].map((text, i) => ({ line: ln(text, 50 + i * 12) }));
    const q = buildQuestion(
      'x.pdf',
      { context: [], lines, slices: [] },
      {
        altRe: /^\(([A-E])\)\s*/,
        expectedAlternatives: 5,
        figures: { images: [], pages: new Map() },
      },
    );
    expect(q.warnings).toContain('fórmula/símbolos: representação pode estar incompleta');
  });
});

describe('FUVEST', () => {
  it('confere as 80 questões e o gabarito retificado da versão V1 de 2027', async () => {
    const [exam] = await fuvestSource({ year: 2027 }).listExams();
    expect(exam).toMatchObject({
      expectedQuestions: 80,
      sourceUrl: expect.stringMatching(/fuvest2027-fase1-prova-V1\.pdf$/),
      gabaritoUrl: expect.stringMatching(/fuvest2027-fase1-gabarito-retificado\.pdf$/),
    });
    const key = parseFuvestGabarito('PROVA V1   PROVA V2\n40 A    80 *    40 C    80 D', 'V1');
    expect([...key]).toEqual([
      [40, 'A'],
      [80, 'ANULADA'],
    ]);
  });

  it('lê a faixa superior antes das duas colunas e separa marcadores legados em negrito', async () => {
    const [exam] = await fuvestSource({ year: 2005 }).listExams();
    expect(exam).toMatchObject({
      expectedQuestions: 100,
      gabaritoUrl: 'https://www.fuvest.br/wp-content/uploads/fuvest_2005_1fase_gab_1.pdf',
    });
    const question = (left: number, top: number, text: string): T[] => [
      { left, top, text, bold: true, width: 125 },
      ...col(left, top + 12, ['a) Um', 'b) Dois', 'c) Três', 'd) Quatro', 'e) Cinco'], 12, 80),
    ];
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, [
          ...question(390, 60, '01 Enunciado superior'),
          ...question(65, 225, '02 Enunciado da esquerda'),
          ...question(313, 225, '03 Enunciado da direita'),
        ]),
        pageXml(3, [
          ...question(65, 90, '04 Enunciado seguinte'),
          ...question(313, 90, '05 Enunciado final'),
        ]),
      ]),
    );
    const questions = extractFuvest('x.pdf', new Map(), pages, true, false, 100, true);
    expect(questions.map((q) => [q.number, q.statement, q.alternatives.at(-1)?.text])).toEqual([
      [1, 'Enunciado superior', 'Cinco'],
      [2, 'Enunciado da esquerda', 'Cinco'],
      [3, 'Enunciado da direita', 'Cinco'],
      [4, 'Enunciado seguinte', 'Cinco'],
      [5, 'Enunciado final', 'Cinco'],
    ]);
  });

  it('usa o caderno oficial de 100 questões em 2006 sem alterar as edições de 90', async () => {
    const [exam] = await fuvestSource({ year: 2006 }).listExams();
    expect(exam).toMatchObject({
      expectedQuestions: 100,
      sourceUrl: 'https://www.fuvest.br/wp-content/uploads/fuvest_2006_1fase_prova_V.pdf',
      gabaritoUrl: 'https://www.fuvest.br/wp-content/uploads/fuvest_2006_1fase_prova_gab.pdf',
    });
    expect((await fuvestSource({ year: 2007 }).listExams())[0]?.expectedQuestions).toBe(90);

    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        ...Array.from({ length: 100 }, (_, i) =>
          pageXml(i + 2, [
            { top: 40, left: 34, text: String(i + 1).padStart(2, '0'), width: 20 },
            ...col(34, 70, [
              'Qual é a alternativa correspondente?',
              'a) Uma',
              'b) Duas',
              'c) Três',
              'd) Quatro',
              'e) Cinco',
            ]),
          ]),
        ),
      ]),
    );
    const key = parseFuvestGabarito(
      'PROVA V                     PROVA K\n50 – B    100 – A      50 – C    100 – C',
      'V',
    );
    expect([...key]).toEqual([
      [50, 'B'],
      [100, 'A'],
    ]);
    const questions = extractFuvest('x.pdf', key, pages, true, false, 100);
    expect(questions).toHaveLength(100);
    expect(questions.at(-1)).toMatchObject({ number: 100, correctLetter: 'A' });
  });

  it('detecta retângulos de nota no SVG e remove o bloco de instruções da alternativa anterior', () => {
    expect(
      boxedNotes(
        '<path style="fill:rgb(100%,100%,100%);stroke:rgb(0%,0%,0%);" d="M 80 145 L 10 145 L 10 120 L 80 120 Z M 80 145 " transform="matrix(1,0,0,-1,0,200)"/>',
      ),
    ).toEqual([{ x0: 10, x1: 80, y0: 55, y1: 80 }]);
    const question = (n: number, top: number): T[] => [
      { left: 60, top, text: `0${n} Enunciado`, bold: true },
      ...col(60, top + 14, ['a) Um', 'b) Dois', 'c) Três', 'd) Quatro', 'e) Cinco']),
    ];
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, [
          ...question(1, 55),
          { left: 60, top: 145, text: 'FÍSICA', bold: true },
          {
            left: 60,
            top: 162,
            text: 'OBSERVAÇÃO (para todas as questões de Física):',
            width: 250,
          },
          { left: 60, top: 175, text: 'Use as constantes impressas.' },
          ...question(2, 205).map((line) => ({
            ...line,
            text: line.text.replace('Enunciado', 'Enunciado com CO , 2 dentro do cilindro.'),
          })),
        ]),
      ]),
    );
    const [first, second] = extractFuvest('x.pdf', new Map(), pages, true, false, 100, true);
    expect(first?.alternatives[4]?.text).toBe('Cinco');
    expect(second?.warnings).toContain(
      'ordem de leitura: instruções da disciplina não preservadas',
    );
    expect(second?.warnings).toContain('fórmula/símbolos: posição de índice não verificada');
  });

  it('atribui a nota em caixa ao marcador aceito, não a um número solto na fórmula', () => {
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, [
          { left: 60, top: 55, text: '01 Enunciado', bold: true },
          { left: 85, top: 75, text: '25' },
          { left: 120, top: 102, text: 'Tabela', width: 40 },
          ...col(60, 140, ['a) Um', 'b) Dois', 'c) Três', 'd) Quatro', 'e) Cinco']),
        ]),
      ]),
    );
    const box = { x0: 115, x1: 190, y0: 98, y1: 122 };
    const image = Buffer.from('tabela');
    const crop = vi.spyOn(layout, 'cropPng').mockReturnValue(image);
    try {
      const [question] = extractFuvest(
        'x.pdf',
        new Map(),
        pages,
        true,
        false,
        100,
        true,
        new Map([[2, [box]]]),
      );
      expect(question?.images).toContain(image);
      expect(question?.statement).not.toContain('Tabela');
    } finally {
      crop.mockRestore();
    }
  });

  it.each([false, true])('separa uma nota da última alternativa (verificável: %s)', (verified) => {
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, [
          { left: 60, top: 55, text: '01', bold: true },
          ...col(60, 80, [
            'Calcule o volume.',
            '(A) 1,1',
            '(B) 2,2',
            '(C) 3,3',
            '(D) 4,4',
            '(E) 6,6',
            'Note e adote:',
            'Densidade: 0,79 g/mL.',
            'Massa molar: 46 g/mol.',
          ]),
          ...(verified ? [] : col(60, 236, ['Energia: 2 x 10 5 J.'])),
        ]),
      ]),
    );
    const [question] = extractFuvest('x.pdf', new Map([[1, 'E']]), pages);
    expect(question?.alternatives.at(-1)?.text).toBe('6,6');
    if (verified) {
      expect(question?.statement).toBe(
        'Calcule o volume.\n\nNote e adote:\n\nDensidade: 0,79 g/mL.\n\nMassa molar: 46 g/mol.',
      );
      expect(question?.warnings).not.toContain(
        'ordem de leitura: nota do caderno requer conferência',
      );
    } else {
      expect(question?.warnings).toContain('ordem de leitura: nota do caderno requer conferência');
    }
  });

  it('bloqueia alternativas desproporcionais, rodapés e afirmações achatadas', () => {
    const question = {
      statement: 'Assinale: ( ) Primeira afirmação. ( ) Segunda afirmação.',
      alternatives: [
        { letter: 'A' as const, text: 'Um' },
        { letter: 'B' as const, text: 'Dois' },
        { letter: 'C' as const, text: 'Três' },
        { letter: 'D' as const, text: 'Quatro Página' },
      ],
      images: [],
      warnings: [],
    };
    expect(layoutWarnings(question)).toHaveLength(2);
    expect(
      layoutWarnings({
        ...question,
        statement: '( ) Primeira.\n\n( ) Segunda.',
        alternatives: [
          ...question.alternatives.slice(0, 3),
          { letter: 'D', text: 'Outro texto. '.repeat(15) },
        ],
      }),
    ).toHaveLength(1);
  });

  it('decodifica só alternativas inteiras isoladas no caderno legado', () => {
    const stem = 'Um polígono convexo tem seis lados. Qual é a soma das medidas pedidas?';
    const choices = ['a) ͵ͳͷ', 'b) ͵ʹͲ', 'c) ͵ʹͷ', 'd) ͵͵Ͳ', 'e) ͵͵ͷ'];
    const key: Gabarito = new Map([
      [1, 'B'],
      [2, 'E'],
    ]);
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, [
          { top: 40, left: 34, text: '01', bold: true, font: 1, width: 15 },
          ...col(34, 70, [stem, ...choices]),
          { top: 260, left: 34, text: '02', bold: true, font: 1, width: 15 },
          ...col(34, 290, [stem, ...choices.slice(0, 4), 'e) ͷ', '͵']),
        ]),
      ]),
    );
    const questions = extractFuvest('x.pdf', key, pages, true, true);
    expect(questions[0]?.alternatives.map((a) => a.text)).toEqual([
      '315',
      '320',
      '325',
      '330',
      '335',
    ]);
    expect(questions[0]?.warnings).toEqual([]);
    expect(questions[1]?.warnings).toContain(
      'fórmula/símbolos: representação pode estar incompleta',
    );
  });

  const gabText = `
      PROVA DE CONHECIMENTOS GERAIS
      GABARITO
       PROVA V1                   PROVA V2
1      E       46    D        1   A     46   C
2      B       47    ANULADA  2   D     47   E
GABARITO DE CORRESPONDÊNCIA
 RESPOSTA PROVA V1
   E         1        82
`;
  it('parseia o gabarito por versão e ignora a tabela de correspondência', () => {
    const g = parseFuvestGabarito(gabText, 'V1');
    expect([...g.entries()]).toEqual([
      [1, 'E'],
      [46, 'D'],
      [2, 'B'],
      [47, 'ANULADA'],
    ]);
    expect(parseFuvestGabarito(gabText, 'V2').get(46)).toBe('C');
    expect(() => parseFuvestGabarito(gabText, 'V9')).toThrow(/Vers/);
  });

  it('lê gabaritos do acervo com prefixo, hífen e anulação por asterisco', () => {
    const archived = `Prova V       Prova K
V 01‐C V 46-B      K 01-A K 46-D
V 02‐* V 47 - E    K 02-E K 47-A
CORRESPONDÊNCIA`;
    expect([...parseFuvestGabarito(archived, 'V')]).toEqual([
      [1, 'C'],
      [46, 'B'],
      [2, 'ANULADA'],
      [47, 'E'],
    ]);
  });

  it('mapeia a resposta usando a coluna do grupo escolhido', () => {
    const grouped = `RESPOSTA GRUPO GRUPO RESPOSTA GRUPO GRUPO
            V K                      V K
      C    01 02               *    46 47`;
    expect([...parseFuvestGabarito(grouped, 'K')]).toEqual([
      [2, 'C'],
      [47, 'ANULADA'],
    ]);
  });

  const page1: T[] = [
    { top: 40, left: 34, text: '01', bold: true, font: 1, width: 15 },
    ...col(34, 70, [
      'Texto-base da primeira questão com bastante conteúdo para o enunciado.',
      'Qual é a resposta correta?',
    ]),
    ...col(34, 110, alts5('Q1')),
    { top: 40, left: 312, text: '02', bold: true, font: 1, width: 15 },
    ...col(312, 70, [
      'Enunciado da segunda questão sobre um tema qualquer da prova.',
      'Assinale a correta:',
    ]),
    ...col(312, 110, alts5('Q2')),
  ];
  const page2: T[] = [
    { top: 20, left: 400, text: 'Concurso Vestibular FUVEST 2025 – Prova V1' },
    { top: 46, left: 88, text: 'TEXTO PARA AS QUESTÕES 03 E 04', width: 140 },
    ...col(34, 65, ['Um texto compartilhado pelas duas questões seguintes.']),
    { top: 100, left: 34, text: '03', bold: true, font: 1, width: 15 },
    ...col(34, 130, ['Primeira pergunta sobre o texto.']),
    ...col(34, 150, alts5('Q3')),
    { top: 100, left: 312, text: '04', bold: true, font: 1, width: 15 },
    ...col(312, 130, ['Segunda pergunta sobre o texto.']),
    ...col(312, 150, alts5('Q4')),
    // marcadores invisíveis (texto branco)
    { top: 100, left: 20, text: '{', font: 2, width: 3 },
    { top: 300, left: 34, text: '#####', font: 2, width: 20 },
  ];
  const pages = parsePdfXml(pdfXml([pageXml(1, page1), pageXml(2, page2)]));
  const gab: Gabarito = new Map([
    [1, 'E'],
    [2, 'B'],
    [3, 'A'],
    [4, 'ANULADA'],
  ]);

  it('lê as colunas na ordem certa, as alternativas e o gabarito', () => {
    const qs = extractFuvest('x.pdf', gab, pages);
    expect(qs.map((q) => q.number)).toEqual([1, 2, 3, 4]);
    expect(qs[0]?.statement).toContain('Texto-base da primeira questão');
    expect(qs[0]?.alternatives.map((a) => a.text)).toEqual(
      ['A', 'B', 'C', 'D', 'E'].map((l) => `Q1 alternativa ${l}`),
    );
    expect(qs[1]?.statement).toContain('segunda questão');
    expect(qs[0]?.correctLetter).toBe('E');
    expect(qs[3]?.annulled).toBe(true);
    expect(qs[3]?.correctLetter).toBeUndefined();
  });
  it('o texto-base "TEXTO PARA AS QUESTÕES 03 E 04" vai para as duas questões; cabeçalho e marcadores brancos somem', () => {
    const qs = extractFuvest('x.pdf', gab, pages);
    for (const n of [2, 3]) {
      expect(qs[n]?.statement).toContain('Um texto compartilhado');
      expect(qs[n]?.statement).not.toContain('#####');
      expect(qs[n]?.statement).not.toContain('Concurso Vestibular');
    }
    expect(qs[2]?.statement).toContain('Primeira pergunta');
    expect(qs[3]?.statement).toContain('Segunda pergunta');
  });
  it('só aceita numeração sequencial (ignora números em negrito fora de ordem)', () => {
    const flows = flowLines(pages, { topMargin: 30, bottomMargin: 20 });
    const raws = assembleQuestions(pages, flows, fuvestSpec);
    expect(raws.map((r) => r.number)).toEqual([1, 2, 3, 4]);
  });

  it('lê marcadores brancos e retoma a coluna esquerda após o bloco da direita', () => {
    const question = (number: string, left: number, top: number): T[] => [
      { text: number, left, top, width: 9, bold: true, font: 2 },
      ...col(left, top + 20, [`Enunciado da questão ${number}.`, ...alts5(number)]),
    ];
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, [
          ...question('01', 56, 40),
          ...question('03', 56, 300),
          ...question('02', 316, 42),
          ...col(316, 150, ['Linha após a última alternativa.', 'Fim da segunda questão.']),
        ]),
      ]),
    );
    const questions = extractFuvest('x.pdf', gab, pages, true);
    expect(questions.map((q) => q.number)).toEqual([1, 2, 3]);
    expect(questions[1]?.statement).toBe('Enunciado da questão 02.');
    expect(questions[2]?.alternatives[0]?.text).toBe('03 alternativa A');
  });

  it('reúne o texto corrido que ocupa as duas colunas depois do último marcador', () => {
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, [
          { top: 45, left: 54, width: 9, text: '01', bold: true, font: 2 },
          ...col(34, 70, ['Enunciado esquerdo.', ...alts5('Q1')]),
          { top: 45, left: 316, width: 9, text: '02', bold: true, font: 2 },
          ...col(312, 70, [
            'Enunciado direito.',
            'Texto direito.',
            'Mais texto direito.',
            ...alts5('Q2'),
          ]),
          { top: 300, left: 54, width: 9, text: '03', bold: true, font: 2 },
          { top: 324, left: 34, width: 271, text: 'A migração tem alcance' },
          { top: 324, left: 308, width: 103, text: 'global.' },
          { top: 350, left: 34, width: 270, text: '(A) A primeira alternativa' },
          { top: 350, left: 308, width: 113, text: 'continua à direita.' },
          ...col(34, 365, alts5('Q3').slice(1)),
        ]),
      ]),
    );
    const questions = extractFuvest('x.pdf', gab, pages, true);
    expect(questions.map((q) => q.number)).toEqual([1, 2, 3]);
    expect(questions[1]?.alternatives.at(-1)?.text).toBe('Q2 alternativa E');
    expect(questions[2]?.statement).toBe('A migração tem alcance global.');
    expect(questions[2]?.alternatives[0]?.text).toBe('A primeira alternativa continua à direita.');
  });

  it('mantém em revisão a questão cuja última alternativa recebe texto de um bloco anterior', () => {
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, [
          { top: 100, left: 315, text: 'Célula direita da tabela anterior.' },
          { top: 300, left: 34, text: '01', bold: true, font: 1, width: 15 },
          ...col(34, 320, ['Enunciado da primeira questão.', ...alts5('Q1')]),
          { top: 300, left: 315, text: '02', bold: true, font: 1, width: 15 },
          ...col(315, 320, ['Enunciado da segunda questão.', ...alts5('Q2')]),
        ]),
      ]),
    );
    const [question] = extractFuvest('x.pdf', gab, pages, true);
    expect(question?.alternatives.at(-1)?.text).toContain('Célula direita');
    expect(question?.warnings).toContain('ordem de leitura: trecho anterior ao enunciado');
  });

  it('não confunde o rodapé do caderno reserva com texto de largura total', () => {
    const marker = (text: string, left: number, top: number): T => ({
      text,
      left,
      top,
      width: 9,
      bold: true,
      font: 2,
    });
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, [
          marker('01', 55, 40),
          ...col(34, 65, ['Enunciado da primeira questão.', ...alts5('Q1')]),
          marker('02', 316, 40),
          ...col(312, 65, ['Enunciado da segunda questão.', 'Segunda linha.', ...alts5('Q2')]),
          marker('03', 55, 620),
          ...col(34, 645, ['Enunciado da última questão.', 'Escolha uma alternativa.']),
          ...col(312, 622, alts5('Q3')),
          { top: 780, left: 270, width: 73, text: 'PAG 02/26 V' },
          { top: 794, left: 269, width: 75, text: 'Caderno Reserva' },
        ]),
      ]),
    );
    const questions = extractFuvest('x.pdf', gab, pages, true);
    expect(questions[2]?.alternatives.map((choice) => choice.text)).toEqual(
      ['A', 'B', 'C', 'D', 'E'].map((letter) => `Q3 alternativa ${letter}`),
    );
  });
});

describe('UNICAMP', () => {
  it('bloqueia referências à obra completa, mas não uma leitura autocontida do excerto', () => {
    expect(
      unicampLiteratureWarning(
        'Literatura',
        'Com base no excerto e no conjunto do romance, responda.',
      ),
    ).toBe('obra de referência fora do caderno');
    expect(
      unicampLiteratureWarning('Literatura', 'Com base no excerto acima, responda.'),
    ).toBeUndefined();
  });
  it('aplica os limites de cada caderno Q e não supõe a disciplina de questões interdisciplinares', () => {
    expect([27, 28, 38, 39].map((n) => unicampBookletSubject(2017, n))).toEqual([
      'Matemática',
      undefined,
      undefined,
      'Biologia',
    ]);
    expect([41, 42].map((n) => unicampBookletSubject(2026, n))).toEqual(['Biologia', 'Matemática']);
    expect(unicampBookletSubject(2021, 42)).toBeUndefined();
  });
  it('cadastra o caderno Q/Y de 2017 com 90 questões', async () => {
    const [exam] = await unicampSource({ year: 2017 }).listExams();
    expect(exam).toMatchObject({
      sourceUrl: expect.stringMatching(/\/f12017QY\.pdf$/),
      gabaritoUrl: expect.stringMatching(/\/gabarito2017\.pdf$/),
      expectedQuestions: 90,
    });
  });
  it('cadastra o caderno Q/Y de 2027 e preserva o texto compartilhado nas questões', async () => {
    const [exam] = await unicampSource({ year: 2027 }).listExams();
    expect(exam).toMatchObject({
      sourceUrl: expect.stringMatching(/\/F1_2027_Q_Y\.pdf$/),
      gabaritoUrl: expect.stringMatching(/\/gabarito_2027_QY\.pdf$/),
      expectedQuestions: 72,
    });
    const choices = ['a) Primeira', 'b) Segunda', 'c) Terceira', 'd) Quarta'];
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, [
          ...col(34, 50, ['Texto para as questões 1 e 2.', 'O trecho é comum às duas.']),
          { top: 130, left: 34, bold: true, text: 'QUESTÃO 1' },
          ...col(34, 155, ['Primeiro enunciado.', ...choices]),
          { top: 270, left: 34, bold: true, text: 'QUESTÃO 2' },
          ...col(34, 295, ['Segundo enunciado.', ...choices]),
        ]),
      ]),
    );
    const questions = extractUnicamp(
      'unused.pdf',
      new Map([
        [1, 'B'],
        [2, 'A'],
      ]),
      pages,
    );
    expect(questions).toHaveLength(2);
    for (const question of questions) {
      expect(question.statement).toContain('O trecho é comum às duas.');
      expect(question.alternatives).toHaveLength(4);
    }
  });
  it('lê as questões 73–90 em cadernos antigos de duas colunas fixas', () => {
    const key = parseUnicampGabarito('PROVAS Q e X\n89 A 90 D\n\fPROVAS R e W\n89 B 90 B', 90);
    expect([...key]).toEqual([
      [89, 'A'],
      [90, 'D'],
    ]);
    const pages = parsePdfXml(
      pdfXml([
        ...Array.from({ length: 88 }, (_, i) =>
          pageXml(i + 1, [{ top: 50, left: 34, bold: true, text: `QUESTÃO ${i + 1}` }]),
        ),
        pageXml(89, [
          { top: 60, left: 309, bold: true, text: 'QUESTÃO 90' },
          ...col(309, 78, [
            'Enunciado direito.',
            'Primeira linha.',
            'Segunda linha.',
            'a) A',
            'b) B',
            'c) C',
            'd) D',
            'Fim direito.',
          ]),
          { top: 170, left: 34, bold: true, text: 'QUESTÃO 89' },
          { top: 188, left: 34, width: 290, text: 'Enunciado esquerdo que toca o vão.' },
          ...col(34, 212, ['a) A', 'b) B', 'c) C', 'd) D']),
        ]),
      ]),
    );
    const questions = extractUnicamp('x.pdf', key, pages, { questions: 90, columnBands: false });
    expect(
      questions
        .slice(-2)
        .map(({ number, correctLetter, alternatives }) => [
          number,
          correctLetter,
          alternatives.length,
        ]),
    ).toEqual([
      [89, 'A', 4],
      [90, 'D', 4],
    ]);
  });

  it('usa somente o caderno Q quando o PDF contém vários gabaritos', () => {
    expect([
      ...parseUnicampGabarito('PROVAS Q e X\n01 B\n02 *\n\fPROVAS R e W\n01 C\n02 D'),
    ]).toEqual([
      [1, 'B'],
      [2, 'ANULADA'],
    ]);
  });

  it('parseia o gabarito (tabela em 4 colunas, "*" = anulada)', () => {
    const g = parseUnicampGabarito(`GABARITO - 1ª FASE
             01   B      19    C        37   A   55   D
             02   A      20    *        38   B   56   B
   * Questão anulada. De acordo com o Art.27 da Resolução 2025, a pontuação
`);
    expect(g.get(1)).toBe('B');
    expect(g.get(19)).toBe('C');
    expect(g.get(20)).toBe('ANULADA');
    expect(g.get(55)).toBe('D');
    expect(g.size).toBe(8);
  });

  const lower = (p: string) => ['a', 'b', 'c', 'd'].map((l) => `${l})  ${p} ${l}`);
  it('lê as duas colunas de alternativas antes do marcador de largura total', () => {
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, [{ top: 50, left: 34, text: 'QUESTÃO 1', bold: true }]),
        pageXml(2, [
          { top: 80, left: 34, text: 'Enunciado que continua na página seguinte.', width: 505 },
          ...col(34, 120, ['a) Esquerda A', 'b) Esquerda B']),
          ...col(309, 120, ['c) Direita C', 'd) Direita D', 'Fim da direita D.']),
          { top: 160, left: 34, text: 'QUESTÃO 2', bold: true },
          { top: 175, left: 34, text: 'Enunciado que ocupa toda a página.', width: 505 },
          ...col(34, 210, ['a) Segunda A', 'b) Segunda B']),
          ...col(309, 210, [
            'c) Segunda C',
            'd) Segunda D',
            'Continuação da segunda D.',
            'Mais texto da segunda D.',
            'Último trecho da segunda D.',
          ]),
        ]),
      ]),
    );
    const questions = extractUnicamp(
      'x.pdf',
      new Map([
        [1, 'C'],
        [2, 'B'],
      ]),
      pages,
    );
    expect(questions[0]?.alternatives.map((a) => a.text)).toEqual([
      'Esquerda A',
      'Esquerda B',
      'Direita C',
      'Direita D Fim da direita D.',
    ]);
    expect(questions[1]?.statement).toBe('Enunciado que ocupa toda a página.');
    expect(questions[1]?.alternatives[2]?.text).toBe('Segunda C');
  });
  const page: T[] = [
    { top: 48, left: 31, text: 'QUESTÃO 1', bold: true, font: 1, width: 66 },
    ...col(31, 70, [
      'Tendo em vista seus conhecimentos, é correto dizer que a fronteira é essencial-',
      'mente política e que o conceito tem-',
      '-se mostrado útil.',
    ]),
    ...col(31, 130, lower('R1')),
    { top: 48, left: 309, text: 'QUESTÃO 2', bold: true, font: 1, width: 66 },
    ...col(309, 70, [
      'Outra pergunta sobre um assunto qualquer.',
      'Segunda linha do enunciado.',
      'Terceira linha do enunciado.',
      'Quarta linha do enunciado.',
      'Quinta linha do enunciado.',
    ]),
    ...col(309, 140, lower('R2')),
    { top: 800, left: 300, text: '1' },
    { top: 600, left: 31, text: 'RASCUNHO' },
  ];
  it('lê QUESTÃO N, alternativas a)–d), desfaz hifenização e descarta rodapé/rascunho', () => {
    const pages = parsePdfXml(pdfXml([pageXml(1, page)]));
    const qs = extractUnicamp(
      'x.pdf',
      new Map([
        [1, 'B'],
        [2, 'ANULADA'],
      ]),
      pages,
    );
    expect(qs.map((q) => q.number)).toEqual([1, 2]);
    expect(qs[0]?.statement).toContain('essencialmente política');
    expect(qs[0]?.statement).toContain('tem-se mostrado');
    expect(qs[0]?.alternatives).toHaveLength(4);
    expect(qs[0]?.alternatives[1]).toEqual({ letter: 'B', text: 'R1 b' });
    expect(qs[0]?.correctLetter).toBe('B');
    expect(qs[1]?.annulled).toBe(true);
    expect(qs[1]?.statement).not.toContain('RASCUNHO');
    expect(qs[0]?.warnings ?? []).toEqual([]);
  });

  it('ignora logotipos na margem do cabeçalho antes de atribuir figuras', () => {
    const pages = parsePdfXml(pdfXml([pageXml(1, page, [[14, 434, 130, 28]])]));
    const questions = extractUnicamp(
      'x.pdf',
      new Map([
        [1, 'A'],
        [2, 'B'],
      ]),
      pages,
    );
    expect(questions).toHaveLength(2);
    expect(questions.flatMap((q) => q.warnings)).not.toContain('figura sem recorte confiável');
  });

  it('remove cabeçalhos espelhados, mas preserva quatro fotos e outra figura perto do topo', () => {
    const pages = parsePdfXml(
      pdfXml([
        pageXml(
          1,
          [
            ...page.filter((line) => line.left === 31),
            { top: 650, left: 309, bold: true, text: 'QUESTÃO 2' },
            ...col(309, 680, ['As fotos mostram opções de resposta.']),
          ],
          [[28, 449, 118, 46]],
        ),
        pageXml(
          2,
          [
            ...col(31, 100, lower('R2')),
            { top: 650, left: 309, bold: true, text: 'QUESTÃO 3' },
            ...col(309, 680, ['O enunciado continua na próxima página.']),
          ],
          [
            [28, 28, 118, 46],
            [110, 38, 110, 55],
            [190, 38, 110, 55],
            [270, 38, 110, 55],
            [350, 38, 110, 55],
          ],
        ),
        pageXml(
          3,
          [
            ...col(31, 300, lower('R3')),
            ...col(309, 500, ['1.', '2.', '3.', '4.', '5.', '6.', '7.', '8.']),
          ],
          [
            [28, 449, 118, 46],
            [41, 52, 152, 100],
          ],
        ),
      ]),
    );
    const png = new PNG({ width: 40, height: 40 });
    png.data.fill(255);
    png.data.fill(0, 0, png.data.length / 2);
    const crop = vi.spyOn(layout, 'cropPng').mockReturnValue(PNG.sync.write(png));
    try {
      const questions = extractUnicamp(
        'unused.pdf',
        new Map([
          [1, 'A'],
          [2, 'B'],
          [3, 'D'],
        ]),
        pages,
      );
      expect(questions.flatMap((q) => q.images)).toHaveLength(5);
      expect(crop.mock.calls.map(([, , box]) => box.y0)).toEqual([110, 185, 265, 345, 36]);
    } finally {
      crop.mockRestore();
    }
  });
});

describe('UFRGS', () => {
  it('registra os quatro dias e o gabarito oficial das edições antigas', async () => {
    const exams = await ufrgsSource({ year: 2019 }).listExams();
    expect(exams.map((exam) => exam.key)).toEqual(['d1', 'd2', 'd3', 'd4']);
    expect(exams[0]?.sourceUrl).toMatch(/\/FIS-LIT-ING\.pdf$/);
    expect(exams[3]?.sourceUrl).toMatch(/\/HIS-MAT\.pdf$/);
    expect(exams[3]?.gabaritoUrl).toBe('https://www.ufrgs.br/vestibular/cv2019/gabaritos/');
  });

  it('registra os cadernos oficiais e o gabarito de 2027', async () => {
    const [day1, day2] = await ufrgsSource({ year: 2027 }).listExams();
    expect(day1?.sourceUrl).toMatch(/\/Provas_Primeiro_Dia_Vestibular_UFRGS_2027\.pdf$/);
    expect(day2?.sourceUrl).toMatch(/\/Prova_Ingles_VestibularUFRGS_2027\.pdf$/);
    expect(day2?.gabaritoUrl).toBe('https://vestibular.ufrgs.br/cv2027/gabaritos/');
  });

  const html = `<html><body><nav>Língua Portuguesa Literatura em Língua Portuguesa História</nav>
  <h2>Língua Portuguesa</h2> 01 B 02 D 03 C 04 C 05 D 06 E
  <h2>Literatura em Língua Portuguesa</h2> 03 A 04 C 05 A 06 B 07 B 08 ANULADA
  <h2>Inglês</h2> 01 A 02 D 03 D 04 B 05 A 06 C</body></html>`;
  it('parseia o gabarito por matéria e descarta as seções só com nome (menu)', () => {
    const g = parseUfrgsGabarito(html);
    expect([...g.keys()]).toEqual(['Português', 'Literatura', 'Inglês']);
    expect(g.get('Português')?.get(2)).toBe('D');
    expect(g.get('Literatura')?.get(8)).toBe('ANULADA');
    expect(g.get('Inglês')?.get(1)).toBe('A');
    expect(
      parseUfrgsGabarito(html.replaceAll('Literatura em', 'Literatura de')).get('Literatura'),
    ).toEqual(g.get('Literatura'));
  });

  it('aceita um marcador sem negrito no caderno de quatro dias e mantém o bloqueio de destaque', () => {
    const p = parsePdfXml(
      pdfXml([
        pageXml(1, [
          { top: 88, left: 112, text: 'LÍNGUA PORTUGUESA', bold: true, font: 1 },
          { top: 120, left: 71, text: '01. Assinale a alternativa com o termo destacado.' },
          ...ucol(92, 145, alts5('P1')),
          { top: 790, left: 76, text: '– CV 2018 – LP' },
        ]),
        pageXml(2, [
          { top: 92, left: 90, text: 'PROVA DE REDAÇÃO', bold: true },
          { top: 120, left: 90, text: 'Proposta da redação' },
        ]),
      ]),
    );
    const [question] = extractUfrgs('x.pdf', gab, { tag: 'd2', fourDayLayout: true }, p);
    expect(question?.alternatives[4]?.text).toBe('P1 alternativa E');
    expect(question).toMatchObject({
      correctLetter: 'B',
      warnings: ['destaque tipográfico necessário não preservado'],
    });
  });

  it('retoma as questões objetivas depois das páginas de redação', () => {
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, [
          { top: 85, left: 112, text: 'LÍNGUA PORTUGUESA', bold: true },
          { top: 120, left: 71, width: 13, text: '01.', bold: true },
          { top: 120, left: 88, text: 'Enunciado anterior à redação.' },
          ...ucol(92, 145, alts5('P1')),
        ]),
        pageXml(2, [
          { top: 85, left: 112, text: 'REDAÇÃO', bold: true },
          { top: 120, left: 71, text: 'Proposta da redação' },
        ]),
        pageXml(3, [{ top: 120, left: 71, text: 'Continuação da proposta' }]),
        pageXml(4, [
          { top: 85, left: 112, text: 'LITERATURA', bold: true },
          { top: 120, left: 71, width: 13, text: '02.', bold: true },
          { top: 120, left: 88, text: 'Enunciado posterior à redação.' },
          ...ucol(92, 145, alts5('L2')),
        ]),
      ]),
    );
    const questions = extractUfrgs('x.pdf', new Map(), { tag: 'd1' }, pages);
    expect(questions.map(({ number, subject }) => [number, subject])).toEqual([
      [1, 'Português'],
      [2, 'Literatura'],
    ]);
    expect(questions[0]?.alternatives[4]?.text).toBe('P1 alternativa E');
    expect(questions[1]?.alternatives[4]?.text).toBe('L2 alternativa E');
  });

  it('calcula a calha sem misturar os blocos objetivos separados pela redação', () => {
    const column = (left: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        top: 300 + i * 12,
        left,
        width: 110,
        text: 'Linha da coluna direita.',
      }));
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, [
          { top: 85, left: 112, text: 'LÍNGUA PORTUGUESA', bold: true },
          { top: 120, left: 71, width: 13, text: '01.', bold: true },
          { top: 120, left: 88, text: 'Enunciado.' },
          ...col(92, 145, alts5('P1'), 12, 100),
          { top: 157, left: 197, width: 150, text: 'combinação de sons' },
          { top: 157, left: 348, width: 36, text: '(l. 23).' },
          { top: 282, left: 319, width: 13, text: '02.', bold: true },
          ...column(333, 9),
        ]),
        pageXml(2, [{ top: 85, left: 112, text: 'REDAÇÃO', bold: true }]),
        pageXml(3, [{ top: 85, left: 112, text: 'LITERATURA', bold: true }, ...column(345, 18)]),
      ]),
    );
    const [question] = extractUfrgs('x.pdf', new Map(), { tag: 'd1' }, pages);
    expect(question?.alternatives[1]?.text).toContain('combinação de sons (l. 23).');
    expect(question?.alternatives[4]?.text).toBe('P1 alternativa E');
  });

  it('preserva os parágrafos de afirmações numeradas com travessão', () => {
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, [
          { top: 85, left: 112, text: 'HISTÓRIA', bold: true },
          { top: 120, left: 71, width: 13, text: '01.', bold: true },
          ...col(88, 133, [
            'Considere as afirmações.',
            'I - Primeira afirmação.',
            'II – Segunda afirmação.',
            'III- Terceira afirmação.',
            ...alts5('H1'),
          ]),
        ]),
      ]),
    );
    const [question] = extractUfrgs('x.pdf', new Map(), { tag: 'd1' }, pages);
    expect(question?.statement).toBe(
      'Considere as afirmações.\n\nI - Primeira afirmação.\n\nII – Segunda afirmação.\n\nIII- Terceira afirmação.',
    );
  });

  it('bloqueia notação desordenada nas provas de exatas do caderno de quatro dias', () => {
    const p = parsePdfXml(
      pdfXml([
        pageXml(1, [
          { top: 88, left: 112, text: 'MATEMÁTICA', bold: true, font: 1 },
          {
            top: 120,
            left: 71,
            text: '01. Dadas as funções reais ( ) = f x e g x, encontre a solução.',
          },
          ...ucol(92, 145, alts5('M1')),
        ]),
      ]),
    );
    const answers = new Map([['Matemática', new Map([[1, 'B' as const]])]]);
    expect(
      extractUfrgs('x.pdf', answers, { tag: 'd4', fourDayLayout: true }, p)[0]?.warnings,
    ).toContain('fórmula/símbolos: representação pode estar incompleta');
  });

  const gutter = (top: number, n: number): T => ({ top, left: 70, text: `${n}.`, width: 17 });
  const page1: T[] = [
    { top: 88, left: 112, text: 'LÍNGUA PORTUGUESA', bold: true, font: 1, width: 130 },
    { top: 115, left: 71, text: 'Instrução: As questões de 01 a 02 estão', width: 200 },
    ...ucol(92, 140, [
      'Primeira linha do texto comum às questões.',
      'Segunda linha do texto comum.',
    ]),
    gutter(140, 1),
    gutter(152, 2),
    { top: 190, left: 71, text: '01.', bold: true, font: 1, width: 16 },
    { top: 190, left: 92, text: 'Assinale a alternativa correta sobre o texto.', width: 200 },
    ...ucol(92, 215, alts5('P1')),
    { top: 190, left: 312, text: '02.', bold: true, font: 1, width: 16 },
    { top: 190, left: 333, text: 'Qual a ideia principal do texto?', width: 200 },
    ...ucol(333, 205, ['Mais uma linha do enunciado.', 'E outra linha do enunciado.']),
    ...ucol(333, 240, alts5('P2')),
    { top: 790, left: 76, text: 'UFRGS-VESTIBULAR/2025-1º DIA' },
  ];
  const page2: T[] = [
    { top: 88, left: 112, text: 'LITERATURA', bold: true, font: 1, width: 130 },
    { top: 120, left: 71, text: '03.', bold: true, font: 1, width: 16 },
    { top: 120, left: 92, text: 'Sobre a obra lida em aula, assinale a correta.', width: 200 },
    ...ucol(92, 145, alts5('L3')),
    { top: 120, left: 312, text: '04.', bold: true, font: 1, width: 16 },
    { top: 120, left: 333, text: 'Outra pergunta de literatura.', width: 200 },
    ...ucol(333, 135, ['Linha extra um.', 'Linha extra dois.']),
    ...ucol(333, 165, alts5('L4')),
  ];
  const pages = parsePdfXml(pdfXml([pageXml(1, page1), pageXml(2, page2)]));
  const gab = parseUfrgsGabarito(html);

  it('identifica a matéria pelo banner, o gabarito por matéria e o texto-base "Instrução"', () => {
    const qs = extractUfrgs('x.pdf', gab, { tag: 'd1' }, pages);
    expect(qs.map((q) => [q.subject, q.number, q.externalId])).toEqual([
      ['Português', 1, 'd1-01'],
      ['Português', 2, 'd1-02'],
      ['Literatura', 3, 'd1-03'],
      ['Literatura', 4, 'd1-04'],
    ]);
    expect(qs[0]?.correctLetter).toBe('B');
    expect(qs[1]?.correctLetter).toBe('D');
    for (const q of qs.slice(0, 2)) {
      expect(q.statement).toContain('Primeira linha do texto comum');
      expect(q.statement).not.toContain('UFRGS-VESTIBULAR');
    }
    // a numeração de linhas do texto ("1.", "2.") não vira questão nem entra no enunciado
    expect(qs[0]?.statement).not.toMatch(/^1\./);
    expect(qs[2]?.statement).not.toContain('texto comum');
    expect(qs[0]?.alternatives.map((a) => a.letter)).toEqual(['A', 'B', 'C', 'D', 'E']);
  });
  it('banner de Inglês vira matéria com idioma e id com o idioma', () => {
    const p = parsePdfXml(
      pdfXml([
        pageXml(1, [
          { top: 88, left: 112, text: 'INGLÊS', bold: true, font: 1, width: 60 },
          { top: 120, left: 71, text: '01.', bold: true, font: 1, width: 16 },
          { top: 120, left: 92, text: 'Choose the best option for the sentence.', width: 200 },
          ...ucol(92, 145, alts5('E1')),
          { top: 120, left: 312, text: '02.', bold: true, font: 1, width: 16 },
          { top: 120, left: 333, text: 'Another question in English.', width: 200 },
          ...ucol(333, 135, ['Extra line one.', 'Extra line two.']),
          ...ucol(333, 165, alts5('E2')),
        ]),
      ]),
    );
    const qs = extractUfrgs('x.pdf', gab, { tag: 'd2' }, p);
    expect(qs[0]).toMatchObject({
      subject: 'Inglês',
      language: 'ingles',
      externalId: 'd2-ingles-01',
      correctLetter: 'A',
    });
    const only = extractUfrgs('x.pdf', gab, { tag: 'd2', languageOnly: true }, pages);
    expect(only).toHaveLength(0); // caderno sem idioma: nada a importar com languageOnly
  });
});

describe('qualidade por instituição', () => {
  const q = (n: number) => ({
    statement:
      'Um enunciado suficientemente longo para não ser considerado truncado pela checagem de qualidade.',
    imageUrls: [],
    alternatives: Array.from({ length: n }, (_, i) => ({
      letter: 'ABCDE'[i]!,
      text: `Resposta ${i}`,
      imageUrl: null,
      isCorrect: i === 1,
    })),
  });
  it('UNICAMP espera 4 alternativas; as demais, 5', () => {
    expect(expectedAlternativesOf('unicamp')).toBe(4);
    expect(expectedAlternativesOf('fuvest')).toBe(5);
    expect(expectedAlternativesOf(undefined)).toBe(5);
    const codes = (n: number, e: number) =>
      checkQuality(q(n), { expectedAlternatives: e }).map((i) => i.code);
    expect(codes(4, 4)).toEqual([]);
    expect(codes(4, 5)).toContain('alternatives_count');
    expect(codes(5, 4)).toContain('alternatives_count');
    expect(checkQuality(q(5)).map((i) => i.code)).toEqual([]);
  });
});

describe('classifyVestibular', () => {
  it('usa a disciplina do caderno sem substituir evidência contrária no texto', () => {
    expect(
      classifyVestibular({ text: 'Assinale a alternativa correta.', bookletSubject: 'Física' }),
    ).toMatchObject({ subject: 'Física', how: 'posicao' });
    const text =
      'A fotossíntese ocorre nos cloroplastos das células vegetais e produz glicose. A respiração celular ocorre nas mitocôndrias.';
    expect(classifyVestibular({ text, bookletSubject: 'Física' })).toEqual(
      classifyVestibular({ text }),
    );
    expect(classifyVestibular({ text, bookletSubject: 'Biologia' })).toMatchObject({
      subject: 'Biologia',
      how: 'posicao',
    });
  });
  it('classifica geometria pelo vocabulário matemático mesmo fora do ENEM', () => {
    const geometry = classifyVestibular({
      text: 'Um deltaedro é um poliedro cujas faces são triângulos equiláteros. Quantas faces tem um deltaedro convexo com 8 vértices?',
    });
    expect(geometry.subject).toBe('Matemática');
    expect(geometry.confidence).toBeGreaterThanOrEqual(0.5);
  });
  it('matéria conhecida pela posição: só infere assuntos', () => {
    const c = classifyVestibular({
      text: 'Uma partícula tem velocidade e aceleração constantes. Calcule a força resultante.',
      subject: 'Física',
    });
    expect(c).toMatchObject({ subject: 'Física', how: 'posicao' });
    expect(c.topics.length).toBeGreaterThan(0);
  });
  it('detecta inglês e espanhol pelo texto', () => {
    const en =
      'The most important thing about the study is that it shows how people are able to learn from their own mistakes and from the experience of others in this field of research.';
    const es =
      'El estudio muestra que las personas pueden aprender de sus errores y de la experiencia de los otros, sobre todo cuando se trata de un tema que les interesa mucho.';
    expect(detectLanguage(en)).toBe('ingles');
    expect(detectLanguage(es)).toBe('espanhol');
    expect(detectLanguage('Texto curto')).toBeNull();
    expect(classifyVestibular({ text: en })).toMatchObject({ subject: 'Inglês', how: 'idioma' });
  });
  it('sem posição: pontua por palavras-chave entre todas as matérias; evidência fraca = sem matéria', () => {
    const bio = classifyVestibular({
      text: 'A fotossíntese ocorre nos cloroplastos das células vegetais e produz glicose a partir de gás carbônico e água. A respiração celular ocorre nas mitocôndrias.',
    });
    expect(bio.subject).toBe('Biologia');
    expect(bio.how).toBe('palavras-chave');
    expect(classifyVestibular({ text: 'Assinale a alternativa correta.' })).toMatchObject({
      subject: null,
      how: 'indefinida',
    });
  });
});
