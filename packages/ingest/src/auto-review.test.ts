import { describe, expect, it } from 'vitest';
import { decideReview, type ReviewInput } from './auto-review.js';
import { detectFigures } from './pdf/question.js';
import { pageXml, pdfXml } from './pdf/fixtures.js';
import { parsePdfXml } from './pdf/layout.js';

const STATEMENT =
  'Um posto de combustível vende 10.000 litros de álcool por dia, e o proprietário percebeu uma relação entre preço e vendas.';

const letters = (n: number) => ['A', 'B', 'C', 'D', 'E'].slice(0, n);
const ok = (over: Partial<ReviewInput> = {}, n = 5): ReviewInput => ({
  statement: STATEMENT,
  imageUrls: [],
  subjectId: 'subj-1',
  institution: 'enem',
  alternatives: letters(n).map((letter, i) => ({
    letter,
    text: `Resposta ${letter}`,
    imageUrl: null,
    isCorrect: i === 1,
  })),
  ...over,
});

describe('decideReview', () => {
  it('não publica quando o gráfico citado não foi encontrado no PDF', () => {
    const statement =
      'Observe o gráfico a seguir e identifique o intervalo em que a taxa foi maior.';
    const [page] = parsePdfXml(pdfXml([pageXml(1, [{ top: 40, left: 50, text: statement }])]));
    const stem = page!.lines;
    const figures = detectFigures(
      [{ page: 1, box: { x0: 40, x1: 550, y0: 30, y1: 80 }, lines: stem, images: [] }],
      { stem, alts: [] },
      ['Um', 'Dois', 'Três', 'Quatro', 'Cinco'],
      statement,
    );
    expect(
      decideReview(
        ok({
          statement,
          institution: 'fuvest',
          imageUrls: figures.boxes.map(() => 'storage://question-text.png'),
          importWarnings: figures.warnings,
        }),
      ).publish,
    ).toBe(false);
    expect(figures.boxes).toEqual([]);
  });
  it('mantém em rascunho quando o recorte vetorial foi inferido sem verificar a figura', () => {
    const warnings = ['figura vetorial recortada (rótulos removidos do texto)'];
    const input = ok({ institution: 'fuvest', imageUrls: ['storage://figure.png'] });
    expect(decideReview({ ...input, importWarnings: warnings })).toEqual({
      publish: false,
      reasons: warnings,
    });
  });
  it('mantém em rascunho questões com avisos do importador, mesmo com texto e gabarito íntegros', () => {
    const warnings = [
      'possível figura (recorte do enunciado, não detectada com certeza)',
      'figura sem recorte confiável',
      'fórmula/símbolos: representação pode estar incompleta',
    ];
    expect(decideReview({ ...ok(), importWarnings: warnings })).toEqual({
      publish: false,
      reasons: warnings,
    });
  });
  it('publica questão íntegra (ENEM 5 alternativas)', () => {
    expect(decideReview(ok())).toEqual({ publish: true, reasons: [] });
  });
  it('bloqueia um recorte legado do INEP mesmo quando o arquivo existe', () => {
    const legacy = 'storage://vestibulares/enem/2022/2ac2ccc53024ea8b.png';
    const embedded = 'storage://vestibulares/enem/2022/embedded-v1/2ac2ccc53024ea8b.png';
    const opts = { imageMissing: () => false };
    expect(decideReview(ok({ imageUrls: [legacy] }), opts)).toEqual({
      publish: false,
      reasons: ['legacy_inep_image'],
    });
    expect(decideReview(ok({ imageUrls: [embedded] }), opts).publish).toBe(true);
  });
  it('UNICAMP com 4 alternativas é íntegra; ENEM com 4 não', () => {
    expect(decideReview(ok({ institution: 'unicamp' }, 4)).publish).toBe(true);
    expect(decideReview(ok({}, 4)).reasons).toContain('alternatives_count');
  });
  it('respeita o número de alternativas da edição da UFPR', () => {
    expect(decideReview(ok({ institution: 'ufpr', year: 2027 }, 4)).publish).toBe(true);
    expect(decideReview(ok({ institution: 'ufpr', year: 2026 }, 4)).reasons).toContain(
      'alternatives_count',
    );
    expect(decideReview(ok({ institution: 'ufpr', year: 2027 }, 5)).reasons).toContain(
      'alternatives_count',
    );
  });
  it('sem matéria fica em draft', () => {
    expect(decideReview(ok({ subjectId: null }))).toEqual({
      publish: false,
      reasons: ['no_subject'],
    });
  });
  it('enunciado vazio, sem gabarito ou com gabarito múltiplo ficam em draft', () => {
    expect(decideReview(ok({ statement: ' ' })).reasons).toContain('statement_empty');
    const none = ok();
    none.alternatives.forEach((a) => (a.isCorrect = false));
    expect(decideReview(none).reasons).toContain('no_correct');
    const many = ok();
    many.alternatives.forEach((a) => (a.isCorrect = true));
    expect(decideReview(many).reasons).toContain('multiple_correct');
  });
  it('alternativa vazia e imagem quebrada/ausente ficam em draft', () => {
    const empty = ok();
    empty.alternatives[0] = { letter: 'A', text: '', imageUrl: null, isCorrect: false };
    expect(decideReview(empty).reasons).toContain('alternative_empty');
    expect(decideReview(ok({ imageUrls: ['storage://x/broken-image.png'] })).reasons).toContain(
      'broken_image',
    );
    expect(
      decideReview(ok({ imageUrls: ['storage://x/a.png'] }), { imageMissing: () => true }).reasons,
    ).toContain('broken_image');
  });
  it('problemas de qualidade (enunciado truncado) impedem a publicação', () => {
    expect(decideReview(ok({ statement: 'O fenômeno decorre da' })).reasons).toContain(
      'statement_short',
    );
  });
});
