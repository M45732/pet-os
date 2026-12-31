import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { createAgentDb, createWorker, type AgentRpc } from '@pet-agent/agent';
import type { Database } from '@pet-agent/database';
import { createClient } from '@supabase/supabase-js';
import { loadConfig } from './config';

const config = loadConfig(process.env, hostname());
const supabase = createClient<Database>(config.supabaseUrl, config.serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const log = (msg: string, data: Record<string, unknown> = {}) =>
  console.log(
    JSON.stringify({ at: new Date().toISOString(), worker: config.workerId, msg, ...data }),
  );

const worker = createWorker({
  db: createAgentDb(supabase as unknown as AgentRpc),
  workerId: config.workerId,
  environment: config.environment,
  managed: config.managed,
  keks: config.keks,
  now: () => new Date(),
  randomUuid: randomUUID,
  concurrency: config.concurrency,
  pollIntervalMs: config.pollIntervalMs,
  integrations: config.integrations,
  log,
});

log('start', {
  environment: config.environment,
  provider: config.managed.provider,
  byok: config.keks.length > 0,
  integrations: config.integrations
    ? [config.integrations.google && 'google', config.integrations.microsoft && 'microsoft'].filter(
        Boolean,
      )
    : [],
});
worker.start();

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log('stop', { signal });
    // Running tasks finish; unfinished ones are recovered by lease expiry.
    void worker.stop().then(() => process.exit(0));
  });
}
