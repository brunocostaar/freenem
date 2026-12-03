import { describe, expect, it } from 'vitest';
import { col, pageXml, pdfXml } from './pdf/fixtures.js';
import { parsePdfXml } from './pdf/layout.js';
import { extractUerj, parseUerjGabarito } from './sources/uerj.js';
import { extractUfmg, parseUfmgGabarito } from './sources/ufmg.js';
import { extractUfpr, parseUfprGabarito, ufprSource } from './sources/ufpr.js';
import { extractUnesp, parseUnespGabarito } from './sources/unesp.js';

describe('UERJ', () => {
  const common = Array.from({ length: 60 }, (_, i) => i + 1).filter((n) => n < 23 || n > 27);
  const languageNumbers = '23 24 25 26 27';
  it('separa os gabaritos de idiomas e lê anulação quebrada em duas linhas', () => {
    const result = parseUerjGabarito(
      `${common.join(' ')}\nANU\nLADA ${common
        .slice(1)
        .map(() => 'A')
        .join(' ')}\n` +
        `ESPANHOL FRANCÊS INGLÊS\n${[languageNumbers, languageNumbers, languageNumbers].join(' ')}\n` +
        'B B B B B C C C C C D D D D D',
    );
    expect(result.common.get(1)).toBe('ANULADA');
    expect(result.common.has(23)).toBe(false);
    expect(result.spanish.get(23)).toBe('B');
    expect(result.english.get(23)).toBe('D');
    expect(() => parseUerjGabarito('1 2\nA B')).toThrow(/incompleto/);
  });

  it('valida os idiomas 12–18 em gabaritos verticais e horizontais', () => {
    const lang = Array.from({ length: 7 }, (_, i) => i + 12);
    const nums = Array.from({ length: 60 }, (_, i) => i + 1).filter((n) => !lang.includes(n));
    const lines = nums.map((n) => `${n} A`);
    const vertical = [
      'ESPANHOL FRANCÊS INGLÊS',
      ...lines,
      ...lang.map((n) => `${n} B  ${n} C  ${n} D`),
    ].join('\n');
    const row = (numbers: number[], answer: string) =>
      [numbers.join(' '), numbers.map(() => answer).join(' ')].join('\n');
    const horizontal = [
      row(nums, 'A'),
      'ESPANHOL FRANCÊS',
      [...lang, ...lang].join(' '),
      'B B B B B B B C C C C C C C',
      'INGLÊS',
      row(lang, 'D'),
    ].join('\n');
    for (const [year, key] of [
      [2022, vertical],
      [2023, horizontal],
    ] as const) {
      const result = parseUerjGabarito(key, year);
      expect(result.common.size).toBe(53);
      expect(result.spanish.get(18)).toBe('B');
      expect(result.french.get(12)).toBe('C');
      expect(result.english.get(12)).toBe('D');
    }
    expect(() => parseUerjGabarito(vertical.replace('12 C', '13 C'), 2022)).toThrow();
    expect(() =>
      parseUerjGabarito(vertical.replace('FRANCÊS INGLÊS', 'INGLÊS FRANCÊS'), 2022),
    ).toThrow();
  });

  it('valida os idiomas deslocados no gabarito de 2019', () => {
    const lang = [24, 25, 26, 27, 28];
    const numbers = Array.from({ length: 60 }, (_, i) => i + 1).filter((n) => !lang.includes(n));
    const pairs = (ns: number[], answer: string) => ns.map((n) => `${n} ${answer}`).join('\n');
    const key = parseUerjGabarito(
      [
        pairs(numbers, 'A'),
        'ESPANHOL',
        pairs(lang, 'B'),
        'FRANCÊS',
        pairs(lang, 'C'),
        'INGLÊS',
        pairs(lang, 'D'),
      ].join('\n'),
      2019,
    );
    expect(key.common.get(23)).toBe('A');
    expect([...key.spanish.keys()]).toEqual(lang);
    expect(key.english.get(28)).toBe('D');
  });

  it('ignora marcadores que vazam da página vizinha sem perder o enunciado', () => {
    const options = ['(A) Primeira', '(B) Segunda', '(C) Terceira', '(D) Quarta'];
    const section = (n: number, heading: string, numbers: number[]) => {
      const questions = numbers.flatMap((number, i) => {
        const top = n === 1 && i === numbers.length - 1 ? 11_230 : 750 + i * 180;
        return [
          { top, left: 30, text: 'QUESTÃO' },
          { top, left: 20, bold: true, text: String(number).padStart(2, '0') },
          ...col(85, top, [
            number === 60
              ? 'Observe abaixo a representação desse sistema.'
              : 'Enunciado da questão deste caderno.',
            ...(number === 1 ? [...options.slice(0, 3), '(d) Quarta'] : options),
          ]),
          ...(heading === 'CIÊNCIAS HUMANAS' && number === 6
            ? col(85, top + 120, [
                'COM BASE NO TEXTO A SEGUIR, RESPONDA ÀS QUESTÕES 07 E 08.',
                'O texto compartilhado descreve a catalase.',
              ])
            : []),
        ];
      });
      const overflow =
        n === 1
          ? [
              { top: 750, left: 610, text: 'QUESTÃO' },
              { top: 750, left: 600, bold: true, text: '33' },
            ]
          : [];
      return pageXml(n, [
        { top: 20, left: 300, text: heading },
        ...questions,
        ...overflow,
        ...(n === 1 ? [{ top: 11_600, left: 85, text: 'Vestibular Estadual 2024' }] : []),
      ]);
    };
    const language = [23, 24, 25, 26, 27];
    const pages = parsePdfXml(
      pdfXml([
        section(
          1,
          'CIÊNCIAS HUMANAS',
          common.filter((number) => number !== 60),
        ),
        section(2, 'LINGUAGENS INGLÊS', language),
        section(3, 'LINGUAGENS ESPANHOL', language),
        section(4, 'BIOLOGIA', [60]),
      ]),
    ).map((page) => ({
      ...page,
      height: 12_000,
      lines: page.lines.map((line) => (line.bold ? { ...line, height: 30 } : line)),
    }));
    const key = (numbers: number[]) => new Map(numbers.map((number) => [number, 'A'] as const));
    const questions = extractUerj(
      'unused.pdf',
      {
        common: key(common),
        english: key(language),
        spanish: key(language),
        french: key(language),
      },
      pages,
    );
    expect(questions[0]?.statement).toBe('Enunciado da questão deste caderno.');
    expect(questions[0]?.bookletSubject).toBeUndefined();
    expect(questions.find(({ number }) => number === 60)?.bookletSubject).toBe('Biologia');
    expect(questions.find(({ number }) => number === 60)?.warnings).toContain(
      'figura sem recorte confiável',
    );
    expect(questions[0]?.alternatives).toHaveLength(4);
    expect(questions[0]?.alternatives.at(-1)).toMatchObject({ letter: 'D', text: 'Quarta' });
    expect(questions.find(({ number }) => number === 60)?.alternatives.at(-1)).toMatchObject({
      letter: 'D',
      text: 'Quarta',
    });
    expect(questions.find(({ number }) => number === 6)?.alternatives.at(-1)?.text).toBe('Quarta');
    for (const number of [7, 8]) {
      expect(questions.find((q) => q.number === number)?.statement).toContain(
        'O texto compartilhado descreve a catalase.',
      );
    }
  });
});

