import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, formatPhone } from '../lib/phone.js';
import { stampsLabel, progressLine, howItWorks, termsText, latestUpdate, readyValue, rewardShort, rewardDetail } from '../lib/content.js';
import { buildPassJson } from '../lib/apple.js';
import { buildObject } from '../lib/google.js';
import { getConfig } from '../lib/config.js';

const card = {
  id: '00000000-0000-0000-0000-000000000000', code: 'ABCD2345', auth_token: 't'.repeat(48),
  stamps: 3, rewards_available: 0, rewards_redeemed: 0, status: 'active', last_event: 'stamp',
  name: 'Jane Rider', phone: '13455550101',
};

test('default rules: 8 stamps, 1 per CI$12 spent, CI$6 off', () => {
  const cfg = getConfig();
  assert.equal(cfg.goal, 8);
  assert.equal(cfg.minAmount, 12);
  assert.equal(cfg.stampRule, 'per_amount');
  assert.equal(cfg.rewardText, 'CI$6 off your next ride');
});

test('phone numbers', () => {
  assert.equal(normalizePhone('555-0101'), '13455550101');
  assert.equal(normalizePhone('(345) 555-0101'), '13455550101');
  assert.equal(normalizePhone('+1 345 555 0101'), '13455550101');
  assert.equal(normalizePhone('+44 7700 900123'), '447700900123');
  assert.equal(normalizePhone('0044 7700 900123'), '447700900123');
  assert.equal(normalizePhone('12'), null);
  assert.equal(formatPhone('13455550101'), '+1 (345) 555-0101');
});

test('card wording', () => {
  const cfg = getConfig();
  assert.equal(stampsLabel(card, cfg), '3 / 8');
  assert.equal(progressLine(card, cfg), '5 more stamps to your next reward');
  assert.equal(progressLine({ ...card, stamps: 7 }, cfg), '1 more stamp to your next reward');
  const rcfg = { rewardText: 'CI$6 off your next ride' };
  assert.equal(readyValue(card, rcfg), '');
  assert.equal(readyValue({ ...card, rewards_available: 1 }, rcfg), 'CI$6 off');
  assert.equal(readyValue({ ...card, rewards_available: 2 }, rcfg), '2 × CI$6 off');
  assert.equal(rewardShort({ rewardText: 'CI$6 off your next ride' }), 'CI$6 off');
  assert.equal(rewardShort({ rewardText: 'Free airport run' }), 'Free airport run');
  assert.match(rewardDetail({ ...card, rewards_available: 2 }, { rewardText: 'CI$6 off your next ride', goal: 8 }), /^Your 2 rewards are ready to use/);
  assert.match(howItWorks(cfg), /1 stamp for every CI\$12 you spend/);
  assert.match(howItWorks(cfg), /CI\$36 ride = 3 stamps/);
  assert.match(howItWorks(cfg), /carry over/);
  assert.match(termsText(cfg), /rides only/);
});

test('lock-screen messages', () => {
  const cfg = getConfig();
  assert.equal(latestUpdate({ ...card, stamps: 0, rewards_available: 1 }, cfg),
    'Card complete! Your reward is ready: CI$6 off your next ride.');
  assert.match(latestUpdate({ ...card, stamps: 2, rewards_available: 1 }, cfg), /^Stamp added: 2 \/ 8\. Your reward is ready/);
  assert.equal(latestUpdate(card, cfg), 'Stamp added: 3 / 8. 5 more stamps to your next reward.');
  assert.match(latestUpdate({ ...card, last_event: 'redeem' }, cfg), /^Reward used/);
  assert.match(latestUpdate({ ...card, stamps: 0, last_event: 'created' }, cfg), /Welcome/);
  assert.match(latestUpdate({ ...card, status: 'void' }, cfg), /no longer active/);
});

test('Apple pass.json', () => {
  process.env.BASE_URL = 'https://loyalty.example.com';
  process.env.APPLE_PASS_TYPE_ID = 'pass.test';
  process.env.APPLE_TEAM_ID = 'TEAM123456';
  const p = buildPassJson({ ...card, rewards_available: 1 });
  assert.equal(p.serialNumber, 'ABCD2345');
  assert.equal(p.webServiceURL, 'https://loyalty.example.com/wallet');
  assert.equal(p.authenticationToken.length, 48);
  assert.equal(p.barcodes[0].message, 'https://loyalty.example.com/staff?c=ABCD2345');
  assert.equal(p.barcodes[0].altText, 'ABCD2345');
  assert.equal(p.storeCard.headerFields[0].value, '3 / 8');
  const front = [...p.storeCard.secondaryFields, ...p.storeCard.auxiliaryFields];
  assert.ok(front.length <= 2, 'Apple shrinks crowded rows: keep the front to two');
  assert.deepEqual(front.map((f) => [f.label, f.value]), [['MEMBER', 'Jane Rider'], ['REWARD READY', 'CI$6 off']]);
  const none = buildPassJson({ ...card, rewards_available: 0 }).storeCard;
  assert.deepEqual([...none.secondaryFields, ...none.auxiliaryFields].map((f) => f.value), ['Jane Rider']);
  assert.equal(p.logoText, undefined);
  assert.equal(p.storeCard.backFields.find((f) => f.key === 'earn').value, '1 stamp per CI$12 spent');
  assert.match(p.storeCard.backFields.find((f) => f.key === 'reward-info').value, /^Your reward is ready to use: CI\$6 off your next ride/);
  const latest = p.storeCard.backFields.find((f) => f.key === 'latest');
  assert.equal(latest.changeMessage, '%@');
  assert.equal(buildPassJson({ ...card, status: 'void' }).voided, true);
});

