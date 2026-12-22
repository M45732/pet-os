import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { locallyAllowed } from '@pet-agent/agent';
import { ProviderIdSchema, type ProviderId } from '@pet-agent/protocol';
import { z } from 'zod';

/**
 * Runner configuration from the environment (docs/PERSONAL_RUNTIME.md).
 * Secrets (API key, passphrase) are never logged or sent to pet-agent.
 */
const EnvSchema = z.object({
  PET_RUNNER_STATE_DIR: z.string().min(1).optional(),
  PET_RUNNER_PROVIDER: ProviderIdSchema.default('ollama'),
  PET_RUNNER_MODEL: z.string().min(1).max(200).optional(),
  PET_RUNNER_API_KEY: z.string().min(1).optional(),
  PET_RUNNER_API_KEY_FILE: z.string().min(1).optional(),
  PET_RUNNER_BASE_URL: z.url().optional(),
  PET_RUNNER_PASSPHRASE: z.string().min(8).optional(),
  PET_RUNNER_MAX_TASKS_PER_HOUR: z.coerce.number().int().min(1).max(600).default(60),
  PET_RUNNER_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(16).max(2048).default(512),
  PET_RUNNER_PAUSED: z.enum(['0', '1', 'true', 'false']).optional(),
});

const LOCAL: readonly ProviderId[] = ['ollama', 'lmstudio', 'openai_compatible'];

export interface RunnerConfig {
  stateDir: string;
  provider: ProviderId;
  model: string | undefined;
  apiKey: string | null;
  baseUrl: string | undefined;
  passphrase: string | null;
  maxTasksPerHour: number;
  maxOutputTokens: number;
  pausedByEnv: boolean;
}

export function loadConfig(
  env: Record<string, string | undefined>,
  readFile: (path: string) => string = (p) => readFileSync(p, 'utf8'),
  home: string = homedir(),
  /** Only `run` calls a model; pairing and the management commands need no provider. */
  opts: { provider: boolean } = { provider: true },
): RunnerConfig {
  const e = EnvSchema.parse(env);
  const common = {
    stateDir: e.PET_RUNNER_STATE_DIR ?? join(home, '.pet-runner'),
    passphrase: e.PET_RUNNER_PASSPHRASE ?? null,
    pausedByEnv: e.PET_RUNNER_PAUSED === '1' || e.PET_RUNNER_PAUSED === 'true',
  };
  if (!opts.provider) {
    return {
      ...common,
      provider: e.PET_RUNNER_PROVIDER,
      model: e.PET_RUNNER_MODEL,
      apiKey: null,
      baseUrl: e.PET_RUNNER_BASE_URL,
      maxTasksPerHour: e.PET_RUNNER_MAX_TASKS_PER_HOUR,
      maxOutputTokens: e.PET_RUNNER_MAX_OUTPUT_TOKENS,
    };
  }
  if (!locallyAllowed(e.PET_RUNNER_PROVIDER)) {
    throw new Error(`provider ${e.PET_RUNNER_PROVIDER} cannot run in a personal runner`);
  }
  const local = LOCAL.includes(e.PET_RUNNER_PROVIDER);
  const apiKey = e.PET_RUNNER_API_KEY_FILE
    ? readFile(e.PET_RUNNER_API_KEY_FILE).trim()
    : (e.PET_RUNNER_API_KEY ?? null);
  if (!local && !apiKey) {
    throw new Error(`provider ${e.PET_RUNNER_PROVIDER} needs PET_RUNNER_API_KEY(_FILE)`);
  }
  if (local && !e.PET_RUNNER_MODEL) {
    throw new Error('local providers need PET_RUNNER_MODEL (for example llama3.2)');
  }
  if (e.PET_RUNNER_PROVIDER === 'openai_compatible' && !e.PET_RUNNER_BASE_URL) {
    throw new Error('openai_compatible needs PET_RUNNER_BASE_URL');
  }
  return {
    ...common,
    provider: e.PET_RUNNER_PROVIDER,
    model: e.PET_RUNNER_MODEL,
    apiKey: apiKey || null,
    baseUrl: e.PET_RUNNER_BASE_URL,
    maxTasksPerHour: e.PET_RUNNER_MAX_TASKS_PER_HOUR,
    maxOutputTokens: e.PET_RUNNER_MAX_OUTPUT_TOKENS,
  };
}

/** pet-agent must be reached over HTTPS; plain HTTP only for a local development server. */
export function checkServerUrl(raw: string): string {
  const url = new URL(raw);
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('the server URL must use https');
  }
  return url.origin;
}
