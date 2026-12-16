// GET /api/card?c=CODE&t=TOKEN → the customer's card and its wallet buttons.

import { getConfig, appleEnabled, googleEnabled } from '../lib/config.js';
import { rpc } from '../lib/db.js';
import { handler, query, sendJson, HttpError, requireMethod } from '../lib/http.js';
import { progressLine, earnLine } from '../lib/content.js';
import { ensureObject, saveUrl } from '../lib/google.js';

export default handler(async (req, res) => {
  requireMethod(req, 'GET');
  const { c, t } = query(req);
  if (!c || !t) throw new HttpError(404, 'Card not found');
  const card = await rpc('get_card_with_token', { p_code: c, p_token: t });
  if (!card) throw new HttpError(404, 'Card not found');

  const cfg = getConfig();
  let googleUrl = null;
  if (googleEnabled(cfg) && card.status === 'active') {
    try {
      await ensureObject(card, cfg);
      googleUrl = saveUrl(card, cfg);
    } catch (err) {
      console.error(err);
    }
  }

  return sendJson(res, 200, {
    ok: true,
    card: {
      code: card.code,
      name: card.name,
      stamps: Math.min(card.stamps, cfg.goal),
      goal: cfg.goal,
      status: card.status,
      progress: progressLine(card, cfg),
      rewardText: cfg.rewardText,
      rewardsRedeemed: card.rewards_redeemed,
      rewardsAvailable: card.rewards_available,
      earn: earnLine(cfg),
    },
    appleUrl: appleEnabled(cfg) && card.status === 'active'
      ? `/api/apple-pass?c=${card.code}&t=${encodeURIComponent(t)}`
      : null,
    googleUrl,
    phoneDisplay: cfg.phoneDisplay,
    whatsapp: cfg.whatsapp,
  });
});
