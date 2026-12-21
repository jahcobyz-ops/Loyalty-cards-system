// Google Wallet: one loyalty "class" (the program) and one "object" per card.
// The object is created through the API, the customer saves it with a signed
// link, and every stamp updates it through the API.

import crypto from 'node:crypto';
import { getConfig } from './config.js';
import { rpc } from './db.js';
import { stampsLabel, progressLine, howItWorks, termsText, scanLink, rewardDetail } from './content.js';

// Bump when the stamp images change, so Google fetches the new ones.
const IMAGE_VERSION = 4;
// Bump when the logo changes: the program class is updated to the new link.
const LOGO_VERSION = 2;

const SCOPE = 'https://www.googleapis.com/auth/wallet_object.issuer';
let cachedToken = null;

function signJwt(payload, privateKey) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey).toString('base64url');
  return `${header}.${body}.${sig}`;
}

export function classId(cfg = getConfig()) {
  return `${cfg.google.issuerId}.${cfg.google.classSuffix}`;
}

export function objectId(card, cfg = getConfig()) {
  return `${cfg.google.issuerId}.${card.code}`;
}

export function buildClass(cfg = getConfig()) {
  return {
    id: classId(cfg),
    issuerName: cfg.businessName,
    programName: cfg.programName,
    programLogo: {
      sourceUri: { uri: `${cfg.baseUrl}/brand/logo-square.png?v=${LOGO_VERSION}` },
      contentDescription: { defaultValue: { language: 'en-US', value: `${cfg.businessName} logo` } },
    },
    hexBackgroundColor: '#1A1A1A',
    countryCode: 'KY',
    reviewStatus: 'UNDER_REVIEW',
    multipleDevicesAndHoldersAllowedStatus: 'ONE_USER_ALL_DEVICES',
  };
}

export function buildObject(card, cfg = getConfig()) {
  const stamps = Math.min(card.stamps, cfg.goal);
  return {
    id: objectId(card, cfg),
    classId: classId(cfg),
    state: card.status === 'active' ? 'ACTIVE' : 'INACTIVE',
    accountId: card.code,
    accountName: card.name,
    loyaltyPoints: { label: 'Stamps', balance: { string: stampsLabel(card, cfg) } },
    secondaryLoyaltyPoints: { label: 'Rewards ready', balance: { int: card.rewards_available || 0 } },
    barcode: { type: 'QR_CODE', value: scanLink(card, cfg), alternateText: card.code },
    heroImage: {
      sourceUri: { uri: `${cfg.baseUrl}/strips/google-${stamps}.png?v=${IMAGE_VERSION}` },
      contentDescription: { defaultValue: { language: 'en-US', value: `${stamps} of ${cfg.goal} stamps` } },
    },
    textModulesData: [
      { id: 'progress', header: 'Progress', body: progressLine(card, cfg) },
      { id: 'reward', header: 'Your reward', body: rewardDetail(card, cfg) },
      { id: 'how', header: 'How it works', body: howItWorks(cfg) },
      { id: 'terms', header: 'Terms', body: termsText(cfg) },
    ],
    linksModuleData: {
      uris: [
        { id: 'book', uri: cfg.whatsapp, description: `Book on WhatsApp ${cfg.phoneDisplay}` },
        { id: 'site', uri: cfg.website, description: 'quickruns.ky' },
      ],
    },
  };
}

async function accessToken(cfg) {
  if (cachedToken && cachedToken.exp > Date.now() + 60_000) return cachedToken.value;
  const sa = cfg.google.serviceAccount;
  const now = Math.floor(Date.now() / 1000);
  const assertion = signJwt(
    { iss: sa.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 },
    sa.private_key,
  );
  const res = await fetch(cfg.google.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  if (!res.ok) throw new Error(`Google token error ${res.status}: ${await res.text()}`);
  const json = await res.json();
  cachedToken = { value: json.access_token, exp: Date.now() + json.expires_in * 1000 };
  return cachedToken.value;
}

export async function googleApi(method, path, body, cfg = getConfig()) {
  const res = await fetch(`${cfg.google.apiBase}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await accessToken(cfg)}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

// Makes sure the program "class" exists (created once, then remembered).
let classReady = false;
export async function ensureClass(cfg = getConfig()) {
  if (classReady) return;
  const id = encodeURIComponent(classId(cfg));
  const r = await googleApi('GET', `/loyaltyClass/${id}`, null, cfg);
  if (r.status === 404) {
    const c = await googleApi('POST', '/loyaltyClass', buildClass(cfg), cfg);
    if (c.status >= 300 && c.status !== 409) {
      throw new Error(`Google Wallet class error ${c.status}: ${JSON.stringify(c.body)}`);
    }
  } else if (r.status >= 300) {
    throw new Error(`Google Wallet class error ${r.status}: ${JSON.stringify(r.body)}`);
  } else {
    // Class already exists: if the logo link changed, point it at the new one.
    const want = buildClass(cfg).programLogo;
    if (r.body?.programLogo?.sourceUri?.uri !== want.sourceUri.uri) {
      const u = await googleApi('PATCH', `/loyaltyClass/${id}`, { programLogo: want, reviewStatus: 'UNDER_REVIEW' }, cfg);
      // Not fatal: cards still save with the old logo.
      if (u.status >= 300) console.error(`Google Wallet logo update ${u.status}: ${JSON.stringify(u.body)}`);
    }
  }
  classReady = true;
}

// Creates the card's object if needed, or refreshes it. Called before showing
// the "Add to Google Wallet" button.
export async function ensureObject(card, cfg = getConfig()) {
  await ensureClass(cfg);
  const obj = buildObject(card, cfg);
  const id = encodeURIComponent(obj.id);
  let r = await googleApi('PUT', `/loyaltyObject/${id}`, obj, cfg);
  if (r.status === 404) r = await googleApi('POST', '/loyaltyObject', obj, cfg);
  if (r.status >= 300 && r.status !== 409) {
    throw new Error(`Google Wallet object error ${r.status}: ${JSON.stringify(r.body)}`);
  }
  if (!card.google_object) await rpc('mark_google_object', { p_card_id: card.id });
}

// After a stamp: update the card in Google Wallet (only if it was ever created).
export async function updateGoogle(card, cfg = getConfig()) {
  if (!card.google_object) return { skipped: true };
  await ensureObject(card, cfg);
  return { updated: true };
}

// The link behind the "Add to Google Wallet" button.
export function saveUrl(card, cfg = getConfig()) {
  const sa = cfg.google.serviceAccount;
  const jwt = signJwt({
    iss: sa.client_email,
    aud: 'google',
    typ: 'savetowallet',
    iat: Math.floor(Date.now() / 1000),
    origins: [cfg.baseUrl],
    payload: { loyaltyObjects: [{ id: objectId(card, cfg), classId: classId(cfg) }] },
  }, sa.private_key);
  return `https://pay.google.com/gp/v/save/${jwt}`;
}
