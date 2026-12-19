import { main } from './cli';

let signalled: () => void = () => undefined;
const stopped = new Promise<void>((resolve) => {
  signalled = resolve;
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => signalled());

const code = await main(process.argv.slice(2), {
  env: process.env,
  out: (line) => console.log(line),
  err: (line) => console.error(line),
  stopped,
});
process.exit(code);
