// One-time setup: creates (or updates) the loyalty program "class" in Google Wallet.
// Run after setting GOOGLE_ISSUER_ID, GOOGLE_SERVICE_ACCOUNT_JSON and BASE_URL:
//   node --env-file=.env scripts/google-create-class.mjs

import { getConfig, googleEnabled } from '../lib/config.js';
import { buildClass, classId, googleApi } from '../lib/google.js';

const cfg = getConfig();
if (!googleEnabled(cfg)) {
  console.error('Set GOOGLE_ISSUER_ID, GOOGLE_SERVICE_ACCOUNT_JSON and BASE_URL first.');
  process.exit(1);
}

const body = buildClass(cfg);
const id = encodeURIComponent(classId(cfg));
const existing = await googleApi('GET', `/loyaltyClass/${id}`, null, cfg);
const r = existing.status === 200
  ? await googleApi('PUT', `/loyaltyClass/${id}`, { ...existing.body, ...body }, cfg)
  : await googleApi('POST', '/loyaltyClass', body, cfg);

if (r.status >= 300) {
  console.error(`Google returned ${r.status}:`, JSON.stringify(r.body, null, 2));
  process.exit(1);
}
console.log(`${existing.status === 200 ? 'Updated' : 'Created'} loyalty class ${classId(cfg)}.`);
