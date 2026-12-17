// Admin API (admin staff only). ?a= picks the action:
//   GET  stats                     GET cards?q=            GET card?code=
//   POST adjust {code, stamps, note}
//   POST status {code, status, note}
//   GET  staff                     POST staff-create {name, pin, role}
//   POST staff-active {id, active}
//   GET  setup                     POST setup-test   (wallet settings check)

import { getConfig } from '../lib/config.js';
import { rpc } from '../lib/db.js';
import { handler, query, readJson, sendJson, HttpError } from '../lib/http.js';
import { requireStaff } from '../lib/session.js';
import { formatPhone } from '../lib/phone.js';
import { refreshWallets } from '../lib/updates.js';
import { cardSummary, cleanCode, isUuid } from '../lib/cards.js';
import { setupStatus, testGoogle } from '../lib/setup-check.js';

export default handler(async (req, res) => {
  const cfg = getConfig();
  const action = query(req).a;
  const admin = await requireStaff(req, 'admin');

  if (action === 'stats' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, stats: await rpc('program_stats') });
  }

  if (action === 'cards' && req.method === 'GET') {
    const q = String(query(req).q || '').slice(0, 60);
    const cards = await rpc('list_cards', { p_search: q, p_limit: 200 });
    return sendJson(res, 200, {
      ok: true,
      goal: cfg.goal,
      cards: cards.map((c) => ({ ...c, phone_display: formatPhone(c.phone) })),
    });
  }

  if (action === 'card' && req.method === 'GET') {
    const code = cleanCode(query(req).code);
    const card = await rpc('get_card', { p_code: code });
    if (!card) throw new HttpError(404, 'No card with that code.');
    const history = await rpc('card_history', { p_code: code });
    const link = `${cfg.baseUrl}/card?c=${card.code}&t=${card.auth_token}`;
    const firstName = card.name.split(' ')[0];
    const text = `Hi ${firstName}, here is your ${cfg.programName} card from Quick Runs Cayman. Tap to add it to your wallet: ${link}`;
    return sendJson(res, 200, {
      ok: true,
      card: {
        ...cardSummary(card, cfg),
        phone: formatPhone(card.phone),
        email: card.email,
        created_at: card.created_at,
        link,
        whatsappLink: `https://wa.me/${card.phone}?text=${encodeURIComponent(text)}`,
      },
      history,
    });
  }

  if (action === 'adjust' && req.method === 'POST') {
    const body = await readJson(req);
    const r = await rpc('adjust_stamps', {
      p_code: cleanCode(body.code), p_staff: admin.id,
      p_stamps: Number.parseInt(body.stamps, 10), p_rewards: Number.parseInt(body.rewards, 10),
      p_goal: cfg.goal, p_note: String(body.note || '').slice(0, 200),
    });
    if (!r.ok) {
      const msg = {
        invalid_stamps: `Stamps must be 0 to ${cfg.goal - 1}. A full card turns into a reward.`,
        invalid_rewards: 'Rewards ready must be 0 to 20.',
        note_required: 'Add a reason for the change.',
      }[r.error];
      throw new HttpError(400, msg || r.error);
    }
    const warnings = await refreshWallets(r.card);
    return sendJson(res, 200, { ok: true, card: cardSummary(r.card, cfg), warnings });
  }

  if (action === 'status' && req.method === 'POST') {
    const body = await readJson(req);
    const r = await rpc('set_card_status', {
      p_code: cleanCode(body.code), p_staff: admin.id, p_status: body.status,
      p_note: String(body.note || '').slice(0, 200),
    });
    if (!r.ok) throw new HttpError(400, r.error);
    const warnings = await refreshWallets(r.card);
    return sendJson(res, 200, { ok: true, card: cardSummary(r.card, cfg), warnings });
  }

  if (action === 'staff' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, staff: await rpc('list_staff') });
  }

  if (action === 'staff-create' && req.method === 'POST') {
    const body = await readJson(req);
    const name = String(body.name || '').trim();
    if (name.length < 2) throw new HttpError(400, 'Enter a name.');
    const r = await rpc('create_staff', { p_name: name, p_pin: String(body.pin || ''), p_role: body.role === 'admin' ? 'admin' : 'driver' });
    if (!r.ok) {
      const msg = { pin_format: 'PIN must be 6 to 10 digits.', pin_taken: 'That PIN is already used. Pick another.' }[r.error];
      throw new HttpError(400, msg || r.error);
    }
    return sendJson(res, 201, { ok: true, staff: r.staff });
  }

  if (action === 'staff-active' && req.method === 'POST') {
    const body = await readJson(req);
    if (!isUuid(body.id)) throw new HttpError(400, 'Staff member not found.');
    if (body.id === admin.id && body.active === false) throw new HttpError(400, 'You cannot deactivate yourself.');
    const r = await rpc('set_staff_active', { p_id: body.id, p_active: body.active === true });
    if (!r.ok) throw new HttpError(404, 'Staff member not found.');
    return sendJson(res, 200, { ok: true });
  }

  if (action === 'setup' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, setup: setupStatus(process.env, cfg) });
  }

  if (action === 'setup-test' && req.method === 'POST') {
    return sendJson(res, 200, { ok: true, google: await testGoogle(cfg) });
  }

  throw new HttpError(404, 'Unknown action');
});
