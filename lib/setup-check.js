// Wallet setup check for the admin page. Says which settings are missing or
// broken, without ever returning a secret value.

import crypto from 'node:crypto';
import { getConfig, pem, readServiceAccount, appleEnabled, googleEnabled } from './config.js';
import { ensureClass, classId } from './google.js';

const ok = (item, detail) => ({ item, status: 'ok', detail });
const bad = (item, detail) => ({ item, status: 'bad', detail });
const warn = (item, detail) => ({ item, status: 'warn', detail });

const day = (d) => new Date(d).toISOString().slice(0, 10);

function checkGeneral(env, cfg) {
  const out = [];
  if (!cfg.baseUrl) out.push(bad('BASE_URL', 'Not set. Wallet cards need the app address, e.g. https://loyalty-cards-system.vercel.app'));
  else if (!cfg.baseUrl.startsWith('https://')) out.push(bad('BASE_URL', `${cfg.baseUrl}: must start with https://`));
  else out.push(ok('BASE_URL', cfg.baseUrl));

  const secret = env.SESSION_SECRET || '';
  if (!secret) out.push(bad('SESSION_SECRET', 'Not set.'));
  else if (secret.length < 32) out.push(warn('SESSION_SECRET', 'Set, but short. Use at least 32 random characters.'));
  else out.push(ok('SESSION_SECRET', 'Set.'));
  return out;
}

function checkGoogle(env, cfg) {
  const out = [];
  const issuer = (env.GOOGLE_ISSUER_ID || '').trim();
  if (!issuer) out.push(bad('GOOGLE_ISSUER_ID', 'Not set. Copy the Issuer ID from the Google Pay & Wallet Console.'));
  else if (!/^\d+$/.test(issuer)) out.push(bad('GOOGLE_ISSUER_ID', 'Should be digits only. Check for spaces or extra characters.'));
  else out.push(ok('GOOGLE_ISSUER_ID', issuer));

  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
  const { account, problem } = readServiceAccount(raw);
  if (problem === 'missing') {
    out.push(bad('GOOGLE_SERVICE_ACCOUNT_JSON', 'Not set.'));
  } else if (problem === 'not_json') {
    const first = raw.trim().charAt(0);
    out.push(bad('GOOGLE_SERVICE_ACCOUNT_JSON',
      `Set, but it is not the JSON key file (it starts with "${first}" and is ${raw.length} characters long). `
      + 'Paste the whole file into the Value box, from the first { to the last }.'));
  } else if (problem === 'not_service_account') {
    out.push(bad('GOOGLE_SERVICE_ACCOUNT_JSON', 'This JSON is not a service account key (no client_email or private_key). Download a JSON key from the service account.'));
  } else {
    try {
      crypto.createPrivateKey(account.private_key);
      out.push(ok('GOOGLE_SERVICE_ACCOUNT_JSON', `Valid key for ${account.client_email}`));
    } catch {
      out.push(bad('GOOGLE_SERVICE_ACCOUNT_JSON', 'The JSON is there but its private_key is damaged. Download a new JSON key and paste it again.'));
    }
  }
  return { items: out, enabled: googleEnabled(cfg) };
}

function readCert(value) {
  return new crypto.X509Certificate(pem(value));
}