describe('UFMG', () => {
  it('valida o gabarito final e separa inglês, espanhol e a questão discursiva', () => {
    const numbers = Array.from({ length: 45 }, (_, i) => i + 1);
    const keyText = `GABARITO FINAL\n1\nLINGUAGENS\n${numbers.join(' ')}\n${numbers.map(() => 'B').join(' ')}`;
    const key = parseUfmgGabarito(keyText);
    expect(() => parseUfmgGabarito(keyText.replace('FINAL\n1', 'FINAL\n2'))).toThrow(/caderno 1/);
    const question = (number: number, lang?: string) => [
      {
        top: 80,
        left: 45,
        bold: true,
        text: `QUESTÃO ${String(number).padStart(2, '0')}${lang ? ` LÍNGUA ${lang}` : ''}`,
      },
      ...col(45, 105, [
        number === 19
          ? 'Considere a função afim ƒ: , em que ƒ 3 = 7.'
          : number === 20
            ? 'A posição é dada pela função horária ( ) = 3.'
            : number === 3
              ? 'Leia os trechos com atenção às expressões em destaque.'
              : `Enunciado em ${lang ?? 'português'}.`,
        'A) Um',
        'B) Dois',
        'C) Três',
        'D) Quatro',
      ]),
    ];
    const questions = [
      ...numbers.slice(0, 11).map((n) => question(n)),
      ...[12, 13, 14].map((n) => question(n, 'ESPANHOLA')),
      ...[12, 13, 14].map((n) => question(n, 'INGLESA')),
      ...numbers.slice(14).map((n) => question(n)),
      [{ top: 80, left: 45, bold: true, text: 'QUESTÃO DISCURSIVA' }],
    ];
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, []),
        pageXml(3, []),
        ...questions.map((q, i) => pageXml(i + 4, q)),
      ]),
    );
    const out = extractUfmg('unused.pdf', key, pages);
    expect(out).toHaveLength(48);
    expect(out.find((q) => q.number === 3)?.warnings).toContain(
      'destaque tipográfico necessário não preservado',
    );
    expect(out.find((q) => q.number === 19)?.warnings).toContain(
      'fórmula/símbolos: equação com termos ausentes',
    );
    expect(out.find((q) => q.number === 20)?.warnings).toContain(
      'fórmula/símbolos: equação com termos ausentes',
    );
    expect(out.find((q) => q.number === 12)).toMatchObject({
      language: 'ingles',
      correctLetter: 'B',
      statement: 'Enunciado em INGLESA.',
    });
    expect(out.find((q) => q.externalId === 'es-12')).toMatchObject({
      language: 'espanhol',
      correctLetter: 'B',
      statement: 'Enunciado em ESPANHOLA.',
    });
  });
});

