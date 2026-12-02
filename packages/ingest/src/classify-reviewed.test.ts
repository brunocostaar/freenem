import { describe, expect, it } from 'vitest';
import {
  reviewedClassificationSchema,
  reviewedContentHash,
  reviewedDecision,
} from './classify-reviewed.js';

const row = {
  statement: 'Leia o trecho e assinale a alternativa que melhor descreve o argumento central.',
  imageUrls: [],
  subjectId: null,
  institution: 'unicamp',
  importWarnings: ['matéria não identificada'],
  alternatives: ['Primeira', 'Segunda', 'Terceira', 'Quarta'].map((text, i) => ({
    text,
    letter: 'ABCD'[i]!,
    imageUrl: null,
    isCorrect: i === 0,
  })),
};
const taxonomy = new Map([
  ['portugues', { id: 'port', topics: new Map([['interpretacao-de-texto', 'reading']]) }],
]);
const entry = {
  sha256: reviewedContentHash(row.statement, row.alternatives),
  subject: 'portugues',
  topics: ['interpretacao-de-texto'],
  confidence: 0.9,
  integrity: {
    completeAndCoherent: true,
    noMojibake: true,
    noMergedQuestions: true,
    noMissingReferences: true,
    noExternalMaterial: true,
  },
};

describe('classificação revisada', () => {
  it('normaliza Unicode, quebras de linha, bordas e ordem das letras', () => {
    const choices = [
      { letter: 'A', text: 'não' },
      { letter: 'B', text: 'sim' },
    ];
    expect(reviewedContentHash('ação\r\nlinha ', choices)).toBe(
      reviewedContentHash(' ação\nlinha', [...choices].reverse()),
    );
  });

  it('valida o arquivo e rejeita tópicos repetidos e hash inválido', () => {
    const parse = (item: unknown) =>
      reviewedClassificationSchema.safeParse({ version: 1, entries: { 'unicamp-1': item } });
    expect(parse(entry).success).toBe(true);
    expect(parse({ ...entry, sha256: 'invalid' }).success).toBe(false);
    expect(parse({ ...entry, topics: [...entry.topics, ...entry.topics] }).success).toBe(false);
  });

  it('recupera matéria e tópicos quando só a classificação bloqueia a questão', () => {
    expect(reviewedDecision(row, entry, taxonomy)).toEqual({
      kind: 'classify',
      subjectId: 'port',
      topicIds: ['reading'],
    });
  });

  it('não modifica texto alterado, questões já classificadas ou outros bloqueios', () => {
    const variants = [
      { ...row, statement: row.statement + ' Outro enunciado.' },
      { ...row, alternatives: row.alternatives.map((a) => ({ ...a, text: a.text + '.' })) },
      { ...row, alternatives: row.alternatives.map((a) => ({ ...a, isCorrect: false })) },
      { ...row, importWarnings: [...row.importWarnings, 'fórmula incompleta'] },
      { ...row, subjectId: 'port', importWarnings: [] },
    ];
    for (const variant of variants) {
      expect(reviewedDecision(variant, entry, taxonomy)).toEqual({ kind: 'skip' });
    }
  });

  it('permite recortes verificados e continua bloqueando imagens ausentes', () => {
    const withCrop = { ...row, imageUrls: ['storage://figure.png'] };
    expect(reviewedDecision(withCrop, entry, taxonomy, () => false)).toMatchObject({
      kind: 'classify',
    });
    expect(reviewedDecision(withCrop, entry, taxonomy, () => true)).toEqual({ kind: 'skip' });
  });

  it('não aceita tópicos fora da matéria nem matéria fora da taxonomia', () => {
    expect(reviewedDecision(row, { ...entry, topics: ['optica'] }, taxonomy)).toEqual({
      kind: 'skip',
    });
    expect(reviewedDecision(row, { ...entry, subject: 'fisica' }, taxonomy)).toEqual({
      kind: 'skip',
    });
  });

  it('mantém os avisos existentes e registra incerteza ou integridade insuficiente', () => {
    expect(reviewedDecision(row, { ...entry, confidence: 0.89 }, taxonomy)).toEqual({
      kind: 'block',
      warnings: ['matéria não identificada', 'classificação incerta'],
    });
    const needsExternalMaterial = {
      ...entry,
      integrity: { ...entry.integrity, noExternalMaterial: false },
    };
    expect(reviewedDecision(row, needsExternalMaterial, taxonomy)).toEqual({
      kind: 'block',
      warnings: ['matéria não identificada', 'revisão do texto: material externo necessário'],
    });
  });
});
