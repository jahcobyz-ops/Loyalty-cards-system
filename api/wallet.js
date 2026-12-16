// Apple Wallet web service. iPhones call these URLs by themselves
// (BASE_URL/wallet/v1/...), as described in Apple's PassKit web service spec:
//
//   POST   /v1/devices/{device}/registrations/{passTypeId}/{serial}   register for updates
//   GET    /v1/devices/{device}/registrations/{passTypeId}            which cards changed
//   DELETE /v1/devices/{device}/registrations/{passTypeId}/{serial}   card removed from Wallet
//   GET    /v1/passes/{passTypeId}/{serial}                           download latest card
//   POST   /v1/log                                                    error messages from devices

import { getConfig, appleEnabled } from '../lib/config.js';
import { rpc } from '../lib/db.js';
import { handler, query, readJson, sendJson, sendEmpty } from '../lib/http.js';
import { buildPkpass } from '../lib/apple.js';

function routePath(req) {
  const q = query(req);
  if (q.path) return q.path.replace(/^\/+/, '');
  const url = new URL(req.url, 'http://localhost').pathname;
  const i = url.indexOf('/wallet/');
  return i >= 0 ? url.slice(i + '/wallet/'.length) : '';
}

function authToken(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('ApplePass ') ? h.slice('ApplePass '.length).trim() : '';
}

export default handler(async (req, res) => {
  const cfg = getConfig();
  if (!appleEnabled(cfg)) return sendEmpty(res, 503);
  const parts = routePath(req).split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] !== 'v1') return sendEmpty(res, 404);

  // POST /v1/log
  if (parts[1] === 'log' && req.method === 'POST') {
    const body = await readJson(req).catch(() => ({}));
    for (const line of body.logs || []) console.warn(`[Apple Wallet] ${line}`);
    return sendEmpty(res, 200);
  }

  // /v1/devices/{device}/registrations/{passTypeId}[/{serial}]
  if (parts[1] === 'devices' && parts[3] === 'registrations') {
    const [, , device, , passTypeId, serial] = parts;
    if (passTypeId !== cfg.apple.passTypeId) return sendEmpty(res, 404);

    if (req.method === 'GET' && !serial) {
      const since = query(req).passesUpdatedSince;
      const sinceMs = /^\d+$/.test(since || '') ? Number(since) : null;
      const result = await rpc('apple_updated_serials', { p_device: device, p_since_ms: sinceMs });
      if (!result.serialNumbers.length) return sendEmpty(res, 204);
      return sendJson(res, 200, result);
    }
    if (req.method === 'POST' && serial) {
      const body = await readJson(req);
      if (!body.pushToken) return sendEmpty(res, 400);
      const r = await rpc('apple_register', {
        p_device: device, p_push_token: body.pushToken, p_code: serial, p_token: authToken(req),
      });
      return sendEmpty(res, r === 'created' ? 201 : r === 'exists' ? 200 : 401);
    }
    if (req.method === 'DELETE' && serial) {
      const r = await rpc('apple_unregister', { p_device: device, p_code: serial, p_token: authToken(req) });
      return sendEmpty(res, r === 'ok' ? 200 : 401);
    }
    return sendEmpty(res, 405);
  }

  // GET /v1/passes/{passTypeId}/{serial}
  if (parts[1] === 'passes' && req.method === 'GET') {
    const [, , passTypeId, serial] = parts;
    if (passTypeId !== cfg.apple.passTypeId || !serial) return sendEmpty(res, 404);
    const card = await rpc('get_card_with_token', { p_code: serial, p_token: authToken(req) });
    if (!card) return sendEmpty(res, 401);
    const file = buildPkpass(card, cfg);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/vnd.apple.pkpass');
    res.setHeader('Last-Modified', new Date(Number(card.updated_ms)).toUTCString());
    res.setHeader('Cache-Control', 'no-store');
    return res.end(file);
  }

  return sendEmpty(res, 404);
});
