import { env } from '../../env.js';
import { ClaudeCorrector, MockCorrector, type EssayCorrector } from './corrector.js';
import { DeepSeekCorrector } from './deepseek.js';

let override: EssayCorrector | null = null;
let cached: EssayCorrector | null = null;

/**
 * Corretor ativo: DeepSeek se houver DEEPSEEK_API_KEY, senão Claude se houver ANTHROPIC_API_KEY,
 * senão o mock de demonstração, quando habilitado explicitamente.
 */
export function getCorrector(): EssayCorrector {
  if (override) return override;
  cached ??= env.DEEPSEEK_API_KEY
    ? new DeepSeekCorrector(env.DEEPSEEK_API_KEY, env.DEEPSEEK_MODEL, env.DEEPSEEK_BASE_URL)
    : env.ANTHROPIC_API_KEY
      ? new ClaudeCorrector(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL, env.ANTHROPIC_EFFORT)
      : env.ESSAY_DEMO_MODE
        ? new MockCorrector()
        : null;
  if (!cached) {
    throw new Error(
      'Configure DEEPSEEK_API_KEY ou ANTHROPIC_API_KEY para corrigir redações, ou defina ESSAY_DEMO_MODE=true para usar a demonstração.',
    );
  }
  return cached;
}

/** Só para testes: troca o corretor (null restaura o padrão). */
export function setCorrectorForTests(c: EssayCorrector | null) {
  override = c;
}
