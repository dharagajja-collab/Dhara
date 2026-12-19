// Runtime configuration. Supabase URL + public anon key are injected by
// /config.js (served by server.mjs in production and the Vite dev middleware)
// so no credentials are ever baked into the bundle. Values are safe for the
// browser; authorization is enforced by Row Level Security in Postgres.

export interface FleetxConfig {
  supabaseUrl: string
  supabaseAnonKey: string
  configured: boolean
}

declare global {
  interface Window {
    __FLEETX_CONFIG__?: { supabaseUrl?: string; supabaseAnonKey?: string }
  }
}

let cached: FleetxConfig | null = null

export function getConfig(): FleetxConfig {
  if (cached) return cached
  const env = (import.meta.env ?? {}) as Record<string, string | undefined>
  const runtime = (typeof window !== 'undefined' && window.__FLEETX_CONFIG__) || {}
  const supabaseUrl = String(runtime.supabaseUrl || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '')
  const supabaseAnonKey = String(runtime.supabaseAnonKey || env.VITE_SUPABASE_ANON_KEY || '').trim()
  cached = {
    supabaseUrl,
    supabaseAnonKey,
    configured: /^https?:\/\//i.test(supabaseUrl) && supabaseAnonKey.length >= 20,
  }
  return cached
}

/** For tests only: forget the cached runtime config. */
export function resetConfigCache(): void {
  cached = null
}
