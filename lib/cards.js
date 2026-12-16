// Card helpers shared by the staff and admin APIs.

import { getConfig } from './config.js';
import { HttpError } from './http.js';
import { progressLine } from './content.js';

export function cardSummary(card, cfg = getConfig()) {
  return {
    code: card.code,
    name: card.name,
    stamps: Math.min(card.stamps, cfg.goal),
    goal: cfg.goal,
    status: card.status,
    rewardsAvailable: card.rewards_available || 0,
    rewardReady: card.status === 'active' && card.rewards_available > 0,
    rewardText: cfg.rewardText,
    progress: progressLine(card, cfg),
    rewardsRedeemed: card.rewards_redeemed,
  };
}

export function cleanCode(code) {
  const c = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length < 4 || c.length > 20) throw new HttpError(400, 'Enter a valid card code.');
  return c;
}

export function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}
