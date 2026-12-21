// All settings come from environment variables (set them in Vercel → Project → Settings → Environment Variables).
// See .env.example for the full list.

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// PEM values can be pasted as-is or base64-encoded (easier in some dashboards).
export function pem(value) {
  if (!value) return '';
  const v = value.trim();
  if (v.includes('-----BEGIN')) return v.replace(/\\n/g, '\n');
  return Buffer.from(v, 'base64').toString('utf8');
}

export function getConfig() {
  const env = process.env;
  return {
    baseUrl: (env.BASE_URL || '').replace(/\/+$/, ''),
    goal: Math.round(num(env.LOYALTY_GOAL, 8)),
    minAmount: num(env.LOYALTY_MIN_AMOUNT, 12),
    stampRule: env.STAMP_RULE === 'per_ride' ? 'per_ride' : 'per_amount',
    rewardText: env.REWARD_TEXT || 'CI$8 off your next ride',
    programName: env.PROGRAM_NAME || 'Quick Runs Rewards',
    businessName: 'Quick Runs Cayman',
    phoneDisplay: '+1 (345) 327-4460',
    whatsapp: 'https://api.whatsapp.com/send?phone=13453274460',
    website: 'https://www.quickruns.ky',
    sessionSecret: env.SESSION_SECRET || '',
    supabaseUrl: env.SUPABASE_URL || '',
    supabaseKey: env.SUPABASE_SERVICE_ROLE_KEY || '',
    apple: {
      passTypeId: env.APPLE_PASS_TYPE_ID || '',
      teamId: env.APPLE_TEAM_ID || '',
      signerCert: pem(env.APPLE_PASS_CERT),
      signerKey: pem(env.APPLE_PASS_KEY),
      signerKeyPassphrase: env.APPLE_PASS_KEY_PASSPHRASE || undefined,
      wwdr: pem(env.APPLE_WWDR_CERT),
      apnsHost: env.APNS_HOST || 'https://api.push.apple.com',
    },
    google: {
      issuerId: env.GOOGLE_ISSUER_ID || '',
      classSuffix: env.GOOGLE_CLASS_SUFFIX || 'quickruns_loyalty',
      serviceAccount: parseServiceAccount(env.GOOGLE_SERVICE_ACCOUNT_JSON),
      apiBase: env.GOOGLE_WALLET_API || 'https://walletobjects.googleapis.com/walletobjects/v1',
      tokenUrl: env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
    },
  };
}

function parseServiceAccount(raw) {
  return readServiceAccount(raw).account;
}

// Reads the Google service account key as pasted into Vercel: the JSON file
// itself, the JSON wrapped in quotes, or base64 of it. Returns the account,
// or the reason it could not be used (never the key itself).
export function readServiceAccount(raw) {
  if (!raw || !raw.trim()) return { account: null, problem: 'missing' };
  const text = raw.trim();
  const candidates = [text];
  if (/^(['"]).*\1$/s.test(text)) candidates.push(text.slice(1, -1).trim()); // wrapped in quotes
  if (!/^['"{]/.test(text)) candidates.push(Buffer.from(text, 'base64').toString('utf8').trim());
  let json = null;
  for (const c of candidates) {
    try {
      let v = JSON.parse(c);
      if (typeof v === 'string') v = JSON.parse(v); // JSON pasted as an escaped string
      if (v && typeof v === 'object') { json = v; break; }
    } catch { /* try the next form */ }
  }
  if (!json) return { account: null, problem: 'not_json' };
  if (!json.client_email || !json.private_key) return { account: null, problem: 'not_service_account' };
  const account = { ...json, private_key: String(json.private_key).replace(/\\n/g, '\n') };
  return { account, problem: null };
}

export function appleEnabled(cfg = getConfig()) {
  const a = cfg.apple;
  return Boolean(a.passTypeId && a.teamId && a.signerCert && a.signerKey && a.wwdr && cfg.baseUrl);
}

export function googleEnabled(cfg = getConfig()) {
  return Boolean(cfg.google.issuerId && cfg.google.serviceAccount && cfg.baseUrl);
}
