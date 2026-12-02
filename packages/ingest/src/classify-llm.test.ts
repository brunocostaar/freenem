import { describe, expect, it, vi } from 'vitest';
import type { ReviewInput } from './auto-review.js';
import { classifyWithLlm, createLlmClassifier, isLlmRecoveryCandidate } from './classify-llm.js';

const q: ReviewInput = {
  statement:
    'Considere o seguinte excerto e selecione a alternativa que melhor sintetiza o argumento central.',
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
const output = {
  subject: 'Português',
  topics: ['interpretacao'],
  confidence: 0.95,
  integrity: {
    completeAndCoherent: true,
    noMojibake: true,
    noMergedQuestions: true,
    noMissingReferences: true,
  },
};

function mockClient(input: unknown, name = 'classificar') {
  const create = vi.fn().mockResolvedValue({ content: [{ type: 'tool_use', name, input }] });
  const predict = createLlmClassifier({ messages: { create } }, 'model', [
    {
      name: 'Português',
      id: 'port',
      topics: [{ id: 'reading', name: 'Interpretação', slug: 'interpretacao' }],
    },
    { name: 'Física', id: 'fis', topics: [{ id: 'optics', name: 'Óptica', slug: 'optica' }] },
  ]);
  return { create, predict };
}

describe('recuperação de classificação por LLM', () => {
  it('desativa sem a chave mesmo quando foi solicitado um lote', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    try {
      await expect(
        classifyWithLlm({ limit: 1, agreement: 'inexistente.json' }),
      ).resolves.toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('seleciona apenas rascunhos com bloqueio de classificação e checagens locais limpas', () => {
    expect(isLlmRecoveryCandidate(q)).toBe(true);
    expect(
      isLlmRecoveryCandidate({
        ...q,
        subjectId: 'port',
        importWarnings: ['classificação incerta'],
      }),
    ).toBe(true);
    expect(isLlmRecoveryCandidate({ ...q, subjectId: 'port', importWarnings: [] })).toBe(false);
    expect(isLlmRecoveryCandidate({ ...q, importWarnings: ['figura sem recorte confiável'] })).toBe(
      false,
    );
    expect(isLlmRecoveryCandidate({ ...q, alternatives: [] })).toBe(false);
    expect(isLlmRecoveryCandidate({ ...q, imageUrls: ['storage://figure.png'] })).toBe(false);
  });

  it('retorna IDs da taxonomia para uma resposta confiante e íntegra, sem enviar o gabarito', async () => {
    const { create, predict } = mockClient(output);
    await expect(predict(q)).resolves.toMatchObject({
      subjectId: 'port',
      topicIds: ['reading'],
      passesGate: true,
    });
    const request = create.mock.calls[0]![0];
    expect(request.messages[0].content).toContain('Quarta');
    expect(request.messages[0].content).not.toContain('isCorrect');
    expect(request.system).not.toContain(q.statement);
  });

  it.each([
    [{ ...output, subject: 'Desconhecida' }],
    [{ ...output, topics: ['interpretacao', 'optica'] }],
    [{ ...output, topics: ['interpretacao', 'interpretacao'] }],
    [{ ...output, confidence: 1.1 }],
    [{ ...output, integrity: { ...output.integrity, noMissingReferences: 'true' } }],
  ])('rejeita saída inválida %#', async (invalid) => {
    await expect(mockClient(invalid).predict(q)).resolves.toBeUndefined();
  });

  it('só aceita o resultado da ferramenta prevista', async () => {
    await expect(mockClient(output, 'other').predict(q)).resolves.toBeUndefined();
  });

  it.each(Object.keys(output.integrity))('mantém o bloqueio se %s falhar', async (key) => {
    const result = await mockClient({
      ...output,
      integrity: { ...output.integrity, [key]: false },
    }).predict(q);
    expect(result?.passesGate).toBe(false);
  });

  it('mantém o bloqueio quando a confiança é baixa', async () => {
    await expect(mockClient({ ...output, confidence: 0.89 }).predict(q)).resolves.toMatchObject({
      passesGate: false,
    });
  });
});
