const ROOT = 'vestibulares/enem/';

export function inepFigureKey(year: number, hash: string): string {
  return `${ROOT}${year}/embedded-v1/${hash}.png`;
}

export function isLegacyInepImage(ref: string): boolean {
  return /^storage:\/\/vestibulares\/enem\/\d{4}\/[^/]+$/.test(ref);
}
