// Local test server: runs the API and pages without Vercel, against a local
// Postgres that has supabase/migrations/001_loyalty.sql applied.
//   DATABASE_URL=postgres://... BASE_URL=http://localhost:3000 SESSION_SECRET=... node scripts/dev-server.mjs

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { setRpc } from '../lib/db.js';

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

setRpc(async (name, params) => {
  const keys = Object.keys(params);
  const args = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
  const { rows } = await pool.query(`select public.${name}(${args}) as r`, keys.map((k) => params[k]));
  return rows[0].r;
});

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/wallet/')) {
      const mod = await import('../api/wallet.js');
      return mod.default(req, res);
    }
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5).replace(/[^a-z-]/g, '');
      const file = path.join(root, 'api', `${name}.js`);
      if (!fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
      const mod = await import(`../api/${name}.js`);
      return mod.default(req, res);
    }
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    if (!path.extname(p)) p += '.html';
    const file = path.join(root, 'public', path.normalize(p));
    if (!file.startsWith(path.join(root, 'public')) || !fs.existsSync(file)) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    console.error(err);
    res.statusCode = 500;
    res.end();
  }
});

const port = Number(process.env.PORT || 3000);
server.listen(port, () => console.log(`Loyalty app on http://localhost:${port}`));
