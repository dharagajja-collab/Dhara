// Central error normalization: Postgres / PostgREST / Supabase Auth errors →
// short, user-friendly messages. Keeps raw codes available for logic
// (e.g. optimistic-concurrency conflicts).

interface ErrLike {
  code?: string
  message?: string
  status?: number
  name?: string
  error_description?: string
  details?: string
  hint?: string
}

function asErr(err: unknown): ErrLike {
  if (!err) return {}
  if (typeof err === 'string') return { message: err }
  if (typeof err === 'object') return err as ErrLike
  return { message: String(err) }
}

const NETWORK_RE =
  /failed to fetch|networkerror|fetch failed|load failed|network request failed|network error|econnrefused|enotfound|timed? ?out|aborted|err_network|jwt expired/i

export function errorCode(err: unknown): string {
  const e = asErr(err)
  if (e.code) return String(e.code)
  if (e.name) return String(e.name)
  return ''
}

export function isNetworkError(err: unknown): boolean {
  const e = asErr(err)
  const msg = `${e.message ?? ''} ${e.details ?? ''} ${e.error_description ?? ''}`
  if (e.code === 'NETWORK') return true
  if (NETWORK_RE.test(msg)) return true
  if (typeof navigator !== 'undefined' && navigator.onLine === false && !e.code) return true
  return false
}

export const isOnlineError = isNetworkError

export class VersionConflictError extends Error {
  code = '40001'
  constructor(message = 'This task was changed by someone else while you were editing.') {
    super(message)
    this.name = 'VersionConflictError'
  }
}

export function isVersionConflict(err: unknown): boolean {
  if (err instanceof VersionConflictError) return true
  const e = asErr(err)
  return e.code === '40001' || /VERSION_CONFLICT/i.test(e.message ?? '')
}

const SETUP_HINT =
  'The FLEETX database is not set up yet. Apply supabase/migrations/20261219000001_fleetx.sql in your Supabase project, then reload.'

export function errorMessage(err: unknown): string {
  if (err instanceof VersionConflictError) return err.message
  const e = asErr(err)
  const raw = (e.message || e.error_description || '').trim()
  const code = e.code ?? ''

  if (isVersionConflict(e)) return 'This task was updated by someone else. Reload it to see the latest version.'
  if (isNetworkError(e)) return 'You appear to be offline. The change was kept locally where supported, otherwise try again when you are back online.'

  if (code === '42501' || /row-level security|permission denied|not authorized|does not have access|Only workspace|Only the workspace/i.test(raw)) {
    return /^Only |^You do not|^This /.test(raw) ? raw : "You don't have permission to do that in this workspace."
  }
  if (code === '28000' || /must be signed in|jwt|not authenticated/i.test(raw)) {
    return 'Your session has expired. Please sign in again.'
  }
  if (/Could not find the function|function .* does not exist|schema cache/i.test(raw)) return SETUP_HINT
  if (code === '42P01' || code === '42703' || code === '42883' || code === 'PGRST205' || /relation .* does not exist/i.test(raw)) return SETUP_HINT
  if (/invalid api key|no api key|supabaseUrl is required|not-configured/i.test(raw)) {
    return 'Supabase is not connected yet. Add SUPABASE_URL and SUPABASE_ANON_KEY in Settings → Environment variables, then redeploy.'
  }
  if (code === '23505') return raw || 'That record already exists.'
  if (code === '23503') return 'That related record no longer exists. Refresh and try again.'
  if (['22023', '23502', '23514', 'P0001', 'P0002', 'check_violation'].includes(code)) return raw || 'The input is not valid.'
  if (/Failed to upload|exceeded the maximum|Bucket not found|The resource already exists/i.test(raw)) return raw
  if (raw) return raw
  return 'Something went wrong. Please try again.'
}

export function authErrorMessage(err: unknown): string {
  const e = asErr(err)
  const raw = (e.message || e.error_description || '').trim()
  const low = raw.toLowerCase()
  const code = (e.code ?? '').toLowerCase()

  if (isNetworkError(e)) return 'Cannot reach the authentication server. Check your internet connection and try again.'
  if (/invalid login credentials|invalid credentials/.test(low)) return 'Incorrect email or password.'
  if (/email not confirmed/.test(low)) return 'Your email is not verified yet. Enter the 6-digit verification code we emailed you, or resend it.'
  if (/user already registered|already been registered|already exists/.test(low)) return 'An account with this email already exists. Try signing in instead.'
  if (/password should be at least|password.*characters/.test(low)) return 'Password must be at least 6 characters.'
  if (/unable to validate email|invalid email|email address.*invalid/.test(low)) return 'Enter a valid email address.'
  if (/rate limit|too many|over_email|over_sms|429/.test(low) || e.status === 429) return 'Too many attempts. Please wait a short while and try again.'
  if (/signups? (are )?not allowed|signup is disabled/.test(low)) return 'New sign-ups are currently disabled in the Supabase project.'
  if (/provider is not enabled|unsupported provider|provider is not supported/.test(low)) {
    return 'This sign-in method is not enabled yet. Enable it in Supabase → Authentication → Providers, then try again.'
  }
  if (/phone.*not enabled|sms.*not enabled|twilio/.test(low)) return 'SMS sign-in is not configured for this project yet.'
  if (/token has expired|invalid (otp|token)|otp_expired|invalid verification/.test(low) || code === 'otp_expired') {
    return 'That code is invalid or has expired. Request a new one.'
  }
  if (/same password|should be different/.test(low)) return 'Choose a new password that is different from your current one.'
  if (/auth session missing|session not found/.test(low)) return 'Your reset link has expired. Request a new password reset email.'
  if (/auth session missing|session|jwt/.test(low) && code === 'refresh_token_not_found') return 'Your session expired. Please sign in again.'
  if (raw) return raw
  return 'Authentication failed. Please try again.'
}
