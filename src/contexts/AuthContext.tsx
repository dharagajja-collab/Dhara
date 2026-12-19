import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { ensureProfile, updateProfile, fetchProfile } from '../lib/api'
import { errorMessage } from '../lib/errors'
import type { Profile } from '../lib/types'

export interface SignUpResult {
  needsVerification: boolean
}

interface AuthApi {
  configured: boolean
  user: User | null
  session: Session | null
  profile: Profile | null
  initializing: boolean
  profileLoading: boolean
  profileError: string | null
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string, fullName: string) => Promise<SignUpResult>
  verifyEmailOtp: (email: string, token: string) => Promise<void>
  resendOtp: (email: string) => Promise<void>
  signInWithGoogle: (nextPath?: string) => Promise<void>
  signInWithPhone: (phone: string) => Promise<void>
  verifyPhoneOtp: (phone: string, token: string) => Promise<void>
  sendResetEmail: (email: string) => Promise<void>
  verifyRecoveryOtp: (email: string, token: string) => Promise<void>
  updatePassword: (password: string) => Promise<void>
  updateProfileLocal: (patch: Partial<Profile>) => void
  refreshProfile: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthCtx = createContext<AuthApi | null>(null)

export function useAuth(): AuthApi {
  const ctx = useContext(AuthCtx)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}

