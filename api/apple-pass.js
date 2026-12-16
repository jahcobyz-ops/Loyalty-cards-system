// GET /api/apple-pass?c=CODE&t=TOKEN → the signed .pkpass file (Add to Apple Wallet).

import { getConfig, appleEnabled } from '../lib/config.js';
import { rpc } from '../lib/db.js';
import { handler, query, HttpError, requireMethod } from '../lib/http.js';
import { buildPkpass } from '../lib/apple.js';

export default handler(async (req, res) => {
  requireMethod(req, 'GET');
  const cfg = getConfig();
  if (!appleEnabled(cfg)) throw new HttpError(503, 'Apple Wallet is not set up yet');
  const { c, t } = query(req);
  const card = c && t ? await rpc('get_card_with_token', { p_code: c, p_token: t }) : null;
  if (!card) throw new HttpError(404, 'Card not found');

  const file = buildPkpass(card, cfg);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/vnd.apple.pkpass');
  res.setHeader('Content-Disposition', 'attachment; filename="quick-runs-card.pkpass"');
  res.setHeader('Cache-Control', 'no-store');
  res.end(file);
});
