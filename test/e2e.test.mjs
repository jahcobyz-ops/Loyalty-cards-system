// End-to-end test: local Postgres + the app server + fake Apple (APNs) and Google servers.
// Needs TEST_DATABASE_URL pointing at an EMPTY database you don't mind wiping, e.g.
//   TEST_DATABASE_URL=postgres://postgres@localhost:5432/loyalty_test npm test

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

const DB = process.env.TEST_DATABASE_URL;
const root = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const PORT = 3917;
const BASE = `http://localhost:${PORT}`;
const PASS_TYPE = 'pass.ky.quickruns.test';

let server;
let pool;
let apns;
let google;
const apnsHits = [];
const googleHits = [];
const googleObjects = new Map();
let apnsStatus = 200;
let googleClass = null;

function makeCerts(dir) {
  const run = (args) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' });
  run(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'wwdr.key', '-out', 'wwdr.pem', '-days', '2', '-subj', '/CN=Test WWDR']);
  run(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'signer.key', '-out', 'signer.csr', '-subj', `/CN=Pass Type ID: ${PASS_TYPE}`]);
  run(['x509', '-req', '-in', 'signer.csr', '-CA', 'wwdr.pem', '-CAkey', 'wwdr.key', '-CAcreateserial', '-out', 'signer.pem', '-days', '2']);
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  return { wwdr: read('wwdr.pem'), cert: read('signer.pem'), key: read('signer.key') };
}

async function waitFor(url) {
  for (let i = 0; i < 50; i += 1) {
    try { await fetch(url); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('server did not start');
}

before(async () => {
  if (!DB) return;
  pool = new pg.Pool({ connectionString: DB });
  await pool.query('drop schema public cascade; create schema public;');
  await pool.query(fs.readFileSync(path.join(root, 'supabase/migrations/001_loyalty.sql'), 'utf8'));

  // Fake APNs (HTTP/2 cleartext).
  apns = http2.createServer();
  apns.on('stream', (stream, headers) => {
    let body = '';
    stream.on('data', (d) => { body += d; });
    stream.on('end', () => {
      apnsHits.push({ path: headers[':path'], topic: headers['apns-topic'], body });
      stream.respond({ ':status': apnsStatus });
      stream.end(apnsStatus === 200 ? '' : JSON.stringify({ reason: 'Unregistered' }));
    });
  });
  await new Promise((r) => apns.listen(0, r));

  // Fake Google OAuth + Wallet API.
  google = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      googleHits.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/token') return res.end(JSON.stringify({ access_token: 'test-token', expires_in: 3600 }));
      if (req.url.startsWith('/walletobjects/v1/loyaltyClass')) {
        if (req.method === 'GET' && !googleClass) { res.statusCode = 404; return res.end('{}'); }
        if (req.method === 'POST') googleClass = JSON.parse(body);
        if (req.method === 'PATCH') googleClass = { ...googleClass, ...JSON.parse(body) };
        return res.end(JSON.stringify(googleClass));
      }
      const m = req.url.match(/^\/walletobjects\/v1\/loyaltyObject(?:\/(.+))?$/);
      if (!m) { res.statusCode = 404; return res.end('{}'); }
      const id = m[1] && decodeURIComponent(m[1]);
      if (req.method === 'PUT') {
        if (!googleObjects.has(id)) { res.statusCode = 404; return res.end('{}'); }
        googleObjects.set(id, JSON.parse(body));
        return res.end(body);
      }
      if (req.method === 'POST') {
        const obj = JSON.parse(body);
        googleObjects.set(obj.id, obj);
        return res.end(body);
      }
      res.statusCode = 405;
      res.end('{}');
    });
  });
  await new Promise((r) => google.listen(0, r));

  const certs = makeCerts(fs.mkdtempSync(path.join(os.tmpdir(), 'qrl-')));
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const serviceAccount = {
    client_email: 'wallet@test.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };

  server = spawn(process.execPath, ['scripts/dev-server.mjs'], {
    cwd: root,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      ...process.env,
      PORT: String(PORT),
      DATABASE_URL: DB,
      BASE_URL: BASE,
      SESSION_SECRET: 'x'.repeat(40),
      APPLE_PASS_TYPE_ID: PASS_TYPE,
      APPLE_TEAM_ID: 'ABCDE12345',
      APPLE_PASS_CERT: certs.cert,
      APPLE_PASS_KEY: Buffer.from(certs.key).toString('base64'),
      APPLE_WWDR_CERT: certs.wwdr,
      APNS_HOST: `http://localhost:${apns.address().port}`,
      GOOGLE_ISSUER_ID: '3388000000012345678',
      GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(serviceAccount),
      GOOGLE_WALLET_API: `http://localhost:${google.address().port}/walletobjects/v1`,
      GOOGLE_TOKEN_URL: `http://localhost:${google.address().port}/token`,
    },
  });
  await waitFor(`${BASE}/api/join`);
});