function callbackUrl(nextPath?: string): string {
  const base = `${window.location.origin}/auth/callback`
  return nextPath ? `${base}?next=${encodeURIComponent(nextPath)}` : base
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [initializing, setInitializing] = useState<boolean>(configured)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)

  const loadProfile = useCallback(async (user: User) => {
    if (!configured) return
    setProfileLoading(true)
    try {
      const p = await ensureProfile(user.id, user.email ?? '')
      let next = p
      // Adopt the name given at sign-up / Google profile once, if the profile still has the generated default.
      const metaName =
        (typeof user.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()) ||
        (typeof user.user_metadata?.name === 'string' && user.user_metadata.name.trim()) ||
        ''
      const defaultName = (user.email ?? '').split('@')[0].toLowerCase()
      if (metaName && (!p.full_name || p.full_name.toLowerCase() === defaultName)) {
        try {
          next = await updateProfile(user.id, { full_name: metaName.trim().slice(0, 80) })
        } catch {
          next = p
        }
      }
      setProfile(next)
      setProfileError(null)
    } catch (err) {
      setProfileError(errorMessage(err))
    } finally {
      setProfileLoading(false)
    }
  }, [configured])

  useEffect(() => {
    if (!configured) {
      setInitializing(false)
      return
    }
    let active = true
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return
        setSession(data.session)
        setInitializing(false)
        if (data.session?.user) void loadProfile(data.session.user)
      })
      .catch(() => {
        if (active) setInitializing(false)
      })

    const { data: sub } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession)
      if (!nextSession) {
        setProfile(null)
        setProfileError(null)
        return
      }
      if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'USER_UPDATED') {
        // Defer Supabase calls out of the auth callback to avoid client lock issues.
        window.setTimeout(() => {
          if (active) void loadProfile(nextSession.user)
        }, 0)
      }
    })

    return () => {
      active = false
      sub.subscription.unsubscribe()
    }
  }, [configured, loadProfile])

  const requireConfigured = useCallback(() => {
    if (!configured) throw new Error('Supabase is not connected yet. Add SUPABASE_URL and SUPABASE_ANON_KEY, then reload.')
  }, [configured])

  const signIn = useCallback(
    async (email: string, password: string) => {
      requireConfigured()
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
      if (error) throw error
    },
    [requireConfigured],
  )

  const signUp = useCallback(
    async (email: string, password: string, fullName: string): Promise<SignUpResult> => {
      requireConfigured()
      const { data, error } = await supabase.auth.signUp({
        email: email.trim().toLowerCase(),
        password,
        options: {
          data: { full_name: fullName.trim() },
          emailRedirectTo: callbackUrl('/app'),
        },
      })
      if (error) throw error
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw new Error('An account with this email already exists. Try signing in instead.')
      }
      return { needsVerification: !data.session }
    },
    [requireConfigured],
  )

  const verifyEmailOtp = useCallback(
    async (email: string, token: string) => {
      requireConfigured()
      const clean = { email: email.trim().toLowerCase(), token: token.replace(/\s+/g, '') }
      let res = await supabase.auth.verifyOtp({ ...clean, type: 'signup' })
      if (res.error && /type|invalid|expired/i.test(res.error.message ?? '')) {
        const alt = await supabase.auth.verifyOtp({ ...clean, type: 'email' })
        if (!alt.error) res = alt
      }
      if (res.error) throw res.error
      if (res.data.session?.user) void loadProfile(res.data.session.user)
    },
    [requireConfigured, loadProfile],
  )

  const resendOtp = useCallback(
    async (email: string) => {
      requireConfigured()
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim().toLowerCase(),
        options: { emailRedirectTo: callbackUrl('/app') },
      })
      if (error) throw error
    },
    [requireConfigured],
  )

  const signInWithGoogle = useCallback(
    async (nextPath?: string) => {
      requireConfigured()
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: callbackUrl(nextPath ?? '/app'), queryParams: { prompt: 'select_account' } },
      })
      if (error) throw error
    },
    [requireConfigured],
  )

  const signInWithPhone = useCallback(
    async (phone: string) => {
      requireConfigured()
      const { error } = await supabase.auth.signInWithOtp({ phone: phone.trim() })
      if (error) throw error
    },
    [requireConfigured],
  )

  const verifyPhoneOtp = useCallback(
    async (phone: string, token: string) => {
      requireConfigured()
      const { data, error } = await supabase.auth.verifyOtp({
        phone: phone.trim(),
        token: token.replace(/\s+/g, ''),
        type: 'sms',
      })
      if (error) throw error
      if (data.session?.user) void loadProfile(data.session.user)
    },
    [requireConfigured, loadProfile],
  )

  const sendResetEmail = useCallback(
    async (email: string) => {
      requireConfigured()
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
        redirectTo: callbackUrl('/reset-password'),
      })
      if (error) throw error
    },
    [requireConfigured],
  )

  const verifyRecoveryOtp = useCallback(
    async (email: string, token: string) => {
      requireConfigured()
      const { data, error } = await supabase.auth.verifyOtp({
        email: email.trim().toLowerCase(),
        token: token.replace(/\s+/g, ''),
        type: 'recovery',
      })
      if (error) throw error
      if (data.session?.user) void loadProfile(data.session.user)
    },
    [requireConfigured, loadProfile],
  )

  const updatePassword = useCallback(
    async (password: string) => {
      requireConfigured()
      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw error
    },
    [requireConfigured],
  )

  const updateProfileLocal = useCallback((patch: Partial<Profile>) => {
    setProfile((prev) => (prev ? { ...prev, ...patch } : prev))
  }, [])

  const refreshProfile = useCallback(async () => {
    const { data } = await supabase.auth.getUser()
    const user = data.user ?? session?.user ?? null
    if (user) await loadProfile(user)
    else if (configured) {
      // Session may have expired; try a direct profile read if we still know the id.
      const id = profile?.id
      if (id) {
        try {
          const p = await fetchProfile(id)
          if (p) setProfile(p)
        } catch {
          /* ignore */
        }
      }
    }
  }, [configured, loadProfile, profile?.id, session?.user])

  const signOut = useCallback(async () => {
    if (!configured) return
    const { error } = await supabase.auth.signOut()
    if (error) throw error
  }, [configured])

  const value = useMemo<AuthApi>(
    () => ({
      configured,
      user: session?.user ?? null,
      session,
      profile,
      initializing,
      profileLoading,
      profileError,
      signIn,
      signUp,
      verifyEmailOtp,
      resendOtp,
      signInWithGoogle,
      signInWithPhone,
      verifyPhoneOtp,
      sendResetEmail,
      verifyRecoveryOtp,
      updatePassword,
      updateProfileLocal,
      refreshProfile,
      signOut,
    }),
    [
      configured,
      session,
      profile,
      initializing,
      profileLoading,
      profileError,
      signIn,
      signUp,
      verifyEmailOtp,
      resendOtp,
      signInWithGoogle,
      signInWithPhone,
      verifyPhoneOtp,
      sendResetEmail,
      verifyRecoveryOtp,
      updatePassword,
      updateProfileLocal,
      refreshProfile,
      signOut,
    ],
  )

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}
