import path from 'node:path';
import dotenv from 'dotenv';
import { EnvSchema } from './schemas.js';
import type { Effort } from './types.js';

export interface Env {
  judgeModel: string | null;
  judgeEffort: Effort;
  dbPath: string;
  /** Whether the key is set; never the key itself. */
  hasApiKey: boolean;
}

/**
 * Reads `.env` from the working directory and validates it. The API key stays in process.env,
 * where the SDK finds it; this object does not carry it, so it cannot leak into logs.
 */
export function loadEnv(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): Env {
  dotenv.config({ path: path.join(cwd, '.env'), quiet: true });
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid .env (fields: ${fields}). See .env.example.`);
  }
  const e = parsed.data;
  return {
    judgeModel: e.JUDGE_MODEL ?? null,
    judgeEffort: e.JUDGE_EFFORT,
    dbPath: path.resolve(cwd, e.DB_PATH),
    hasApiKey: Boolean(e.ANTHROPIC_API_KEY),
  };
}