describe('UFPR', () => {
  it('uses the 2027 official booklet and its four-choice format', async () => {
    const [exam] = await ufprSource(2027).listExams();
    expect(exam).toMatchObject({
      sourceUrl: 'https://servicos.nc.ufpr.br/documentos/ps2027/provas/definitivo/geral.pdf',
      expectedQuestions: 87,
      expectedAlternatives: 4,
    });
    const make = (first: number, count: number) =>
      Array.from({ length: count }, (_, i) => {
        const n = first + i;
        return n === 80
          ? '*80 - Enunciado'
          : `${String(n).padStart(2, '0')} - Enunciado\n►D) Resposta`;
      }).join('\n');
    const text = `${make(1, 73)}\nINGLÊS\n${make(74, 7)}\nESPANHOL\n${make(74, 7)}\n* Questão anulada`;
    const format = { lastCommon: 73, last: 80, alternatives: 4 };
    const keys = parseUfprGabarito(text, format);
    expect(keys.get('common')?.get(73)).toBe('D');
    expect(keys.get('ingles')?.get(74)).toBe('D');
    expect(keys.get('espanhol')?.get(80)).toBe('ANULADA');
    expect(() => parseUfprGabarito(text.replace('►D)', '►E)'), format)).toThrow(/inválida/);
  });

  it('separa idiomas e distingue anulação de resposta alterada', () => {
    const make = (from: number, through: number) =>
      Array.from({ length: through - from + 1 }, (_, i) => {
        const n = from + i;
        const number = String(n).padStart(2, '0');
        return n === 15
          ? '*15 - Enunciado'
          : n === 90
            ? '**90 -\n►D) Alternativa'
            : `${number} - Enunciado\n►B) Alternativa`;
      }).join('\n');
    const result = parseUfprGabarito(
      `${make(1, 82)}\n* Questão anulada\fESPANHOL\n${make(83, 90)}\fINGLÊS\n${make(83, 90)}`,
    );
    expect(result.get('common')?.get(15)).toBe('ANULADA');
    expect(result.get('common')?.get(82)).toBe('B');
    expect(result.get('ingles')?.get(90)).toBe('D');
    expect(result.get('espanhol')?.get(90)).toBe('D');
  });

  it('lê as alternativas minúsculas e a anulação com dois asteriscos de 2023', () => {
    const block = (from: number, through: number) =>
      Array.from({ length: through - from + 1 }, (_, i) => {
        const n = from + i;
        return n === 84
          ? '**84 - Enunciado'
          : `${String(n).padStart(2, '0')} - Enunciado\n►c) Alternativa`;
      }).join('\n');
    const result = parseUfprGabarito(
      `${block(1, 82)}\fESPANHOL\n${block(83, 90)}\fINGLÊS\n${block(83, 90)}\n` +
        '**Questão anulada.\fPOLONÊS\n83 - Outro enunciado\n►b) Alternativa',
    );
    expect(result.get('common')?.get(1)).toBe('C');
    expect(result.get('ingles')?.get(84)).toBe('ANULADA');
    expect(result.get('espanhol')?.get(84)).toBe('ANULADA');
    expect(result.get('ingles')?.get(90)).toBe('C');
  });

  it('preserva a questão anterior e o texto-base quando o idioma muda na mesma página', () => {
    const options = ['A) Primeira', 'B) Segunda', '►C) Terceira', 'D) Quarta', 'E) Quinta'];
    const marker = (n: string, top: number) => ({
      top,
      left: 35,
      bold: true,
      text: `${n} - Enunciado da questão.`,
    });
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, []),
        pageXml(3, [
          marker('01', 50),
          ...col(35, 70, options),
          ...col(35, 135, [
            'O seguinte texto é referência para',
            'as questões 02 a 03.',
            'Uma leitura compartilhada.',
          ]),
          marker('02', 195),
          ...col(35, 215, options),
          { top: 281, left: 265, bold: true, text: 'LITERATURA' },
          { ...marker('03', 300), text: '03 - Com base na leitura integral do livro, responda.' },
          ...col(35, 320, options),
        ]),
        pageXml(4, [
          { top: 200, left: 265, bold: true, text: 'INGLÊS' },
          ...col(35, 225, [
            'The following text refers to questions 83 and 84.',
            'A shared passage for two questions.',
          ]),
          marker('83', 265),
          ...col(35, 290, options),
          marker('84', 370),
          ...col(35, 395, options),
          { top: 485, left: 265, bold: true, text: 'ESPANHOL' },
          ...col(35, 505, [
            'El texto a continuación es referencia para las cuestiones 83, 84 y 85.',
            'Un texto compartido.',
          ]),
          marker('83', 545),
          ...col(35, 565, options),
          marker('84', 640),
          ...col(35, 660, options),
        ]),
        pageXml(5, [marker('85', 50), ...col(35, 70, options)]),
      ]),
    );
    const [common, portuguese, portugueseNext, english, next, ...spanish] = extractUfpr(
      'unused.pdf',
      new Map([
        [
          'common',
          new Map([
            [1, 'C'],
            [2, 'C'],
            [3, 'C'],
          ]),
        ],
        [
          'ingles',
          new Map([
            [83, 'C'],
            [84, 'C'],
          ]),
        ],
        [
          'espanhol',
          new Map([
            [83, 'C'],
            [84, 'C'],
            [85, 'C'],
          ]),
        ],
      ]),
      pages,
    );
    expect(common?.alternatives.at(-1)?.text).toBe('Quinta');
    expect(portuguese?.statement).toContain('Uma leitura compartilhada.');
    expect(portugueseNext?.statement).toContain('Uma leitura compartilhada.');
    expect(portugueseNext?.subject).toBe('Literatura');
    expect(portugueseNext?.warnings).toContain('obra de referência fora do caderno');
    expect(english?.statement).toContain('A shared passage for two questions.');
    expect(next?.statement).toContain('A shared passage for two questions.');
    expect(next?.alternatives.at(-1)?.text).toBe('Quinta');
    expect(spanish).toHaveLength(3);
    for (const q of spanish) expect(q.statement).toContain('Un texto compartido.');
    expect(english?.alternatives[2]?.text).toBe('Terceira');
  });
});

