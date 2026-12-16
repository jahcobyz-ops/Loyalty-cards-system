// Staff login sessions: a signed cookie (HMAC-SHA256). Staff are re-checked
// in the database on every request, so deactivating someone logs them out.

import crypto from 'node:crypto';
import { getConfig } from './config.js';
import { cookies, HttpError } from './http.js';
import { rpc } from './db.js';

const COOKIE = 'qr_staff';
const HOURS = 14;

function secret() {
  const s = getConfig().sessionSecret;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set (32+ characters)');
  return s;
}

function sign(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}

export function createToken(staff, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ id: staff.id, exp: now + HOURS * 3600_000 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function readToken(token, now = Date.now()) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.exp > now ? data : null;
  } catch {
    return null;
  }
}

export function sessionCookie(token, secure = true) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${HOURS * 3600}${secure ? '; Secure' : ''}`;
}

export function clearCookie(secure = true) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
}

// Returns the logged-in staff member or throws 401/403.
export async function requireStaff(req, role) {
  const data = readToken(cookies(req)[COOKIE]);
  if (!data) throw new HttpError(401, 'not_logged_in');
  const staff = await rpc('get_staff', { p_id: data.id });
  if (!staff || !staff.active) throw new HttpError(401, 'not_logged_in');
  if (role === 'admin' && staff.role !== 'admin') throw new HttpError(403, 'admin_only');
  return staff;
}
