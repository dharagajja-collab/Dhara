import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getConfig } from '../config'

const cfg = getConfig()

export const isSupabaseConfigured = cfg.configured

/**
 * A single shared Supabase client (Auth + Postgres + Realtime + Storage).
 * When the project is not configured yet, the client still exists but every
 * call fails with a network/auth error and the UI shows a setup notice instead.
 */
export const supabase: SupabaseClient = createClient(
  cfg.configured ? cfg.supabaseUrl : 'https://not-configured.supabase.co',
  cfg.configured ? cfg.supabaseAnonKey : 'public-anon-key-not-configured-yet',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
    },
    realtime: {
      params: { eventsPerSecond: 10 },
    },
  },
)