test('Google object', () => {
  process.env.GOOGLE_ISSUER_ID = '123';
  const o = buildObject({ ...card, rewards_available: 2 });
  assert.equal(o.id, '123.ABCD2345');
  assert.equal(o.classId, '123.quickruns_loyalty');
  assert.equal(o.state, 'ACTIVE');
  assert.equal(o.loyaltyPoints.balance.string, '3 / 8');
  assert.equal(o.secondaryLoyaltyPoints.balance.int, 2);
  assert.match(o.heroImage.sourceUri.uri, /\/strips\/google-3\.png\?v=\d+$/);
});

// ---------------------------------------------------------------- wallet setup check

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readServiceAccount } from '../lib/config.js';
import { setupStatus } from '../lib/setup-check.js';

const WALLET_KEYS = ['BASE_URL', 'SESSION_SECRET', 'GOOGLE_ISSUER_ID', 'GOOGLE_SERVICE_ACCOUNT_JSON',
  'APPLE_PASS_TYPE_ID', 'APPLE_TEAM_ID', 'APPLE_PASS_CERT', 'APPLE_PASS_KEY', 'APPLE_WWDR_CERT', 'APPLE_PASS_KEY_PASSPHRASE'];

function statusWith(vars) {
  const saved = Object.fromEntries(WALLET_KEYS.map((k) => [k, process.env[k]]));
  for (const k of WALLET_KEYS) delete process.env[k];
  Object.assign(process.env, vars);
  try {
    return setupStatus(process.env, getConfig());
  } finally {
    for (const k of WALLET_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}
const byItem = (items) => Object.fromEntries(items.map((i) => [i.item, i]));

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const sa = {
  type: 'service_account', client_email: 'wallet-issuer@demo.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
};

test('service account key is read from the usual ways it gets pasted', () => {
  const json = JSON.stringify(sa, null, 2);
  for (const raw of [json, `"${json}"`, `'${json}'`, JSON.stringify(json), Buffer.from(json).toString('base64'), `\n  ${json}\n`]) {
    const r = readServiceAccount(raw);
    assert.equal(r.problem, null, raw.slice(0, 12));
    assert.equal(r.account.client_email, sa.client_email);
    assert.doesNotThrow(() => crypto.createPrivateKey(r.account.private_key));
  }
  assert.equal(readServiceAccount('').problem, 'missing');
  assert.equal(readServiceAccount('GOOGLE_SERVICE_ACCOUNT_JSON').problem, 'not_json');
  assert.equal(readServiceAccount(json.slice(0, 200)).problem, 'not_json');
  assert.equal(readServiceAccount('{"type":"service_account"}').problem, 'not_service_account');
});

test('setup check: nothing set means wallets off, with a reason for each item', () => {
  const s = statusWith({});
  assert.equal(s.google.enabled, false);
  assert.equal(s.apple.enabled, false);
  for (const i of [...s.general, ...s.google.items, ...s.apple.items]) {
    assert.equal(i.status, 'bad', i.item);
    assert.ok(i.detail.length > 5);
  }
});

test('setup check: Google settings, good and broken, never leak the key', () => {
  const base = { BASE_URL: 'https://loyalty.example.com', SESSION_SECRET: 'x'.repeat(64), GOOGLE_ISSUER_ID: '3388000000012345678' };
  const good = statusWith({ ...base, GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa) });
  assert.equal(good.google.enabled, true);
  assert.ok(good.google.items.every((i) => i.status === 'ok'));
  assert.match(byItem(good.google.items).GOOGLE_SERVICE_ACCOUNT_JSON.detail, /wallet-issuer@demo/);

  const broken = statusWith({ ...base, GOOGLE_ISSUER_ID: ' 3388 0000 ', GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa).slice(0, 300) });
  assert.equal(broken.google.enabled, false);
  const b = byItem(broken.google.items);
  assert.equal(b.GOOGLE_ISSUER_ID.status, 'bad');
  assert.equal(b.GOOGLE_SERVICE_ACCOUNT_JSON.status, 'bad');
  assert.match(b.GOOGLE_SERVICE_ACCOUNT_JSON.detail, /starts with "\{"/);
  const all = JSON.stringify([good, broken]);
  assert.ok(!all.includes('PRIVATE KEY') && !all.includes('x'.repeat(40)), 'no secrets in the output');
});

