import { chmod, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createBodyClient, faceFor, runBody, type BodyCredentials } from './index';

/**
 * `pet-body-sim`: a pet body in the terminal, the reference for hardware makers.
 *   pet-body-sim pair <app-url> <pairing-code> [name]
 *   pet-body-sim run <app-url>
 * Credentials live in ~/.pet-body.json (mode 600) or $PET_BODY_FILE.
 */
const VERSION = '0.1.0';
const file = process.env.PET_BODY_FILE ?? join(homedir(), '.pet-body.json');

async function main(argv: string[]): Promise<number> {
  const [cmd, url, code, name] = argv;
  if (!cmd || !url || (cmd === 'pair' && !code) || !['pair', 'run'].includes(cmd)) {
    console.error(
      'usage: pet-body-sim pair <app-url> <pairing-code> [name] | pet-body-sim run <app-url>',
    );
    return 2;
  }
  const client = createBodyClient({ baseUrl: url });
  if (cmd === 'pair') {
    const creds = await client.pair({
      code: code!,
      name: name ?? 'Terminal body',
      clientVersion: VERSION,
      capabilities: ['render.pet'],
    });
    await writeFile(file, JSON.stringify(creds), { mode: 0o600 });
    await chmod(file, 0o600);
    console.log(`paired as ${creds.deviceId}; credentials in ${file}`);
    return 0;
  }
  const creds = JSON.parse(await readFile(file, 'utf8')) as BodyCredentials;
  const stop = new AbortController();
  process.on('SIGINT', () => stop.abort());
  const result = await runBody({
    client,
    creds,
    clientVersion: VERSION,
    signal: stop.signal,
    onState(state) {
      const pet = state.pet;
      const line = pet
        ? `${faceFor(state)}  ${pet.name} · ${pet.mood} · ${state.role}${state.away ? ' · away' : ''}`
        : `(nothing to show: ${state.role})`;
      console.log(`${new Date().toLocaleTimeString()}  ${line}`);
    },
    onError(e) {
      console.error('retrying:', e instanceof Error ? e.message : e);
    },
  });
  if (result === 'revoked') {
    console.error('this body was removed in the app; pair it again');
    return 1;
  }
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
