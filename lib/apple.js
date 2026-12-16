// Apple Wallet: builds and signs the .pkpass file, and sends the "this card
// changed" push so iPhones download the new version.

import fs from 'node:fs';
import http2 from 'node:http2';
import { PKPass } from 'passkit-generator';
import { getConfig } from './config.js';
import { formatPhone } from './phone.js';
import { stampsLabel, progressLine, howItWorks, termsText } from './content.js';
import { rpc } from './db.js';

const ASSETS = new URL('../pass-assets/', import.meta.url);

function asset(name) {
  try {
    return fs.readFileSync(new URL(name, ASSETS));
  } catch {
    return null;
  }
}

// Latest-news line, worked out from the card itself. Apple shows it on the
// lock screen whenever it changes (changeMessage "%@").
export function latestUpdate(card, cfg) {
  if (card.status !== 'active') return 'This card is no longer active.';
  if (card.stamps >= cfg.goal) return 'Reward unlocked! Show this card on your next booking.';
  if (card.stamps === 0 && card.rewards_redeemed > 0) return 'Reward used. Thank you! Your new card has started.';
  if (card.stamps === 0) return `Welcome to ${cfg.programName}! Show this card on your next ride.`;
  return `Stamp added: ${stampsLabel(card, cfg)}. ${progressLine(card, cfg)}.`;
}

export function buildPassJson(card, cfg = getConfig()) {
  const money = `CI$${Number(cfg.minAmount).toFixed(2).replace(/\.00$/, '')}`;
  return {
    formatVersion: 1,
    passTypeIdentifier: cfg.apple.passTypeId,
    teamIdentifier: cfg.apple.teamId,
    organizationName: cfg.businessName,
    description: `${cfg.businessName} loyalty card`,
    serialNumber: card.code,
    authenticationToken: card.auth_token,
    webServiceURL: `${cfg.baseUrl}/wallet`,
    backgroundColor: 'rgb(26, 26, 26)',
    foregroundColor: 'rgb(255, 255, 255)',
    labelColor: 'rgb(204, 34, 41)',
    sharingProhibited: true,
    voided: card.status !== 'active',
    barcodes: [
      { format: 'PKBarcodeFormatQR', message: card.code, messageEncoding: 'iso-8859-1', altText: card.code },
    ],
    storeCard: {
      headerFields: [{ key: 'stamps', label: 'STAMPS', value: stampsLabel(card, cfg), textAlignment: 'PKTextAlignmentRight' }],
      secondaryFields: [
        { key: 'member', label: 'MEMBER', value: card.name },
        { key: 'reward', label: 'REWARD', value: cfg.rewardText, textAlignment: 'PKTextAlignmentRight' },
      ],
      auxiliaryFields: [
        { key: 'progress', label: 'PROGRESS', value: progressLine(card, cfg) },
        { key: 'minimum', label: 'MIN. RIDE', value: money, textAlignment: 'PKTextAlignmentRight' },
      ],
      backFields: [
        { key: 'latest', label: 'Latest update', value: latestUpdate(card, cfg), changeMessage: '%@' },
        { key: 'how', label: 'How it works', value: howItWorks(cfg) },
        { key: 'rewards', label: 'Rewards used so far', value: String(card.rewards_redeemed) },
        {
          key: 'book',
          label: 'Book a Quick Run',
          value: `WhatsApp or call ${cfg.phoneDisplay}\n${cfg.website}`,
          dataDetectorTypes: ['PKDataDetectorTypePhoneNumber', 'PKDataDetectorTypeLink'],
        },
        { key: 'card', label: 'Card number', value: card.code },
        { key: 'phone', label: 'Registered phone', value: formatPhone(card.phone) },
        { key: 'terms', label: 'Terms', value: termsText(cfg) },
      ],
    },
  };
}

export function buildPkpass(card, cfg = getConfig()) {
  const files = { 'pass.json': Buffer.from(JSON.stringify(buildPassJson(card, cfg))) };
  for (const name of ['icon.png', 'icon@2x.png', 'icon@3x.png', 'logo.png', 'logo@2x.png', 'logo@3x.png']) {
    const buf = asset(name);
    if (buf) files[name] = buf;
  }
  const stamps = Math.min(card.stamps, cfg.goal);
  for (const suffix of ['', '@2x', '@3x']) {
    const buf = asset(`strip-${stamps}${suffix}.png`);
    if (buf) files[`strip${suffix}.png`] = buf;
  }
  const pass = new PKPass(files, {
    wwdr: cfg.apple.wwdr,
    signerCert: cfg.apple.signerCert,
    signerKey: cfg.apple.signerKey,
    signerKeyPassphrase: cfg.apple.signerKeyPassphrase,
  });
  return pass.getAsBuffer();
}

// Tells every iPhone that has this card to fetch the new version.
// Apple only delivers Wallet pushes through the production APNs server.
export async function pushApple(card, cfg = getConfig()) {
  const tokens = await rpc('apple_push_tokens', { p_card_id: card.id });
  if (!tokens || tokens.length === 0) return { sent: 0, failed: 0 };

  const a = cfg.apple;
  const session = http2.connect(a.apnsHost, {
    cert: a.signerCert,
    key: a.signerKey,
    passphrase: a.signerKeyPassphrase,
  });
  session.on('error', () => {});
  session.setTimeout(10_000, () => session.destroy());

  const results = await Promise.all(tokens.map((token) => new Promise((resolve) => {
    let status = 0;
    let body = '';
    const req = session.request({
      ':method': 'POST',
      ':path': `/3/device/${token}`,
      'apns-topic': a.passTypeId,
      'content-type': 'application/json',
    });
    req.setEncoding('utf8');
    req.on('response', (headers) => { status = headers[':status']; });
    req.on('data', (d) => { body += d; });
    req.on('end', () => resolve({ token, status, body }));
    req.on('error', (err) => resolve({ token, status: 0, body: err.message }));
    req.end('{}');
  })));
  session.close();

  let failed = 0;
  for (const r of results) {
    if (r.status === 200) continue;
    failed += 1;
    console.warn(`APNs push failed (${r.status}): ${r.body}`);
    // 410 = device removed the card; BadDeviceToken = token no longer valid.
    if (r.status === 410 || /BadDeviceToken|Unregistered/.test(r.body)) {
      await rpc('apple_drop_push_token', { p_push_token: r.token });
    }
  }
  return { sent: results.length - failed, failed };
}
