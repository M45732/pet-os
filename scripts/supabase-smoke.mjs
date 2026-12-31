#!/usr/bin/env node
// Checks a real Supabase backend (hosted project, or `supabase start`): sign-in with an e-mail
// code, RLS between two users, service-role grants, private realtime channels, and that unpairing
// a device ends its session. Creates two temporary users and always deletes them. Sends no e-mail.
// Env: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, optional EXPECT_PRIVATE_ONLY=1
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const TIMEOUT_MS = 20_000;
const authOptions = { auth: { persistSession: false, autoRefreshToken: false } };

/** @param {{ url: string, publishableKey: string, secretKey: string, expectPrivateOnly?: boolean, log?: (line: string) => void }} options */
export async function runSmoke(options) {
  const { url, publishableKey, secretKey, expectPrivateOnly = false, log = console.log } = options;
  const admin = createClient(url, secretKey, authOptions);
  const users = [];
  const clients = [];

  const ok = (condition, name, detail) => {
    if (!condition) throw new Error(`check failed: ${name}${detail ? ` (${detail})` : ''}`);
    log(`ok: ${name}`);
  };
  const must = (result, name) => {
    if (result.error) {
      throw new Error(`${name}: ${result.error.code ?? ''} ${result.error.message}`);
    }
    return result.data;
  };

  /** New user, signed in with the code that the e-mail would contain. */
  async function signIn(label) {
    const email = `petos-smoke-${label}-${randomUUID()}@example.com`;
    const created = must(
      await admin.auth.admin.createUser({ email, email_confirm: true }),
      'create user',
    );
    users.push(created.user.id);
    const link = must(
      await admin.auth.admin.generateLink({ type: 'magiclink', email }),
      'create sign-in code',
    );
    ok(/^\d{6}$/.test(link.properties.email_otp), `sign-in code of ${label} has 6 digits`);
    const client = createClient(url, publishableKey, authOptions);
    clients.push(client);
    const { session } = must(
      await client.auth.verifyOtp({ email, token: link.properties.email_otp, type: 'email' }),
      'verify sign-in code',
    );
    ok(session, `${label} signs in with the code`);
    await client.realtime.setAuth(session.access_token);
    return { id: created.user.id, client, session };
  }

  /** Resolves to the first final channel status. */
  function subscribe(channel) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve('TIMED_OUT'), TIMEOUT_MS);
      channel.subscribe((status) => {
        clearTimeout(timer);
        resolve(status);
      });
    });
  }

  function petCommand(userId, petId, command, fields) {
    return admin.rpc('app_commit_pet_command', {
      p_user_id: userId,
      p_idempotency_key: randomUUID(),
      p_request_hash: 'smoke',
      p_command: command,
      p_pet_id: petId,
      p_expected_version: null,
      p_create: null,
      p_pet_patch: null,
      p_state: { rulesVersion: 1, simulatedUntil: new Date().toISOString() },
      p_activities: [],
      p_xp: [],
      p_events: [],
      ...fields,
    });
  }

  try {
    const a = await signIn('a');
    const b = await signIn('b');

    const profile = must(await a.client.from('profiles').select('id'), 'read own profile');
    ok(profile.length === 1 && profile[0].id === a.id, 'the sign-up trigger creates one profile');

    const petId = randomUUID();
    must(
      await petCommand(a.id, petId, 'pet.create', {
        p_create: { name: 'Smoke', species_id: 'sprout' },
      }),
      'create pet',
    );
    ok(
      must(await a.client.from('pets').select('id'), 'read own pet').length === 1,
      'the owner reads the pet',
    );
    ok(
      must(await b.client.from('pets').select('id'), 'read foreign pets').length === 0,
      'another user does not see the pet',
    );
    const write = await a.client.from('pets').update({ name: 'X' }).eq('id', petId);
    ok(write.error?.code === '42501', 'clients cannot write tables directly', write.error?.code);
    const call = await a.client.rpc('app_purge_old_events');
    ok(call.error, 'clients cannot call service functions');
    for (const table of ['pets', 'pet_states', 'pet_activities', 'adventures', 'billing_config']) {
      const read = await admin.from(table).select('*').limit(1);
      ok(!read.error, `the service role reads ${table}`, read.error?.code);
    }

    let received;
    const hint = new Promise((resolve) => {
      received = resolve;
    });
    const topic = `pet:${petId}`;
    const own = a.client
      .channel(topic, { config: { private: true } })
      .on('broadcast', { event: 'pet.hatched' }, (message) => received(message.payload));
    const ownStatus = await subscribe(own);
    ok(ownStatus === 'SUBSCRIBED', 'the owner joins the private pet channel', ownStatus);
    const foreign = await subscribe(b.client.channel(topic, { config: { private: true } }));
    ok(foreign === 'CHANNEL_ERROR', 'another user is refused on that channel', foreign);
    if (expectPrivateOnly) {
      const open = await subscribe(b.client.channel(`smoke:${randomUUID()}`));
      ok(open === 'CHANNEL_ERROR', 'public channels are switched off', open);
    }
    const now = new Date().toISOString();
    must(
      await petCommand(a.id, petId, 'pet.hatch', {
        p_expected_version: 1,
        p_pet_patch: { stage: 'baby', level: 1, hatched_at: now, last_interaction_at: now },
        p_events: [{ type: 'pet.hatched', payload: {} }],
      }),
      'hatch pet',
    );
    const payload = await Promise.race([
      hint,
      new Promise((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS)),
    ]);
    ok(payload?.petId === petId, 'the owner receives the realtime hint');

    const claims = JSON.parse(
      Buffer.from(a.session.access_token.split('.')[1], 'base64url').toString(),
    );
    const mayCreateCode = async () =>
      must(
        await admin.rpc('app_can_create_sign_in_code', {
          p_user_id: a.id,
          p_auth_session_id: claims.session_id,
        }),
        'check sign-in code eligibility',
      );
    ok((await mayCreateCode()) === true, 'a web session may create a sign-in code');
    const deviceId = randomUUID();
    must(
      await admin.rpc('app_register_device', {
        p_user_id: a.id,
        p_idempotency_key: randomUUID(),
        p_request_hash: 'smoke',
        p_device: {
          id: deviceId,
          platform: 'windows',
          name: 'Smoke',
          client_version: '0.1.0',
          protocol_version: 1,
          capabilities: ['render.pet'],
          permissions: [{ permission: 'render.pet', granted: true }],
        },
        p_token_hash: 'a'.repeat(64),
        p_auth_session_id: claims.session_id,
      }),
      'register device',
    );
    ok((await mayCreateCode()) === false, 'a paired app may not create a sign-in code');
    must(
      await admin.rpc('app_revoke_device', {
        p_user_id: a.id,
        p_idempotency_key: randomUUID(),
        p_request_hash: 'smoke',
        p_device_id: deviceId,
      }),
      'unpair device',
    );
    ok((await mayCreateCode()) === false, 'an unpaired app may not create a sign-in code');
    const refreshed = await a.client.auth.refreshSession({
      refresh_token: a.session.refresh_token,
    });
    ok(refreshed.error, 'unpairing a device ends its session');
  } finally {
    for (const client of clients) await client.removeAllChannels();
    const failed = [];
    for (const id of users) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) failed.push(id);
    }
    if (failed.length > 0) log(`warning: could not delete test users ${failed.join(', ')}`);
    else log('test users deleted');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !SUPABASE_SECRET_KEY) {
    throw new Error('set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY');
  }
  await runSmoke({
    url: SUPABASE_URL,
    publishableKey: SUPABASE_PUBLISHABLE_KEY,
    secretKey: SUPABASE_SECRET_KEY,
    expectPrivateOnly: process.env.EXPECT_PRIVATE_ONLY === '1',
  });
}
