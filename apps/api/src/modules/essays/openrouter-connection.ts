import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../db/index.js';
import { env } from '../../env.js';
import { AppError } from '../../lib/app-error.js';

const connections = schema.essayOpenRouterConnections;
const encryptionKey = env.OPENROUTER_ENCRYPTION_KEY
  ? Buffer.from(env.OPENROUTER_ENCRYPTION_KEY, 'hex')
  : null;
const keyResponseSchema = z.object({ key: z.string().min(1) });

export async function getOpenRouterConnection(userId: string) {
  if (!encryptionKey) return undefined;
  const [row] = await db
    .select({ encryptedKey: connections.encryptedKey })
    .from(connections)
    .where(eq(connections.userId, userId));
  return row?.encryptedKey;
}

export async function getOpenRouterStatus(userId: string) {
  return {
    enabled: encryptionKey !== null,
    connected: Boolean(await getOpenRouterConnection(userId)),
  };
}

export async function connectOpenRouter(userId: string, code: string, verifier: string) {
  if (!encryptionKey) {
    throw new AppError(
      503,
      'OPENROUTER_DISABLED',
      'A conexão com o OpenRouter não está disponível.',
    );
  }
  let apiKey: string;
  try {
    const response = await fetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code,
        code_verifier: verifier,
        code_challenge_method: 'S256',
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        throw new AppError(
          422,
          'OPENROUTER_EXCHANGE_REJECTED',
          'A autorização do OpenRouter é inválida ou expirou. Tente conectar novamente.',
        );
      }
      throw new Error('OpenRouter exchange failed');
    }
    apiKey = keyResponseSchema.parse(await response.json()).key;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      502,
      'OPENROUTER_EXCHANGE_FAILED',
      'Não foi possível conectar ao OpenRouter. Tente novamente.',
    );
  }

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
  cipher.setAAD(Buffer.from(userId));
  const ciphertext = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
  const encryptedKey = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
  await db
    .insert(connections)
    .values({ userId, encryptedKey })
    .onConflictDoUpdate({ target: connections.userId, set: { encryptedKey } });
  return { enabled: true, connected: true };
}

export function decryptOpenRouterKey(userId: string, encryptedKey: string): string {
  if (!encryptionKey) throw new Error('OpenRouter is disabled');
  const bytes = Buffer.from(encryptedKey, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(userId));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}

export async function disconnectOpenRouter(userId: string, expectedKey?: string) {
  await db
    .delete(connections)
    .where(
      and(
        eq(connections.userId, userId),
        expectedKey === undefined ? undefined : eq(connections.encryptedKey, expectedKey),
      ),
    );
  return { enabled: encryptionKey !== null, connected: false };
}
