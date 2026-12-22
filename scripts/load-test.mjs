// Scaling test against the real SQL functions (phase 9, docs/SCALING.md).
// 1. Pet creation: LOAD_USERS users create a pet, LOAD_CONCURRENCY at a time.
// 2. Life commands: every pet is fed (state version check, events, broadcast trigger).
// 3. Task queue: 2 tasks per user, LOAD_WORKERS workers claim concurrently with
//    leases until the queue is empty; checks that no task is claimed twice and no
//    user ever has two running tasks (the per-user budget guarantee).
// Prints latency percentiles and throughput; exits 1 when an invariant breaks.
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const pg = require('pg');

const url = process.env.LOAD_URL;
if (!url) throw new Error('LOAD_URL missing (run scripts/load-test.sh)');
const USERS = Number(process.env.LOAD_USERS ?? 500);
const WORKERS = Number(process.env.LOAD_WORKERS ?? 8);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY ?? 20);

const pool = new pg.Pool({ connectionString: url, max: Math.max(CONCURRENCY, WORKERS) + 2 });

function pct(list, p) {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
}
function report(name, times, totalMs) {
  console.log(
    `${name.padEnd(16)} n=${String(times.length).padStart(5)}  p50=${pct(times, 50).toFixed(1)}ms  p95=${pct(times, 95).toFixed(1)}ms  p99=${pct(times, 99).toFixed(1)}ms  ${((times.length / totalMs) * 1000).toFixed(0)}/s`,
  );
}
async function runPool(items, limit, fn) {
  const times = [];
  let next = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const item = items[next++];
        const t0 = performance.now();
        await fn(item);
        times.push(performance.now() - t0);
      }
    }),
  );
  return { times, total: performance.now() - started };
}

const state = (now) => ({
  rulesVersion: 1,
  mode: 'awake',
  activity: 'idle',
  activitySince: now,
  needs: { hunger: 60, energy: 80, fun: 50, social: 50, hygiene: 70 },
  simulatedUntil: now,
  lastInteractionAt: null,
  cooldowns: { feed: null, play: null },
});

const users = Array.from({ length: USERS }, () => ({ id: randomUUID(), pet: randomUUID() }));
await pool.query(
  `insert into auth.users (id, email) select u, 'load-' || u || '@example.test' from unnest($1::uuid[]) u`,
  [users.map((u) => u.id)],
);

const now = new Date().toISOString();
const create = await runPool(users, CONCURRENCY, (u) =>
  pool.query(
    `select public.app_commit_pet_command($1, $2, 'h', 'pet.create', $3, null, $4, '{}', $5, '[]', '[]',
       '[{"type":"pet.created","payload":{}}]')`,
    [
      u.id,
      randomUUID(),
      u.pet,
      JSON.stringify({ name: 'Load', species_id: 'sprout' }),
      JSON.stringify(state(now)),
    ],
  ),
);
report('pet.create', create.times, create.total);

const feed = await runPool(users, CONCURRENCY, (u) =>
  pool.query(
    `select public.app_commit_pet_command($1, $2, 'h', 'pet.feed', $3, 1, null, '{}', $4,
       $5, '[{"amount":2,"reason":"pet.feed"}]', '[{"type":"pet.fed","payload":{}}]')`,
    [
      u.id,
      randomUUID(),
      u.pet,
      JSON.stringify(state(now)),
      JSON.stringify([{ kind: 'eat', source: 'user', started_at: now, ended_at: null }]),
    ],
  ),
);
report('pet.feed', feed.times, feed.total);

for (const u of users) {
  for (const n of [1, 2]) {
    await pool.query(`select public.app_enqueue_task($1, $2, 'chat.reply', '{}', $3)`, [
      u.id,
      u.pet,
      `load-${n}`,
    ]);
  }
}

// Workers claim, "process" for a moment and complete, like the real worker loop.
const claimedBy = new Map();
const running = new Map();
const violations = [];
const claimTimes = [];
const queueStart = performance.now();
await Promise.all(
  Array.from({ length: WORKERS }, async (_, w) => {
    const worker = `load-w${w}`;
    for (let idle = 0; idle < 3;) {
      const t0 = performance.now();
      const res = await pool.query('select public.app_claim_tasks($1, 10, 30) as r', [worker]);
      claimTimes.push(performance.now() - t0);
      const tasks = res.rows[0].r ?? [];
      if (tasks.length === 0) {
        idle++;
        await new Promise((r) => setTimeout(r, 20));
        continue;
      }
      idle = 0;
      for (const t of tasks) {
        if (claimedBy.has(t.id)) violations.push(`task ${t.id} claimed twice`);
        claimedBy.set(t.id, worker);
        if (running.get(t.user_id)) violations.push(`user ${t.user_id} has two running tasks`);
        running.set(t.user_id, true);
      }
      await new Promise((r) => setTimeout(r, 5));
      for (const t of tasks) {
        running.set(t.user_id, false);
        await pool.query(
          `update public.agent_tasks set state = 'completed', lease_owner = null where id = $1`,
          [t.id],
        );
      }
    }
  }),
);
const queueMs = performance.now() - queueStart;
report('app_claim_tasks', claimTimes, queueMs);
const left = (
  await pool.query(`select count(*)::int as n from public.agent_tasks where state <> 'completed'`)
).rows[0].n;
console.log(
  `queue: ${claimedBy.size} tasks processed by ${WORKERS} workers in ${queueMs.toFixed(0)}ms, ${left} left`,
);
if (claimedBy.size !== USERS * 2)
  violations.push(`expected ${USERS * 2} tasks, processed ${claimedBy.size}`);
if (left !== 0) violations.push(`${left} tasks not processed`);

await pool.end();
if (violations.length) {
  console.error('VIOLATIONS:\n' + violations.slice(0, 20).join('\n'));
  process.exit(1);
}
console.log('LOAD TEST PASSED');
