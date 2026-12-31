import { kekFromEnv, MODEL_DEFAULTS, type IntegrationConfig, type Kek } from '@pet-agent/agent';
import {
  DeploymentEnvironmentSchema,
  ProviderIdSchema,
  type DeploymentEnvironment,
  type ProviderId,
} from '@pet-agent/protocol';
import { z } from 'zod';

/** Worker configuration from the environment (docs/DEPLOYMENT.md). Secrets are never logged. */
const EnvSchema = z.object({
  SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  DEPLOYMENT_ENV: DeploymentEnvironmentSchema.default('development'),
  AI_MANAGED_PROVIDER: ProviderIdSchema.default('stub'),
  AI_MANAGED_MODEL: z.string().min(1).optional(),
  AI_MANAGED_PRICE_IN_PER_MTOK: z.coerce.number().min(0).optional(),
  AI_MANAGED_PRICE_OUT_PER_MTOK: z.coerce.number().min(0).optional(),
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  CREDENTIALS_KEK: z.string().optional(),
  CREDENTIALS_KEK_ID: z.string().optional(),
  CREDENTIALS_KEK_PREVIOUS: z.string().optional(),
  CREDENTIALS_KEK_PREVIOUS_ID: z.string().optional(),
  WORKER_ID: z
    .string()
    .regex(/^[A-Za-z0-9_.:-]{1,80}$/)
    .optional(),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
  /** Pause between empty queue checks. Every check costs egress on Supabase and Railway. */
  WORKER_POLL_MS: z.coerce.number().int().min(250).max(60_000).default(1000),
  APP_URL: z.url().optional(),
  GOOGLE_OAUTH_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().min(1).optional(),
  MICROSOFT_OAUTH_CLIENT_ID: z.string().min(1).optional(),
  MICROSOFT_OAUTH_CLIENT_SECRET: z.string().min(1).optional(),
});

export interface WorkerConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  environment: DeploymentEnvironment;
  managed: {
    provider: ProviderId;
    apiKey: string | null;
    model?: string;
    pricing?: { inputPerMTok: number; outputPerMTok: number };
  };
  keks: Kek[];
  workerId: string;
  concurrency: number;
  pollIntervalMs: number;
  /** OAuth clients for token refresh of the read-only integrations (ADR 0020); null = none. */
  integrations: IntegrationConfig | null;
}

export function loadConfig(env: NodeJS.ProcessEnv, hostname: string): WorkerConfig {
  const e = EnvSchema.parse(env);
  if (
    (e.DEPLOYMENT_ENV === 'staging' || e.DEPLOYMENT_ENV === 'production') &&
    e.AI_MANAGED_PROVIDER === 'stub'
  ) {
    throw new Error('the stub provider is not allowed in staging or production');
  }
  const keks = [
    kekFromEnv(e.CREDENTIALS_KEK, e.CREDENTIALS_KEK_ID),
    kekFromEnv(e.CREDENTIALS_KEK_PREVIOUS, e.CREDENTIALS_KEK_PREVIOUS_ID),
  ].filter((k): k is Kek => k !== null);
  if (
    (e.AI_MANAGED_PRICE_IN_PER_MTOK === undefined) !==
    (e.AI_MANAGED_PRICE_OUT_PER_MTOK === undefined)
  ) {
    throw new Error('set both AI_MANAGED_PRICE_IN_PER_MTOK and AI_MANAGED_PRICE_OUT_PER_MTOK');
  }
  if (
    e.AI_MANAGED_MODEL &&
    e.AI_MANAGED_MODEL !== MODEL_DEFAULTS[e.AI_MANAGED_PROVIDER]?.model &&
    e.AI_MANAGED_PRICE_IN_PER_MTOK === undefined
  ) {
    throw new Error('AI_MANAGED_MODEL needs its own prices (AI_MANAGED_PRICE_*_PER_MTOK)');
  }
  const pricing =
    e.AI_MANAGED_PRICE_IN_PER_MTOK !== undefined && e.AI_MANAGED_PRICE_OUT_PER_MTOK !== undefined
      ? {
          inputPerMTok: e.AI_MANAGED_PRICE_IN_PER_MTOK,
          outputPerMTok: e.AI_MANAGED_PRICE_OUT_PER_MTOK,
        }
      : undefined;
  return {
    supabaseUrl: e.SUPABASE_URL,
    serviceRoleKey: e.SUPABASE_SERVICE_ROLE_KEY,
    environment: e.DEPLOYMENT_ENV,
    managed: {
      provider: e.AI_MANAGED_PROVIDER,
      apiKey: e.AI_MANAGED_PROVIDER === 'openrouter' ? (e.OPENROUTER_API_KEY ?? null) : null,
      ...(e.AI_MANAGED_MODEL ? { model: e.AI_MANAGED_MODEL } : {}),
      ...(pricing ? { pricing } : {}),
    },
    keks,
    workerId:
      e.WORKER_ID ?? `${hostname.replace(/[^A-Za-z0-9_.:-]/g, '-').slice(0, 60)}:${process.pid}`,
    concurrency: e.WORKER_CONCURRENCY,
    pollIntervalMs: e.WORKER_POLL_MS,
    integrations:
      e.APP_URL && keks.length > 0
        ? {
            appUrl: e.APP_URL,
            google:
              e.GOOGLE_OAUTH_CLIENT_ID && e.GOOGLE_OAUTH_CLIENT_SECRET
                ? { clientId: e.GOOGLE_OAUTH_CLIENT_ID, clientSecret: e.GOOGLE_OAUTH_CLIENT_SECRET }
                : null,
            microsoft:
              e.MICROSOFT_OAUTH_CLIENT_ID && e.MICROSOFT_OAUTH_CLIENT_SECRET
                ? {
                    clientId: e.MICROSOFT_OAUTH_CLIENT_ID,
                    clientSecret: e.MICROSOFT_OAUTH_CLIENT_SECRET,
                  }
                : null,
          }
        : null,
  };
}
