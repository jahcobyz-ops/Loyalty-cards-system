// All database access goes through Postgres functions (see supabase/migrations).
// In production they are called through Supabase with the service role key.
// Tests swap in a direct Postgres connection with setRpc().

import { createClient } from '@supabase/supabase-js';
import { getConfig } from './config.js';

let client = null;
let override = null;

export function setRpc(fn) {
  override = fn;
}

export async function rpc(name, params = {}) {
  if (override) return override(name, params);
  if (!client) {
    const cfg = getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseKey) throw new Error('Supabase is not configured');
    client = createClient(cfg.supabaseUrl, cfg.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  const { data, error } = await client.rpc(name, params);
  if (error) throw new Error(`Database error in ${name}: ${error.message}`);
  return data;
}