describe('UNESP', () => {
  it('aceita apenas a versão do gabarito que corresponde ao caderno importado', () => {
    const header = 'VESTIBULAR 2022\nCURSOS DA ÁREA DE BIOLÓGICAS\nVERSÃO 1\nVNSP2105\n';
    const rows = Array.from(
      { length: 90 },
      (_, i) => `${i + 1} - ${i === 2 ? 'ANULADA' : 'E'}`,
    ).join('\n');
    expect(parseUnespGabarito(header + rows).get(3)).toBe('ANULADA');
    expect(() => parseUnespGabarito(header.replace('VERSÃO 1', 'VERSÃO 2') + rows)).toThrow(
      /versão 1/,
    );
  });

  it('lê marcadores brancos e preserva o texto-base com cabeçalho quebrado', () => {
    const choices = ['(A) Um', '(B) Dois', '(C) Três', '(D) Quatro', '(E) Cinco'];
    const question = (n: string, top: number, alternatives = choices) => [
      { top, left: 40, bold: true, font: 2 as const, text: `QUESTÃO ${n}` },
      ...col(40, top + 20, ['Enunciado.', ...alternatives]),
    ];
    const pages = parsePdfXml(
      pdfXml([
        pageXml(1, []),
        pageXml(2, []),
        pageXml(3, [
          ...col(40, 50, [
            'Leia o texto para responder às ques-',
            'tões de 01 a 02.',
            'Texto-base compartilhado.',
          ]),
          ...question('01', 130, ['(A) log 0,12. 0,95', ...choices.slice(1)]),
          ...question('02', 320),
          ...col(40, 410, [
            'Examine os mapas que apresentam a média de anos de',
            'escolaridade para a população de 25 anos ou mais, do ano',
            '2000 e do ano 2017, para responder à questão 03.',
            'Dados dos mapas.',
          ]),
          ...question('03', 480),
        ]),
      ]),
    );
    const out = extractUnesp(
      'unused.pdf',
      new Map([
        [1, 'A'],
        [2, 'B'],
        [3, 'C'],
      ]),
      pages,
    );
    expect(out.map((q) => q.statement.includes('Texto-base compartilhado.'))).toEqual([
      true,
      true,
      false,
    ]);
    expect(out[0]?.warnings).toContain(
      'fórmula/símbolos: base do logaritmo sem posição verificada',
    );
    expect(out[1]?.alternatives).toHaveLength(5);
    expect(out[1]?.alternatives.at(-1)?.text).toBe('Cinco');
    expect(out[2]?.statement).toContain('Examine os mapas');
    expect(out[2]?.statement).toContain('Dados dos mapas.');
  });
});
