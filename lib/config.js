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
    goal: Math.round(num(env.LOYALTY_GOAL, 10)),
    minAmount: num(env.LOYALTY_MIN_AMOUNT, 12),
    stampRule: env.STAMP_RULE === 'per_amount' ? 'per_amount' : 'per_ride',
    rewardText: env.REWARD_TEXT || 'Discount on your next booking',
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
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const json = JSON.parse(text);
    return json.client_email && json.private_key ? json : null;
  } catch {
    return null;
  }
}

export function appleEnabled(cfg = getConfig()) {
  const a = cfg.apple;
  return Boolean(a.passTypeId && a.teamId && a.signerCert && a.signerKey && a.wwdr && cfg.baseUrl);
}

export function googleEnabled(cfg = getConfig()) {
  return Boolean(cfg.google.issuerId && cfg.google.serviceAccount && cfg.baseUrl);
}
