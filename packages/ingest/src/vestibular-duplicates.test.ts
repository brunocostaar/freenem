import { expect, it } from 'vitest';
import { vestibularHash } from './vestibular-duplicates.js';

it('deduplica variantes com opções reordenadas, inclusive provas com quatro alternativas', () => {
  const stem = 'Qual é a interpretação correta do argumento do texto acima?';
  const options = ['Condição necessária', 'Contradição', 'Conclusão', 'Premissa'];
  expect(vestibularHash(stem, options, 4)).toBeDefined();
  expect(vestibularHash(stem, options, 4)).toBe(
    vestibularHash(stem.toUpperCase(), [...options].reverse(), 4),
  );
  expect(vestibularHash(stem, options, 4)).not.toBe(
    vestibularHash(stem, ['Contraexemplo', ...options.slice(1)], 4),
  );
  expect(vestibularHash(stem, options.slice(1), 4)).toBeUndefined();
});
