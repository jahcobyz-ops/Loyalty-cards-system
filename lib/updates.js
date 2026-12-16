// After any change to a card, refresh it in Apple Wallet and Google Wallet.
// A wallet failure never undoes the stamp: it is reported back as a warning.

import { getConfig, appleEnabled, googleEnabled } from './config.js';
import { pushApple } from './apple.js';
import { updateGoogle } from './google.js';

export async function refreshWallets(card) {
  const cfg = getConfig();
  const warnings = [];
  const jobs = [];
  if (appleEnabled(cfg)) {
    jobs.push(pushApple(card, cfg).then((r) => {
      if (r.failed) warnings.push(`Apple Wallet update failed on ${r.failed} device(s).`);
    }).catch((err) => {
      console.error(err);
      warnings.push('Apple Wallet update failed.');
    }));
  }
  if (googleEnabled(cfg)) {
    jobs.push(updateGoogle(card, cfg).catch((err) => {
      console.error(err);
      warnings.push('Google Wallet update failed.');
    }));
  }
  await Promise.all(jobs);
  return warnings;
}