after(async () => {
  server?.kill();
  apns?.close();
  google?.close();
  await pool?.end();
});

// Tiny cookie-keeping client.
function client() {
  let cookie = '';
  return async (url, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(`${BASE}${url}`, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  };
}

test('full loyalty flow', { skip: !DB && 'set TEST_DATABASE_URL to run' }, async () => {
  const anon = client();
  const OBJ = (code) => googleObjects.get(`3388000000012345678.${code}`);

  // --- program rules
  let r = await anon('/api/join');
  assert.equal(r.data.program.goal, 8);
  assert.equal(r.data.program.minAmount, 12);
  assert.equal(r.data.program.stampRule, 'per_amount');
  assert.equal(r.data.program.rewardText, 'CI$8 off your next ride');

  // --- sign-up
  r = await anon('/api/join', { method: 'POST', body: { name: 'Jane Rider', phone: '123', consent: true } });
  assert.equal(r.status, 400);
  r = await anon('/api/join', { method: 'POST', body: { name: 'Jane Rider', phone: '345-555-0101' } });
  assert.equal(r.status, 400, 'consent is required');
  r = await anon('/api/join', { method: 'POST', body: { name: 'Jane Rider', phone: '345-555-0101', consent: true } });
  assert.equal(r.status, 201);
  const cardUrl = new URL(r.data.cardUrl, BASE);
  const code = cardUrl.searchParams.get('c');
  const token = cardUrl.searchParams.get('t');
  assert.match(code, /^[A-Z2-9]{8}$/);

  r = await anon('/api/join', { method: 'POST', body: { name: 'Someone Else', phone: '5550101', consent: true } });
  assert.equal(r.status, 409, 'same number (7-digit form) is a duplicate');

  // --- card page
  r = await anon(`/api/card?c=${code}&t=wrong`);
  assert.equal(r.status, 404);
  r = await anon(`/api/card?c=${code}&t=${token}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.card.stamps, 0);
  assert.equal(r.data.card.goal, 8);
  assert.equal(r.data.card.rewardsAvailable, 0);
  assert.ok(r.data.appleUrl);
  assert.match(r.data.googleUrl, /^https:\/\/pay\.google\.com\/gp\/v\/save\//);
  const jwt = r.data.googleUrl.split('/').pop();
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  assert.equal(payload.typ, 'savetowallet');
  assert.equal(payload.payload.loyaltyObjects[0].id, `3388000000012345678.${code}`);
  assert.equal(OBJ(code).loyaltyPoints.balance.string, '0 / 8');
  assert.equal(OBJ(code).secondaryLoyaltyPoints.balance.int, 0);
  assert.equal(OBJ(code).barcode.value, `${BASE}/staff?c=${code}`, 'QR opens the stamp page');
  assert.equal(OBJ(code).barcode.alternateText, code);
  assert.equal(googleClass.id, '3388000000012345678.quickruns_loyalty', 'program class created automatically');
  assert.match(googleClass.programLogo.sourceUri.uri, new RegExp(`^${BASE}/brand/logo-square\\.png\\?v=\\d+$`));

  // --- Apple pass download
  r = await anon(r.data.appleUrl);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/vnd.apple.pkpass');
  assert.equal(r.data.subarray(0, 2).toString(), 'PK');

  // --- Apple web service (device registers for updates)
  const dev = 'device-abc';
  const regPath = `/wallet/v1/devices/${dev}/registrations/${PASS_TYPE}/${code}`;
  r = await anon(regPath, { method: 'POST', body: { pushToken: 'push-1' }, headers: { Authorization: 'ApplePass nope' } });
  assert.equal(r.status, 401);
  r = await anon(regPath, { method: 'POST', body: { pushToken: 'push-1' }, headers: { Authorization: `ApplePass ${token}` } });
  assert.equal(r.status, 201);
  r = await anon(regPath, { method: 'POST', body: { pushToken: 'push-1' }, headers: { Authorization: `ApplePass ${token}` } });
  assert.equal(r.status, 200);
  r = await anon(`/api/wallet?path=v1/devices/${dev}/registrations/${PASS_TYPE}`);
  assert.equal(r.status, 200, 'rewrite form ?path= works too');
  assert.deepEqual(r.data.serialNumbers, [code]);
  const tag = r.data.lastUpdated;
  r = await anon(`/wallet/v1/devices/${dev}/registrations/${PASS_TYPE}?passesUpdatedSince=${tag}`);
  assert.equal(r.status, 204);
  r = await anon(`/wallet/v1/passes/${PASS_TYPE}/${code}`, { headers: { Authorization: `ApplePass ${token}` } });
  assert.equal(r.status, 200);
  r = await anon(`/wallet/v1/passes/${PASS_TYPE}/${code}`);
  assert.equal(r.status, 401);

  // --- staff
  await pool.query("select create_staff('Driver Dan', '246810', 'driver')");
  await pool.query("select create_staff('Owner', '135799', 'admin')");
  const driver = client();
  r = await driver('/api/staff?a=card&code=' + code);
  assert.equal(r.status, 401, 'must log in');
  r = await driver('/api/staff?a=login', { method: 'POST', body: { pin: '000000' } });
  assert.equal(r.status, 401);
  r = await driver('/api/staff?a=login', { method: 'POST', body: { pin: '246810' } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  r = await driver('/api/staff?a=me');
  assert.equal(r.data.staff.name, 'Driver Dan');

  r = await driver(`/api/staff?a=card&code=${code.toLowerCase()}`);
  assert.equal(r.data.card.name, 'Jane Rider');

  const stamp = (amount, force = true) => driver('/api/staff?a=stamp', { method: 'POST', body: { code, amount, force } });

  // Under CI$12: no stamp.
  r = await stamp(11.5, false);
  assert.equal(r.status, 400);
  assert.match(r.data.error, /under the minimum/);

  // CI$25 = 2 stamps (1 per full CI$12).
  const hitsBefore = apnsHits.length;
  r = await driver('/api/staff?a=stamp', { method: 'POST', body: { code, amount: 25, note: 'Airport' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.added, 2);
  assert.equal(r.data.rewardsEarned, 0);
  assert.equal(r.data.card.stamps, 2);
  assert.deepEqual(r.data.warnings, []);
  assert.equal(apnsHits.length, hitsBefore + 1, 'iPhone was told to update');
  assert.equal(apnsHits.at(-1).path, '/3/device/push-1');
  assert.equal(apnsHits.at(-1).topic, PASS_TYPE);
  assert.equal(apnsHits.at(-1).body, '{}');
  assert.equal(OBJ(code).loyaltyPoints.balance.string, '2 / 8');
  assert.match(OBJ(code).heroImage.sourceUri.uri, /google-2\.png\?v=\d+$/);

  r = await anon(`/wallet/v1/devices/${dev}/registrations/${PASS_TYPE}?passesUpdatedSince=${tag}`);
  assert.equal(r.status, 200, 'device sees the card changed');

  // Double tap within 10 minutes is caught; confirming adds it.
  r = await stamp(15, false);
  assert.equal(r.status, 409);
  r = await stamp(15);
  assert.equal(r.data.card.stamps, 3);

  // CI$60 = 5 stamps: 3 + 5 = 8 → card complete, resets to 0, reward saved.
  r = await stamp(60);
  assert.equal(r.data.added, 5);
  assert.equal(r.data.rewardsEarned, 1);
  assert.equal(r.data.card.stamps, 0);
  assert.equal(r.data.card.rewardsAvailable, 1);
  assert.equal(r.data.card.rewardReady, true);
  assert.equal(OBJ(code).loyaltyPoints.balance.string, '0 / 8');
  assert.equal(OBJ(code).secondaryLoyaltyPoints.balance.int, 1);

  // Stamping keeps working while a reward is waiting.
  r = await stamp(50); // 4 stamps → 4
  assert.equal(r.data.card.stamps, 4);
  r = await stamp(60); // 5 stamps → 9 → 1 reward, 1 carries over
  assert.equal(r.data.rewardsEarned, 1);
  assert.equal(r.data.card.stamps, 1, 'extra stamp carries over');
  assert.equal(r.data.card.rewardsAvailable, 2);

  // A big fare can fill more than one card: CI$200 = 16 stamps → 17 → 2 rewards, 1 carries over.
  r = await stamp(200);
  assert.equal(r.data.added, 16);
  assert.equal(r.data.rewardsEarned, 2);
  assert.equal(r.data.card.stamps, 1);
  assert.equal(r.data.card.rewardsAvailable, 4);

  // Using a reward takes one off; stamps on the card are untouched.
  r = await driver('/api/staff?a=redeem', { method: 'POST', body: { code } });
  assert.equal(r.data.card.rewardsAvailable, 3);
  assert.equal(r.data.card.stamps, 1);
  assert.equal(r.data.card.rewardsRedeemed, 1);
  assert.equal(OBJ(code).secondaryLoyaltyPoints.balance.int, 3);

  r = await driver('/api/admin?a=stats');
  assert.equal(r.status, 403, 'drivers cannot use admin');

  // --- admin
  const admin = client();
  await admin('/api/staff?a=login', { method: 'POST', body: { pin: '135799' } });
  r = await admin('/api/admin?a=cards&q=jane');
  assert.equal(r.data.cards.length, 1);
  assert.equal(r.data.cards[0].phone_display, '+1 (345) 555-0101');
  assert.equal(r.data.cards[0].rewards_available, 3);
  r = await admin(`/api/admin?a=card&code=${code}`);
  assert.equal(r.data.history.length, 7);
  const completed = r.data.history.filter((h) => h.kind === 'stamp' && h.rewards_delta > 0);
  assert.equal(completed.length, 3);
  assert.equal(r.data.card.link, `${BASE}/card?c=${code}&t=${token}`);
  assert.match(r.data.card.whatsappLink, /^https:\/\/wa\.me\/13455550101\?text=/);

  r = await admin('/api/admin?a=stats');
  assert.equal(r.data.stats.rewards_earned_30d, 4);
  assert.equal(r.data.stats.rewards_30d, 1);
  assert.equal(r.data.stats.rewards_ready, 3);

  // Wallet setup check: everything configured, no secrets in the answer.
  r = await driver('/api/admin?a=setup');
  assert.equal(r.status, 403, 'drivers cannot see the setup check');
  r = await admin('/api/admin?a=setup');
  assert.equal(r.data.setup.google.enabled, true);
  assert.equal(r.data.setup.apple.enabled, true);
  for (const i of [...r.data.setup.google.items, ...r.data.setup.apple.items]) assert.equal(i.status, 'ok', i.item);
  assert.ok(!JSON.stringify(r.data).includes('PRIVATE KEY'));
  r = await admin('/api/admin?a=setup-test', { method: 'POST' });
  assert.equal(r.data.google.ok, true, r.data.google.detail);

  r = await admin('/api/admin?a=adjust', { method: 'POST', body: { code, stamps: 3, rewards: 0, note: '' } });
  assert.equal(r.status, 400, 'reason required');
  r = await admin('/api/admin?a=adjust', { method: 'POST', body: { code, stamps: 8, rewards: 0, note: 'Test' } });
  assert.equal(r.status, 400, 'a full card is a reward, not 8 stamps');
  r = await admin('/api/admin?a=adjust', { method: 'POST', body: { code, stamps: 3, rewards: 0, note: 'Test: correction' } });
  assert.equal(r.data.card.stamps, 3);
  assert.equal(r.data.card.rewardsAvailable, 0);

  r = await driver('/api/staff?a=redeem', { method: 'POST', body: { code } });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /no reward/);

  // --- staff management
  r = await admin('/api/admin?a=staff-create', { method: 'POST', body: { name: 'New Guy', pin: '246810' } });
  assert.equal(r.status, 400, 'PIN already used');
  r = await admin('/api/admin?a=staff-create', { method: 'POST', body: { name: 'New Guy', pin: '987654' } });
  assert.equal(r.status, 201);
  r = await admin('/api/admin?a=staff');
  const dan = r.data.staff.find((s) => s.name === 'Driver Dan');
  r = await admin('/api/admin?a=staff-active', { method: 'POST', body: { id: dan.id, active: false } });
  assert.equal(r.status, 200);
  r = await driver('/api/staff?a=me');
  assert.equal(r.status, 401, 'deactivated driver is logged out at once');

  // --- void card: wallets updated, no more stamps
  r = await admin('/api/admin?a=status', { method: 'POST', body: { code, status: 'void', note: 'Test' } });
  assert.equal(r.data.card.status, 'void');
  assert.equal(OBJ(code).state, 'INACTIVE');

  // --- APNs says the device is gone: registration is removed
  apnsStatus = 410;
  r = await admin('/api/admin?a=status', { method: 'POST', body: { code, status: 'active', note: 'Test' } });
  assert.equal(r.data.warnings.length, 1);
  const { rows } = await pool.query('select count(*)::int as n from apple_registrations');
  assert.equal(rows[0].n, 0);
  apnsStatus = 200;

  // --- login lockout after 8 wrong PINs
  const bad = client();
  for (let i = 0; i < 8; i += 1) await bad('/api/staff?a=login', { method: 'POST', body: { pin: '111111' } });
  r = await bad('/api/staff?a=login', { method: 'POST', body: { pin: '135799' } });
  assert.equal(r.status, 429);

  // --- pages are served
  for (const p of ['/', '/card', '/staff', '/admin', '/strips/google-8.png', '/vendor/jsQR.js', '/fonts/inter-latin.woff2']) {
    r = await anon(p);
    assert.equal(r.status, 200, p);
  }
});
