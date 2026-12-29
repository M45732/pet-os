#!/usr/bin/env node
// Checks, configures and verifies the hosted Supabase project through the Management API.
// Used by .github/workflows/supabase-setup.yml; guide: docs/SUPABASE_SETUP.md
// Usage: node scripts/supabase-setup.mjs check|configure|verify
// Env: SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, optional SITE_URL and SMTP_*
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const API = process.env.SUPABASE_API_URL ?? 'https://api.supabase.com';
const LOCAL_SITE = 'http://localhost:3000';
const APP_REDIRECT = 'petagent://auth/callback';

/** AWS regions in EU member states; eu-west-2 (London) and eu-central-2 (Zurich) are not. */
const EU_REGIONS = ['eu-central-1', 'eu-north-1', 'eu-west-1', 'eu-west-3'];

/** Returns why this project must not be touched, or null. */
export function projectProblem(project) {
  // The account also owns unrelated projects: a wrong ref must never receive this schema.
  if (!/pet/i.test(project.name)) {
    return `the project is called "${project.name}"; its name must contain "pet" (guard against a wrong project ref)`;
  }
  if (!EU_REGIONS.includes(project.region)) {
    return `the project is in ${project.region}; PetOS needs an EU region (O-9)`;
  }
  if (project.status !== 'ACTIVE_HEALTHY') {
    return `the project is not ready yet (status ${project.status}); try again in a few minutes`;
  }
  return null;
}

/** Auth settings; keeps a configured site URL and extra redirect URLs of the project. */
export function authSettings(current, siteUrl) {
  const site = (siteUrl || current.site_url || LOCAL_SITE).replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s,*]+$/.test(site)) throw new Error(`invalid site URL: ${site}`);
  const redirects = new Set(
    (current.uri_allow_list ?? '')
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean),
  );
  for (const u of [`${site}/auth/callback`, `${LOCAL_SITE}/auth/callback`, APP_REDIRECT]) {
    redirects.add(u);
  }
  return {
    site_url: site,
    uri_allow_list: [...redirects].join(','),
    external_email_enabled: true,
    disable_signup: false,
    mailer_otp_length: 6,
    mailer_otp_exp: 600,
    jwt_exp: 3600,
    refresh_token_rotation_enabled: true,
  };
}

/** SMTP settings, or null when none are set; a partial set is a mistake. */
export function smtpSettings(env) {
  const names = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_SENDER'];
  const missing = names.filter((n) => !env[n]);
  if (missing.length === names.length) return null;
  if (missing.length > 0) throw new Error(`SMTP is incomplete, missing: ${missing.join(', ')}`);
  return {
    smtp_host: env.SMTP_HOST,
    smtp_port: env.SMTP_PORT,
    smtp_user: env.SMTP_USER,
    smtp_pass: env.SMTP_PASS,
    smtp_admin_email: env.SMTP_SENDER,
    smtp_sender_name: 'PetOS',
  };
}

/** Picks the new publishable and secret keys, or the legacy pair on older projects. */
export function pickKeys(keys) {
  const find = (type, legacyName) =>
    (keys.find((k) => k.type === type) ?? keys.find((k) => k.name === legacyName))?.api_key;
  const publishableKey = find('publishable', 'anon');
  const secretKey = find('secret', 'service_role');
  if (!publishableKey || !secretKey) {
    throw new Error('no API keys readable; the token needs "API keys" and "API key secrets"');
  }
  return { publishableKey, secretKey };
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function api(method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  if (!response.ok) {
    // Never print the request: it can contain the SMTP password.
    throw new ApiError(
      `${method} ${path}: HTTP ${response.status} ${text.slice(0, 300)}`,
      response.status,
    );
  }
  return text ? JSON.parse(text) : null;
}

function report(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`);
  }
}

async function check(ref) {
  const project = await api('GET', `/v1/projects/${ref}`);
  const problem = projectProblem(project);
  if (problem) throw new Error(problem);
  report(`✅ Project "${project.name}" in ${project.region} is ready.`);
}

async function configure(ref) {
  const path = `/v1/projects/${ref}/config/auth`;
  const settings = authSettings(await api('GET', path), process.env.SITE_URL?.trim());
  const smtp = smtpSettings(process.env);
  await api('PATCH', path, { ...settings, ...smtp });
  report(`✅ Auth: 6-digit codes, site URL ${settings.site_url}${smtp ? ', own SMTP' : ''}.`);

  const html = readFileSync(new URL('../supabase/templates/code.html', import.meta.url), 'utf8');
  const subject = 'PetOS: {{ .Token }}';
  try {
    await api('PATCH', path, {
      mailer_subjects_magic_link: subject,
      mailer_templates_magic_link_content: html,
      mailer_subjects_confirmation: subject,
      mailer_templates_confirmation_content: html,
    });
    report('✅ Sign-in e-mails contain the code.');
  } catch (error) {
    // Free plan without own SMTP: templates are locked (402 or entitlement_required).
    const locked =
      error instanceof ApiError &&
      (error.status === 402 || /entitlement_required/.test(error.message));
    if (!locked) throw error;
    report(
      '⚠️ Sign-in e-mails keep the Supabase default (link only, no code): the Free plan needs own SMTP. ' +
        'Sign-in on the web works with the link; the mobile and desktop apps need the code. See docs/SUPABASE_SETUP.md, step 5.',
    );
  }

  await api('PATCH', `/v1/projects/${ref}/config/realtime`, { private_only: true });
  report('✅ Realtime: private channels only.');
}

async function verify(ref) {
  const keys = pickKeys(await api('GET', `/v1/projects/${ref}/api-keys?reveal=true`));
  if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${keys.secretKey}`);
  const url = `https://${ref}.supabase.co`;
  const { runSmoke } = await import('./supabase-smoke.mjs');
  await runSmoke({ url, ...keys, expectPrivateOnly: true });
  report('✅ Live test passed: sign-in, data isolation, realtime, unpairing.');
  report(
    `Public values for the apps:\n\n\`\`\`\nNEXT_PUBLIC_SUPABASE_URL=${url}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${keys.publishableKey}\n\`\`\``,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = { check, configure, verify }[process.argv[2]];
  const ref = process.env.SUPABASE_PROJECT_REF ?? '';
  try {
    if (!command) throw new Error('usage: supabase-setup.mjs check|configure|verify');
    if (!process.env.SUPABASE_ACCESS_TOKEN) {
      throw new Error('the repository secret SUPABASE_ACCESS_TOKEN is missing');
    }
    if (!/^[a-z]{20}$/.test(ref)) throw new Error('the project ref must be 20 lowercase letters');
    await command(ref);
  } catch (error) {
    report(`❌ ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
