// Staff (drivers) API. ?a= picks the action:
//   POST login {pin}          GET me          POST logout
//   GET  card?code=           look up a scanned card
//   POST stamp {code, amount, note?, force?}
//   POST redeem {code}

import { getConfig } from '../lib/config.js';
import { rpc } from '../lib/db.js';
import { handler, query, readJson, sendJson, HttpError, clientIp } from '../lib/http.js';
import { createToken, sessionCookie, clearCookie, requireStaff } from '../lib/session.js';
import { cardSummary, cleanCode } from '../lib/cards.js';
import { refreshWallets } from '../lib/updates.js';

const MESSAGES = {
  not_found: 'No card with that code.',
  void: 'This card has been cancelled.',
  below_minimum: 'This ride is under the minimum, so it does not earn a stamp.',
  reward_ready: 'This card is full. Use the reward first, then stamp the new card.',
  not_enough_stamps: 'This card does not have enough stamps for a reward yet.',
  recent_stamp: 'This card got a stamp in the last 10 minutes.',
};

function secureCookies(cfg) {
  return !cfg.baseUrl.startsWith('http://');
}

export default handler(async (req, res) => {
  const cfg = getConfig();
  const action = query(req).a;

  if (action === 'login' && req.method === 'POST') {
    const { pin } = await readJson(req);
    const r = await rpc('staff_login', { p_pin: String(pin || ''), p_ip: clientIp(req) });
    if (!r.ok) {
      const msg = r.error === 'locked' ? 'Too many wrong PINs. Try again in 15 minutes.' : 'Wrong PIN.';
      return sendJson(res, r.error === 'locked' ? 429 : 401, { ok: false, error: msg });
    }
    return sendJson(res, 200, { ok: true, staff: r.staff }, {
      'Set-Cookie': sessionCookie(createToken(r.staff), secureCookies(cfg)),
    });
  }

  if (action === 'logout' && req.method === 'POST') {
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie(secureCookies(cfg)) });
  }

  const staff = await requireStaff(req);

  if (action === 'me' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      staff,
      program: { goal: cfg.goal, minAmount: cfg.minAmount, stampRule: cfg.stampRule, rewardText: cfg.rewardText },
    });
  }

  if (action === 'card' && req.method === 'GET') {
    const card = await rpc('get_card', { p_code: cleanCode(query(req).code) });
    if (!card) throw new HttpError(404, MESSAGES.not_found);
    return sendJson(res, 200, { ok: true, card: cardSummary(card, cfg) });
  }

  if (action === 'stamp' && req.method === 'POST') {
    const body = await readJson(req);
    const amount = Math.round(Number(body.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) throw new HttpError(400, 'Enter the ride amount in CI$.');
    const r = await rpc('add_stamp', {
      p_code: cleanCode(body.code),
      p_amount: amount,
      p_staff: staff.id,
      p_min: cfg.minAmount,
      p_goal: cfg.goal,
      p_rule: cfg.stampRule,
      p_note: body.note ? String(body.note).slice(0, 200) : null,
      p_force: body.force === true,
    });
    if (!r.ok) {
      return sendJson(res, r.error === 'recent_stamp' ? 409 : 400, {
        ok: false, error: MESSAGES[r.error] || r.error, code: r.error,
      });
    }
    const warnings = await refreshWallets(r.card);
    return sendJson(res, 200, { ok: true, added: r.added, card: cardSummary(r.card, cfg), warnings });
  }

  if (action === 'redeem' && req.method === 'POST') {
    const body = await readJson(req);
    const r = await rpc('redeem_reward', {
      p_code: cleanCode(body.code), p_staff: staff.id, p_goal: cfg.goal,
      p_note: body.note ? String(body.note).slice(0, 200) : null,
    });
    if (!r.ok) return sendJson(res, 400, { ok: false, error: MESSAGES[r.error] || r.error, code: r.error });
    const warnings = await refreshWallets(r.card);
    return sendJson(res, 200, { ok: true, card: cardSummary(r.card, cfg), warnings });
  }

  throw new HttpError(404, 'Unknown action');
});
