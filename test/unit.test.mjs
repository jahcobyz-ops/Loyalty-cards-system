import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, formatPhone } from '../lib/phone.js';
import { stampsLabel, progressLine, howItWorks, termsText, latestUpdate, rewardsReadyLine } from '../lib/content.js';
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
  assert.equal(rewardsReadyLine(card), 'None yet');
  assert.equal(rewardsReadyLine({ ...card, rewards_available: 2 }), '2 ready to use');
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
  assert.equal(p.barcodes[0].message, 'ABCD2345');
  assert.equal(p.storeCard.headerFields[0].value, '3 / 8');
  assert.equal(p.storeCard.auxiliaryFields.find((f) => f.key === 'ready').value, '1 ready to use');
  assert.equal(p.storeCard.auxiliaryFields.find((f) => f.key === 'earn').value, '1 stamp per CI$12 spent');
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
  assert.match(o.heroImage.sourceUri.uri, /\/strips\/google-3\.png$/);
});
