import { createHash } from 'node:crypto';

const normalize = (text: string) =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

export function vestibularHash(statement: string, alternatives: string[], expected: number) {
  const stem = normalize(statement);
  const options = alternatives.map(normalize).sort();
  if (stem.length < 30 || options.length !== expected || options.some((option) => !option)) return;
  return createHash('sha256')
    .update(JSON.stringify([stem, options]))
    .digest('hex');
}
