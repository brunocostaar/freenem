import { queryOptions } from '@tanstack/react-query';
import { essayOpenRouterStatusSchema } from '@freenem/shared';
import { api } from './api';
import { authClient } from './auth-client';

const CONNECTION_PATH = '/api/v1/essays/openrouter';
const CALLBACK_PATH = '/redacao-openrouter';
const FLOW_KEY = 'freenem:essay-openrouter';
const FLOW_TTL_MS = 15 * 60_000;

export const essayOpenRouterStatusQuery = queryOptions({
  queryKey: ['essays', 'openrouter'],
  queryFn: () => api(CONNECTION_PATH, { schema: essayOpenRouterStatusSchema }),
});

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function startOpenRouterConnection() {
  const { data } = await authClient.getSession();
  if (!data?.user) throw new Error('Entre na sua conta do freenem para conectar o OpenRouter.');

  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const callback = new URL(CALLBACK_PATH, window.location.origin);
  callback.searchParams.set('state', state);
  const authorize = new URL('https://openrouter.ai/auth');
  authorize.search = new URLSearchParams({
    callback_url: callback.href,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: 'S256',
    key_label: 'freenem',
  }).toString();

  sessionStorage.setItem(
    FLOW_KEY,
    JSON.stringify({ verifier, state, userId: data.user.id, createdAt: Date.now() }),
  );
  window.location.assign(authorize);
}

export async function completeOpenRouterConnection() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  window.history.replaceState(window.history.state, '', url.pathname);

  const stored = sessionStorage.getItem(FLOW_KEY);
  sessionStorage.removeItem(FLOW_KEY);
  if (!code) throw new Error('A conexão com o OpenRouter não foi autorizada.');
  const flow = stored
    ? (JSON.parse(stored) as { verifier: string; state: string; userId: string; createdAt: number })
    : null;
  if (!flow || !state || flow.state !== state || Date.now() - flow.createdAt > FLOW_TTL_MS) {
    throw new Error('A conexão com o OpenRouter expirou ou é inválida. Tente conectar novamente.');
  }
  return api(CONNECTION_PATH, {
    body: { code, verifier: flow.verifier, userId: flow.userId },
    schema: essayOpenRouterStatusSchema,
  });
}

export const disconnectOpenRouter = () =>
  api(CONNECTION_PATH, { method: 'DELETE', schema: essayOpenRouterStatusSchema });
