import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.each([[''], ['--dry-run']])('rejeita --application sem valor (%j)', (next) => {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'src/cli.ts',
      'enem-inep',
      '--years',
      '1900',
      '--application',
      ...(next ? [next] : []),
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: 'postgres://localhost:1/freenem' },
      timeout: 10_000,
    },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('--application exige um valor');
});

it.each([['--pdf'], ['--gabarito']])('exige um ano para %s em --archive', (custom) => {
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'src/cli.ts', 'fuvest', '--archive', custom, 'personalizado.pdf'],
    {
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: 'postgres://localhost:1/freenem' },
      timeout: 10_000,
    },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('--archive com arquivos personalizados exige exatamente um ano');
});

it('rejeita um ano indisponível quando a instituição é explícita', () => {
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'src/cli.ts', 'ufmg', '--archive', '--years', '2025,2024', '--dry-run'],
    {
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: 'postgres://localhost:1/freenem' },
      timeout: 10_000,
    },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('UFMG 2024: edição não cadastrada');
});
