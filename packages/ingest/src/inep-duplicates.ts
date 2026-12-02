import { createHash } from 'node:crypto';
import type { EnemArea } from '@freenem/shared';
import type { InepLanguage } from './sources/inep-editions.js';
import type { ItemRow } from './tri.js';

export interface InepAnswer {
  id: string;
  number: number;
  area: EnemArea;
  language?: InepLanguage;
  answer: string;
}

const AREAS: EnemArea[] = ['linguagens', 'humanas', 'natureza', 'matematica'];

/** Identifica o caderno em cada área pelo vetor do gabarito, não por coincidências isoladas. */
export function matchItemCodes(rows: ItemRow[], questions: InepAnswer[], color: string) {
  const out = new Map<string, string>();
  for (const area of AREAS) {
    const qs = questions.filter((q) => q.area === area);
    const byBooklet = new Map<string, ItemRow[]>();
    for (const row of rows) {
      if (row.area !== area || row.color !== color.toUpperCase() || !row.item || !row.prova)
        continue;
      const booklet = byBooklet.get(row.prova);
      if (booklet) booklet.push(row);
      else byBooklet.set(row.prova, [row]);
    }
    const position = (q: InepAnswer) => ((q.number - 1) % 45) + 1;
    const modes = [
      (q: InepAnswer) => q.number,
      (q: InepAnswer) => position(q) + 45 * AREAS.indexOf(q.area),
      position,
      (q: InepAnswer) => position(q) + (area === 'linguagens' && q.language !== 'ingles' ? 5 : 0),
    ];
    let bestSize = 0;
    let best: Map<string, string>[] = [];
    for (const booklet of byBooklet.values()) {
      for (const mode of modes) {
        const found = new Map<string, string>();
        for (const q of qs) {
          const lang = q.language === 'ingles' ? 0 : q.language === 'espanhol' ? 1 : null;
          const matches = booklet.filter(
            (r) => r.position === mode(q) && r.lang === lang && r.answer === q.answer,
          );
          if (matches.length === 1) found.set(q.id, matches[0]!.item);
        }
        if (found.size > bestSize) {
          bestSize = found.size;
          best = [found];
        } else if (found.size === bestSize) best.push(found);
      }
    }
    if (bestSize < Math.max(20, Math.ceil(qs.length * 0.9))) continue;
    for (const [id, code] of best[0]!) {
      if (best.every((c) => c.get(id) === code)) out.set(id, code);
    }
  }
  return out;
}

const normalize = (text: string) =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/** Enunciados genéricos ou compartilhados só contam com opções também correspondentes. */
export function statementHash(statement: string, alternatives: string[]): string | undefined {
  const stem = normalize(statement);
  const options = alternatives.map(normalize);
  if (stem.length < 30 || options.length !== 5 || options.some((option) => !option)) return;
  return createHash('sha256')
    .update(JSON.stringify([stem, options.sort()]))
    .digest('hex');
}
