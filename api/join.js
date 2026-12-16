// GET  /api/join  → program details for the sign-up page
// POST /api/join  → create a customer and their card

import { getConfig } from '../lib/config.js';
import { rpc } from '../lib/db.js';
import { handler, readJson, sendJson, HttpError, requireMethod } from '../lib/http.js';
import { normalizePhone } from '../lib/phone.js';
import { earnLine } from '../lib/content.js';

export function programInfo(cfg = getConfig()) {
  return {
    programName: cfg.programName,
    goal: cfg.goal,
    minAmount: cfg.minAmount,
    stampRule: cfg.stampRule,
    rewardText: cfg.rewardText,
    earnLine: earnLine(cfg),
    phoneDisplay: cfg.phoneDisplay,
    whatsapp: cfg.whatsapp,
  };
}

export default handler(async (req, res) => {
  requireMethod(req, 'GET', 'POST');
  if (req.method === 'GET') return sendJson(res, 200, { ok: true, program: programInfo() });

  const body = await readJson(req);
  // Hidden "website" field: people leave it empty, spam bots fill it in.
  if (body.website) return sendJson(res, 200, { ok: true });

  const name = String(body.name || '').trim().replace(/\s+/g, ' ');
  const phone = normalizePhone(body.phone);
  const email = String(body.email || '').trim();

  if (name.length < 2 || name.length > 60) throw new HttpError(400, 'Please enter your name.');
  if (!phone) throw new HttpError(400, 'Please enter a valid phone number.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please check your email address.');
  if (body.consent !== true) throw new HttpError(400, 'Please accept the program terms to join.');

  const result = await rpc('create_card', { p_name: name, p_phone: phone, p_email: email || null });
  if (!result.ok && result.error === 'phone_exists') {
    const cfg = getConfig();
    return sendJson(res, 409, {
      ok: false,
      error: `This number already has a card. WhatsApp us on ${cfg.phoneDisplay} and we'll send it to you again.`,
    });
  }
  if (!result.ok) throw new Error(`create_card failed: ${result.error}`);

  const { code, auth_token: token } = result.card;
  return sendJson(res, 201, { ok: true, cardUrl: `/card?c=${code}&t=${token}` });
});
