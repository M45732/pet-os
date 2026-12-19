#!/usr/bin/env node
// Generates the server's Ed25519 key that signs Personal Runner task envelopes.
// Put the private key into RUNNER_SIGNING_KEY (secret store of the web app);
// runners learn the public key when they pair. docs/DEPLOYMENT.md
import { generateKeyPairSync } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
console.log(`RUNNER_SIGNING_KEY=${pkcs8}`);
console.error(`public key (shown to runners when they pair): ${raw}`);
