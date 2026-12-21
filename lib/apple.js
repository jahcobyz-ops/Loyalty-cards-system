// Apple Wallet: builds and signs the .pkpass file, and sends the "this card
// changed" push so iPhones download the new version.

import fs from 'node:fs';
import http2 from 'node:http2';
import { PKPass } from 'passkit-generator';
import { getConfig } from './config.js';
import { formatPhone } from './phone.js';
import {
  stampsLabel, progressLine, earnLine, latestUpdate, howItWorks, termsText, scanLink, rewardShort, readyCount, rewardDetail,
} from './content.js';

export { latestUpdate };
import { rpc } from './db.js';

const ASSETS = new URL('../pass-assets/', import.meta.url);

function asset(name) {
  try {
    return fs.readFileSync(new URL(name, ASSETS));
  } catch {
    return null;
  }
}

export function buildPassJson(card, cfg = getConfig()) {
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
    // Apple draws all card text in its own font (no pass can change it), so
    // the brand look comes from the logo and stamp images; labels stay a
    // quiet grey, values white.
    labelColor: 'rgb(170, 170, 170)',
    sharingProhibited: true,
    voided: card.status !== 'active',
    barcodes: [
      { format: 'PKBarcodeFormatQR', message: scanLink(card, cfg), messageEncoding: 'iso-8859-1', altText: card.code },
    ],
    storeCard: {
      headerFields: [{ key: 'stamps', label: 'STAMPS', value: stampsLabel(card, cfg), textAlignment: 'PKTextAlignmentRight' }],
      // Apple shows secondary + auxiliary fields together on ONE row (max 4)
      // and shrinks text that doesn't fit, so keep these 3 values short.
      // Longer text lives on the back.
      secondaryFields: [
        { key: 'member', label: 'MEMBER', value: card.name },
      ],
      auxiliaryFields: [
        { key: 'reward', label: 'REWARD', value: rewardShort(cfg) },
        { key: 'ready', label: 'READY TO USE', value: readyCount(card), textAlignment: 'PKTextAlignmentRight' },
      ],
      backFields: [
        { key: 'latest', label: 'Latest update', value: latestUpdate(card, cfg), changeMessage: '%@' },
        { key: 'progress', label: 'Progress', value: progressLine(card, cfg) },
        { key: 'reward-info', label: 'Your reward', value: rewardDetail(card, cfg) },
        { key: 'earn', label: 'Earn', value: earnLine(cfg) },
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
