import { hostname } from 'node:os';
import {
  createAdapter,
  createRunnerClient,
  createRunnerLoop,
  generateEd25519KeyPair,
  pairRunner,
  privateKeyObject,
  type RunnerFetch,
} from '@pet-agent/agent';
import { RUNNER_TIMING } from '@pet-agent/protocol';
import { checkServerUrl, loadConfig, type RunnerConfig } from './config';
import { createState, type RunnerState } from './state';

export const VERSION = '0.1.0';

export const USAGE = `pet-runner ${VERSION}: Personal Runner for pet-agent (docs/PERSONAL_RUNTIME.md)

Usage:
  pet-runner pair --server <url> --code <code> [--name <name>] [--remote]
  pet-runner run       answer tasks until stopped (Ctrl+C)
  pet-runner status    show pairing and pause state
  pet-runner pause     stop taking tasks (local kill switch)
  pet-runner resume    take tasks again
  pet-runner unpair    forget the key here (also disconnect it in the web app)

Environment: PET_RUNNER_PROVIDER (ollama), PET_RUNNER_MODEL, PET_RUNNER_API_KEY or
PET_RUNNER_API_KEY_FILE, PET_RUNNER_BASE_URL, PET_RUNNER_STATE_DIR, PET_RUNNER_PASSPHRASE,
PET_RUNNER_MAX_TASKS_PER_HOUR, PET_RUNNER_MAX_OUTPUT_TOKENS, PET_RUNNER_PAUSED.`;

export interface CliIo {
  env: Record<string, string | undefined>;
  out: (line: string) => void;
  err: (line: string) => void;
  fetchImpl?: RunnerFetch;
  /** Resolves when the process should stop (signal); tests resolve it themselves. */
  stopped?: Promise<void>;
  sleep?: (ms: number, stop: Promise<void>) => Promise<void>;
}

export function parseArgs(argv: string[]): {
  command: string;
  flags: Record<string, string | true>;
} {
  const [command = 'help', ...rest] = argv;
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (!a.startsWith('--')) throw new Error(`unexpected argument: ${a}`);
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[a.slice(2)] = next;
      i++;
    } else {
      flags[a.slice(2)] = true;
    }
  }
  return { command, flags };
}

const defaultSleep = (ms: number, stop: Promise<void>) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    void stop.then(() => {
      clearTimeout(t);
      resolve();
    });
  });

async function pair(state: RunnerState, flags: Record<string, string | true>, io: CliIo) {
  if (typeof flags.server !== 'string' || typeof flags.code !== 'string') {
    throw new Error('pair needs --server <url> and --code <code>');
  }
  if (state.hasIdentity()) throw new Error('already paired: run "pet-runner unpair" first');
  const serverUrl = checkServerUrl(flags.server);
  const name = (typeof flags.name === 'string' ? flags.name : hostname()).slice(0, 50) || 'runner';
  const runtimeMode = flags.remote === true ? 'personal_remote' : 'personal_local';
  const keys = generateEd25519KeyPair();
  const res = await pairRunner(
    serverUrl,
    { code: flags.code, publicKey: keys.publicKey, name, runtimeMode, clientVersion: VERSION },
    io.fetchImpl,
  );
  state.saveIdentity({
    version: 1,
    serverUrl,
    runtimeId: res.runtimeId,
    name,
    runtimeMode,
    privateKey: keys.privateKey,
    serverPublicKey: res.serverPublicKey,
    pairedAt: new Date().toISOString(),
  });
  io.out(`Paired as "${name}" (${runtimeMode}). Start answering with: pet-runner run`);
}

async function run(cfg: RunnerConfig, state: RunnerState, io: CliIo): Promise<number> {
  const id = state.loadIdentity();
  if (!id) throw new Error('not paired: run "pet-runner pair" first');
  const stopped = io.stopped ?? new Promise<void>(() => undefined);
  const sleep = io.sleep ?? defaultSleep;
  let stop = false;
  void stopped.then(() => {
    stop = true;
  });
  const log = (msg: string, fields: Record<string, unknown> = {}) =>
    io.out(JSON.stringify({ at: new Date().toISOString(), msg, ...fields }));
  const adapter = createAdapter({
    provider: cfg.provider,
    apiKey: cfg.apiKey,
    ...(cfg.model ? { model: cfg.model } : {}),
    ...(cfg.baseUrl ? { baseUrl: cfg.baseUrl } : {}),
    allowLocal: true,
    ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
  });
  const client = createRunnerClient({
    serverUrl: id.serverUrl,
    runtimeId: id.runtimeId,
    privateKey: privateKeyObject(id.privateKey),
    ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
  });
  const loop = createRunnerLoop({
    client,
    runtimeId: id.runtimeId,
    serverPublicKey: id.serverPublicKey,
    clientVersion: VERSION,
    provider: cfg.provider,
    adapter,
    limits: { maxOutputTokens: cfg.maxOutputTokens, maxTasksPerHour: cfg.maxTasksPerHour },
    isPaused: () => cfg.pausedByEnv || state.isPausedByFile(),
    audit: (e) => state.audit(e),
    log,
  });
  log('start', { runtime: id.runtimeId, provider: cfg.provider, model: adapter.model });
  let nextBeat = 0;
  while (!stop) {
    try {
      if (Date.now() >= nextBeat) {
        const beat = await loop.heartbeat();
        nextBeat = Date.now() + RUNNER_TIMING.heartbeatIntervalMs;
        if (beat === 'revoked') {
          io.err('This runner was disconnected in the web app. Run "pet-runner unpair".');
          return 3;
        }
      }
      const result = await loop.tick();
      if (result === 'revoked') {
        io.err('This runner was disconnected in the web app. Run "pet-runner unpair".');
        return 3;
      }
      if (result === 'worked') continue;
    } catch (e) {
      log('error', { error: e instanceof Error ? e.message : 'unknown' });
    }
    await sleep(RUNNER_TIMING.pollIntervalMs, stopped);
  }
  log('stop');
  return 0;
}

/** Runs one CLI command; returns the process exit code. */
export async function main(argv: string[], io: CliIo): Promise<number> {
  try {
    const { command, flags } = parseArgs(argv);
    if (command === 'help' || flags.help) {
      io.out(USAGE);
      return 0;
    }
    if (command === 'version') {
      io.out(VERSION);
      return 0;
    }
    const cfg = loadConfig(io.env, undefined, undefined, { provider: command === 'run' });
    const state = createState(cfg.stateDir, cfg.passphrase);
    switch (command) {
      case 'pair':
        await pair(state, flags, io);
        return 0;
      case 'run':
        return await run(cfg, state, io);
      case 'status': {
        const id = state.loadIdentity();
        io.out(id ? `paired as "${id.name}" with ${id.serverUrl} (${id.runtimeId})` : 'not paired');
        io.out(cfg.pausedByEnv || state.isPausedByFile() ? 'paused' : 'active');
        return 0;
      }
      case 'pause':
        state.setPaused(true);
        io.out('paused: no new tasks are taken');
        return 0;
      case 'resume':
        state.setPaused(false);
        io.out(cfg.pausedByEnv ? 'still paused by PET_RUNNER_PAUSED' : 'resumed');
        return 0;
      case 'unpair':
        state.removeIdentity();
        io.out('Key removed here. Also disconnect the runner in the web app (Runner page).');
        return 0;
      default:
        io.err(USAGE);
        return 2;
    }
  } catch (e) {
    io.err(`error: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}
