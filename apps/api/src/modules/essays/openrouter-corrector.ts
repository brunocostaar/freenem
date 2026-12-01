import type { CorrectorInput, EssayCorrector } from './corrector.js';
import { buildDeepSeekRequest, readChatCompletion, type ChatCompletion } from './deepseek.js';

export class OpenRouterKeyRejected extends Error {}
export class OpenRouterCreditRequired extends Error {}

export class OpenRouterCorrector implements EssayCorrector {
  readonly isDemo = false;

  constructor(
    private apiKey: string,
    private model: string,
  ) {}

  async correct(input: CorrectorInput) {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(buildDeepSeekRequest(input, this.model)),
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status === 401) throw new OpenRouterKeyRejected();
    if (response.status === 402) throw new OpenRouterCreditRequired();
    if (!response.ok) throw new Error('OpenRouter correction failed');
    return readChatCompletion((await response.json()) as ChatCompletion, this.model);
  }
}
