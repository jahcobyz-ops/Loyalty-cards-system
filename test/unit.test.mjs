import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, formatPhone } from '../lib/phone.js';
import { stampsLabel, progressLine, howItWorks } from '../lib/content.js';
import { buildPassJson, latestUpdate } from '../lib/apple.js';
import { buildObject } from '../lib/google.js';
import { getConfig } from '../lib/config.js';

const card = {
  id: '00000000-0000-0000-0000-000000000000', code: 'ABCD2345', auth_token: 't'.repeat(48),
  stamps: 3, rewards_redeemed: 0, status: 'active', name: 'Jane Rider', phone: '13455550101',
};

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
  assert.equal(stampsLabel(card, cfg), '3 / 10');
  assert.equal(progressLine(card, cfg), '7 more stamps to your reward');
  assert.equal(progressLine({ ...card, stamps: 9 }, cfg), '1 more stamp to your reward');
  assert.match(progressLine({ ...card, stamps: 10 }, cfg), /Reward ready/);
  assert.match(howItWorks(cfg), /CI\$12 or more/);
  assert.match(latestUpdate({ ...card, stamps: 0, rewards_redeemed: 1 }, cfg), /Reward used/);
  assert.match(latestUpdate({ ...card, stamps: 0 }, cfg), /Welcome/);
});

test('Apple pass.json', () => {
  process.env.BASE_URL = 'https://loyalty.example.com';
  process.env.APPLE_PASS_TYPE_ID = 'pass.test';
  process.env.APPLE_TEAM_ID = 'TEAM123456';
  const p = buildPassJson(card);
  assert.equal(p.serialNumber, 'ABCD2345');
  assert.equal(p.webServiceURL, 'https://loyalty.example.com/wallet');
  assert.equal(p.authenticationToken.length, 48);
  assert.equal(p.barcodes[0].message, 'ABCD2345');
  assert.equal(p.storeCard.headerFields[0].value, '3 / 10');
  const latest = p.storeCard.backFields.find((f) => f.key === 'latest');
  assert.equal(latest.changeMessage, '%@');
  assert.equal(buildPassJson({ ...card, status: 'void' }).voided, true);
});

test('Google object', () => {
  process.env.GOOGLE_ISSUER_ID = '123';
  const o = buildObject(card);
  assert.equal(o.id, '123.ABCD2345');
  assert.equal(o.classId, '123.quickruns_loyalty');
  assert.equal(o.state, 'ACTIVE');
  assert.match(o.heroImage.sourceUri.uri, /\/strips\/google-3\.png$/);
});