test('setup check: Apple certificate, key and WWDR are matched to each other', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-certs-'));
  const run = (args) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' });
  const pass = 'pass.ky.quickruns.loyalty';
  run(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'wwdr.key', '-out', 'wwdr.pem', '-days', '2', '-subj', '/CN=Test WWDR G4']);
  run(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'other.key', '-out', 'other.pem', '-days', '2', '-subj', '/CN=Other CA']);
  run(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'signer.key', '-out', 'signer.csr', '-subj', `/UID=${pass}/CN=Pass Type ID: ${pass}`]);
  run(['x509', '-req', '-in', 'signer.csr', '-CA', 'wwdr.pem', '-CAkey', 'wwdr.key', '-CAcreateserial', '-out', 'signer.pem', '-days', '2']);
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const apple = {
    BASE_URL: 'https://loyalty.example.com', APPLE_PASS_TYPE_ID: pass, APPLE_TEAM_ID: 'ABCDE12345',
    APPLE_PASS_CERT: Buffer.from(read('signer.pem')).toString('base64'), APPLE_PASS_KEY: read('signer.key'), APPLE_WWDR_CERT: read('wwdr.pem'),
  };
  const good = statusWith(apple);
  assert.equal(good.apple.enabled, true);
  assert.deepEqual(good.apple.items.map((i) => i.status), ['ok', 'ok', 'ok', 'ok', 'ok']);

  const wrong = byItem(statusWith({ ...apple, APPLE_PASS_KEY: read('other.key'), APPLE_WWDR_CERT: read('other.pem'), APPLE_TEAM_ID: 'abc' }).apple.items);
  assert.equal(wrong.APPLE_PASS_KEY.status, 'bad');
  assert.match(wrong.APPLE_PASS_KEY.detail, /does not belong/);
  assert.equal(wrong.APPLE_WWDR_CERT.status, 'bad');
  assert.match(wrong.APPLE_WWDR_CERT.detail, /G4/);
  assert.equal(wrong.APPLE_TEAM_ID.status, 'bad');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('setup check: points out settings saved under the wrong name', async () => {
  const { misspelledSettings } = await import('../lib/setup-check.js');
  const found = misspelledSettings({
    GOOGLE_ISSUER: '1', google_issuer_id: '1', GOOGLE_ISUER_ID: '1', 'Google Issuer ID': '1',
    GOOGLE_ISSUER_ID: '1', VERCEL_URL: 'x', PATH: '/bin', HOME: '/root', GOOGLE_SOMETHING_ELSE_ENTIRELY: 'x',
  });
  const by = Object.fromEntries(found.map((i) => [i.item, i.detail]));
  for (const n of ['GOOGLE_ISSUER', 'google_issuer_id', 'GOOGLE_ISUER_ID', 'Google Issuer ID']) {
    assert.match(by[n], /Rename it to exactly GOOGLE_ISSUER_ID/, n);
  }
  assert.match(by.GOOGLE_SOMETHING_ELSE_ENTIRELY, /does not use it/);
  for (const n of ['GOOGLE_ISSUER_ID', 'VERCEL_URL', 'PATH', 'HOME']) assert.equal(by[n], undefined, n);
  assert.ok(!JSON.stringify(found).includes('"1"'), 'values never shown');
});

test('Google: an existing program gets the new logo link, once', async () => {
  const { ensureClass } = await import('../lib/google.js');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const cfg = {
    baseUrl: 'https://loyalty.example.com', businessName: 'Quick Runs Cayman', programName: 'Rewards',
    google: {
      issuerId: '123', classSuffix: 'quickruns_loyalty', tokenUrl: 'https://token.test/', apiBase: 'https://api.test',
      serviceAccount: { client_email: 'sa@test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) },
    },
  };
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method, body: opts.body });
    const json = (o) => new Response(JSON.stringify(o), { status: 200 });
    if (url === 'https://token.test/') return json({ access_token: 'x', expires_in: 3600 });
    if (opts.method === 'GET') return json({ id: '123.quickruns_loyalty', programLogo: { sourceUri: { uri: 'https://loyalty.example.com/brand/logo-square.png' } } });
    return json({});
  };
  try {
    await ensureClass(cfg);
    await ensureClass(cfg);
  } finally {
    globalThis.fetch = realFetch;
  }
  const patches = calls.filter((c) => c.method === 'PATCH');
  assert.equal(patches.length, 1);
  assert.equal(patches[0].url, 'https://api.test/loyaltyClass/123.quickruns_loyalty');
  const body = JSON.parse(patches[0].body);
  assert.match(body.programLogo.sourceUri.uri, /\/brand\/logo-square\.png\?v=\d+$/);
  assert.equal(body.reviewStatus, 'UNDER_REVIEW');
});