function checkApple(env, cfg) {
  const out = [];
  const a = cfg.apple;

  if (!a.passTypeId) out.push(bad('APPLE_PASS_TYPE_ID', 'Not set. Use pass.ky.quickruns.loyalty'));
  else if (!a.passTypeId.startsWith('pass.')) out.push(bad('APPLE_PASS_TYPE_ID', `${a.passTypeId}: must start with "pass."`));
  else out.push(ok('APPLE_PASS_TYPE_ID', a.passTypeId));

  if (!a.teamId) out.push(bad('APPLE_TEAM_ID', 'Not set. Find it in your Apple Developer account under Membership details.'));
  else if (!/^[A-Z0-9]{10}$/.test(a.teamId)) out.push(bad('APPLE_TEAM_ID', 'Should be 10 capital letters and digits.'));
  else out.push(ok('APPLE_TEAM_ID', a.teamId));

  let cert = null;
  if (!env.APPLE_PASS_CERT) out.push(bad('APPLE_PASS_CERT', 'Not set.'));
  else {
    try {
      cert = readCert(env.APPLE_PASS_CERT);
      const expired = new Date(cert.validTo) < new Date();
      const forPass = a.passTypeId && cert.subject.includes(a.passTypeId);
      if (expired) out.push(bad('APPLE_PASS_CERT', `Expired on ${day(cert.validTo)}. Create a new Pass Type ID certificate.`));
      else if (a.passTypeId && !forPass) out.push(warn('APPLE_PASS_CERT', `Valid until ${day(cert.validTo)}, but it is not for ${a.passTypeId}.`));
      else out.push(ok('APPLE_PASS_CERT', `Valid until ${day(cert.validTo)}`));
    } catch {
      out.push(bad('APPLE_PASS_CERT', 'Set, but it is not a readable certificate.'));
    }
  }

  if (!env.APPLE_PASS_KEY) out.push(bad('APPLE_PASS_KEY', 'Not set.'));
  else {
    try {
      const key = crypto.createPrivateKey({ key: pem(env.APPLE_PASS_KEY), passphrase: a.signerKeyPassphrase });
      if (cert && !cert.checkPrivateKey(key)) out.push(bad('APPLE_PASS_KEY', 'Readable, but it does not belong to APPLE_PASS_CERT.'));
      else out.push(ok('APPLE_PASS_KEY', cert ? 'Matches the certificate.' : 'Readable.'));
    } catch {
      out.push(bad('APPLE_PASS_KEY', 'Set, but it cannot be read (damaged, or the passphrase is wrong).'));
    }
  }

  if (!env.APPLE_WWDR_CERT) out.push(bad('APPLE_WWDR_CERT', 'Not set. Use Apple\'s WWDR G4 certificate.'));
  else {
    try {
      const wwdr = readCert(env.APPLE_WWDR_CERT);
      if (new Date(wwdr.validTo) < new Date()) out.push(bad('APPLE_WWDR_CERT', `Expired on ${day(wwdr.validTo)}. Use the current WWDR G4 certificate.`));
      else if (cert && !cert.checkIssued(wwdr)) out.push(bad('APPLE_WWDR_CERT', 'Wrong WWDR certificate: it did not issue your pass certificate. Use WWDR G4.'));
      else out.push(ok('APPLE_WWDR_CERT', `Valid until ${day(wwdr.validTo)}`));
    } catch {
      out.push(bad('APPLE_WWDR_CERT', 'Set, but it is not a readable certificate.'));
    }
  }
  return { items: out, enabled: appleEnabled(cfg) };
}

export function setupStatus(env = process.env, cfg = getConfig()) {
  const google = checkGoogle(env, cfg);
  const apple = checkApple(env, cfg);
  return {
    general: checkGeneral(env, cfg),
    google: { enabled: google.enabled, items: google.items },
    apple: { enabled: apple.enabled, items: apple.items },
  };
}

// Live test: signs in to Google with the key and creates or reads the program.
export async function testGoogle(cfg = getConfig()) {
  if (!googleEnabled(cfg)) {
    return { ok: false, detail: 'Google Wallet settings are incomplete. Fix the red items first.' };
  }
  try {
    await ensureClass(cfg);
    return { ok: true, detail: `Connected. Loyalty program ${classId(cfg)} is ready in Google Wallet.` };
  } catch (err) {
    const msg = String(err.message || err).slice(0, 400);
    let hint = '';
    if (/token error/i.test(msg)) hint = 'Google rejected the key. Create a new JSON key and paste it again.';
    else if (/ 403/.test(msg) || /permission/i.test(msg)) {
      hint = `Google refused access. In the Pay & Wallet Console → Users, invite ${cfg.google.serviceAccount.client_email} as Developer. `
        + 'Also check that the Google Wallet API is enabled in the Google Cloud project.';
    } else if (/ 404/.test(msg) || /issuer/i.test(msg)) hint = 'Check that GOOGLE_ISSUER_ID is your Issuer ID.';
    return { ok: false, detail: hint ? `${hint} (Google said: ${msg})` : `Google said: ${msg}` };
  }
}
