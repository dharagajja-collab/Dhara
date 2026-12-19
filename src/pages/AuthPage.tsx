// Authentication page: email/password sign in & sign up, email OTP verification,
// Google OAuth, optional phone OTP (requires an SMS provider), forgot password
// and password reset. Real Supabase Auth calls only.

import { useEffect, useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, KeyRound, Mail, ShieldCheck, Smartphone } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { authErrorMessage, errorMessage } from '../lib/errors'
import { btnGhost, btnPrimary, inputCls, Spinner } from '../components/ui'

type Mode = 'signin' | 'signup' | 'otp' | 'phone' | 'forgot' | 'reset'

export default function AuthPage() {
  const auth = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const [params] = useSearchParams()
  const toast = useToast()
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [fullName, setFullName] = useState('')
  const [otp, setOtp] = useState('')
  const [phone, setPhone] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [okMsg, setOkMsg] = useState<string | null>(null)

  const from = loc.state && typeof (loc.state as { from?: string }).from === 'string' ? (loc.state as { from: string }).from : '/dashboard'
  const nextParam = params.get('next') || from

  useEffect(() => {
    if (params.get('code') || loc.pathname === '/auth/callback') {
      const t = window.setTimeout(() => {
        if (auth.session && auth.user) nav(nextParam, { replace: true })
      }, 600)
      return () => window.clearTimeout(t)
    }
    return undefined
  }, [params, loc.pathname, auth.session, auth.user, nav, nextParam])

  if (auth.user && !auth.initializing) {
    return <Navigate to={nextParam} replace />
  }

  const switchMode = (m: Mode) => {
    setMode(m)
    setErr(null)
    setOkMsg(null)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    setOkMsg(null)
    setBusy(true)
    try {
      if (mode === 'signin') {
        if (!email.trim() || !password) throw new Error('Enter your email and password.')
        await auth.signIn(email, password)
        toast.success('Signed in')
      } else if (mode === 'signup') {
        if (!fullName.trim()) throw new Error('Enter your full name.')
        if (password.length < 8) throw new Error('Password must be at least 8 characters.')
        const res = await auth.signUp(email, password, fullName)
        if (res.needsVerification) {
          setMode('otp')
          setOkMsg('Account created. Enter the verification code sent to your email.')
          toast.info('Verification code sent')
        } else {
          toast.success('Account created')
        }
      } else if (mode === 'otp') {
        if (!email.trim() || !otp.trim()) throw new Error('Enter your email and the 6-digit code.')
        await auth.verifyEmailOtp(email, otp)
        toast.success('Email verified')
      } else if (mode === 'phone') {
        if (!phone.trim() || !otp.trim()) throw new Error('Enter your phone number and the SMS code.')
        await auth.verifyPhoneOtp(phone, otp)
        toast.success('Phone verified')
      } else if (mode === 'forgot') {
        if (!email.trim()) throw new Error('Enter your email address.')
        await auth.sendResetEmail(email)
        setMode('reset')
        setOkMsg('Recovery email sent. Open the link in it, or enter the recovery code below.')
        toast.success('Recovery email sent')
      } else if (mode === 'reset') {
        if (newPassword.length < 8) throw new Error('New password must be at least 8 characters.')
        await auth.updatePassword(newPassword)
        setOkMsg('Password updated. You can sign in with it now.')
        toast.success('Password updated')
        setPassword('')
        setNewPassword('')
        setMode('signin')
      }
    } catch (e2) {
      setErr(mode === 'signin' || mode === 'signup' ? authErrorMessage(e2) : errorMessage(e2))
    } finally {
      setBusy(false)
    }
  }

  const sendPhoneOtp = async () => {
    setErr(null)
    setOkMsg(null)
    setBusy(true)
    try {
      if (!phone.trim()) throw new Error('Enter your phone number in international format, e.g. +14155550123.')
      await auth.signInWithPhone(phone)
      setOkMsg('SMS code sent.')
      toast.info('SMS code sent')
    } catch (e2) {
      setErr(errorMessage(e2))
    } finally {
      setBusy(false)
    }
  }

  const verifyRecoveryCode = async () => {
    setErr(null)
    setOkMsg(null)
    setBusy(true)
    try {
      if (!email.trim() || !otp.trim()) throw new Error('Enter your email and the recovery code.')
      await auth.verifyRecoveryOtp(email, otp)
      setOkMsg('Recovery code accepted. Choose a new password below.')
    } catch (e2) {
      setErr(errorMessage(e2))
    } finally {
      setBusy(false)
    }
  }

  const resend = async () => {
    try {
      if (!email.trim()) throw new Error('Enter your email address first.')
      await auth.resendOtp(email)
      toast.info('Verification code sent')
    } catch (e2) {
      setErr(errorMessage(e2))
    }
  }

  const google = async () => {
    setErr(null)
    setBusy(true)
    try {
      await auth.signInWithGoogle(nextParam)
    } catch (e2) {
      setErr(errorMessage(e2))
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-line bg-surface shadow-xl md:grid-cols-2">
        <div className="relative hidden flex-col justify-between bg-gradient-to-br from-brand-600 via-brand-700 to-slate-900 p-8 text-white md:flex">
          <div>
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15 text-base font-black tracking-wider">FX</span>
            <h1 className="mt-6 text-3xl font-black tracking-[0.16em]">FLEETX</h1>
            <p className="mt-2 max-w-xs text-sm text-blue-100">Real-time team task management with shared boards, live comments and a synchronized dashboard.</p>
          </div>
          <ul className="space-y-3 text-sm text-blue-50">
            <li className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> Row Level Security on every workspace</li>
            <li className="flex items-center gap-2"><Mail className="h-4 w-4" /> Email OTP verification and password recovery</li>
            <li className="flex items-center gap-2"><KeyRound className="h-4 w-4" /> Realtime Kanban, comments and notifications</li>
          </ul>
        </div>

        <div className="p-6 sm:p-8">
          <div className="mb-5 md:hidden">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-sm font-black text-white">FX</span>
            <p className="mt-2 text-lg font-black tracking-[0.16em] text-ink">FLEETX</p>
          </div>

          <h2 className="text-xl font-bold text-ink">
            {mode === 'signin' && 'Sign in to your workspace'}
            {mode === 'signup' && 'Create your account'}
            {mode === 'otp' && 'Verify your email'}
            {mode === 'phone' && 'Phone sign-in'}
            {mode === 'forgot' && 'Forgot password'}
            {mode === 'reset' && 'Set a new password'}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {mode === 'signin' && 'Use your email and password or continue with Google.'}
            {mode === 'signup' && 'Sign up with email and we will send a verification code.'}
            {mode === 'otp' && 'Enter the 6-digit code from your verification email.'}
            {mode === 'phone' && 'Requires an SMS provider configured in Supabase Auth.'}
            {mode === 'forgot' && 'We will email you a secure recovery link.'}
            {mode === 'reset' && 'Enter the new password you want to use.'}
          </p>

          {!auth.configured && (
            <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              Supabase is not connected yet. Add SUPABASE_URL and SUPABASE_ANON_KEY in Settings, then reload this page.
            </div>
          )}

          {err && (
            <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200" role="alert">
              {err}
            </div>
          )}
          {okMsg && (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200">
              {okMsg}
            </div>
          )}

          <form onSubmit={submit} className="mt-5 space-y-3">
            {mode === 'signup' && (
              <label className="block text-sm font-medium text-ink">
                Full name
                <input className={`${inputCls} mt-1`} value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" placeholder="Ada Lovelace" />
              </label>
            )}

            {(mode === 'signin' || mode === 'signup' || mode === 'otp' || mode === 'forgot' || mode === 'reset') && (
              <label className="block text-sm font-medium text-ink">
                Email
                <input type="email" className={`${inputCls} mt-1`} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@company.com" />
              </label>
            )}

            {(mode === 'signin' || mode === 'signup') && (
              <label className="block text-sm font-medium text-ink">
                Password
                <input type="password" className={`${inputCls} mt-1`} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} placeholder="At least 8 characters" />
              </label>
            )}

            {mode === 'otp' && (
              <label className="block text-sm font-medium text-ink">
                Verification code
                <input inputMode="numeric" className={`${inputCls} mt-1 tracking-[0.3em]`} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\s/g, ''))} placeholder="123456" />
              </label>
            )}

            {mode === 'phone' && (
              <>
                <label className="block text-sm font-medium text-ink">
                  Phone number
                  <input className={`${inputCls} mt-1`} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+14155550123" />
                </label>
                <label className="block text-sm font-medium text-ink">
                  SMS code
                  <input inputMode="numeric" className={`${inputCls} mt-1 tracking-[0.3em]`} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\s/g, ''))} placeholder="123456" />
                </label>
              </>
            )}

            {mode === 'reset' && (
              <>
                <label className="block text-sm font-medium text-ink">
                  Recovery code (if you opened the email link, leave the code empty)
                  <input inputMode="numeric" className={`${inputCls} mt-1 tracking-[0.3em]`} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\s/g, ''))} placeholder="123456" />
                </label>
                <label className="block text-sm font-medium text-ink">
                  New password
                  <input type="password" className={`${inputCls} mt-1`} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" placeholder="At least 8 characters" />
                </label>
                {!confirm && (
                  <p className="text-xs text-muted">Confirm the new password below.</p>
                )}
                <label className="block text-sm font-medium text-ink">
                  Confirm new password
                  <input
                    type="password"
                    className={`${inputCls} mt-1`}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    autoComplete="new-password"
                  />
                </label>
              </>
            )}

            {mode !== 'reset' && (
              <button type="submit" className={`${btnPrimary} w-full`} disabled={busy || !auth.configured}>
                {busy && <Spinner className="h-4 w-4" />}
                {mode === 'signin' && 'Sign in'}
                {mode === 'signup' && 'Create account'}
                {mode === 'otp' && 'Verify email'}
                {mode === 'phone' && 'Verify SMS code'}
                {mode === 'forgot' && 'Send recovery email'}
              </button>
            )}

            {mode === 'reset' && (
              <div className="space-y-2">
                {otp.trim() && (
                  <button type="button" className={`${btnGhost} w-full`} onClick={verifyRecoveryCode} disabled={busy}>
                    Verify recovery code
                  </button>
                )}
                <button
                  type="submit"
                  className={`${btnPrimary} w-full`}
                  disabled={busy || !auth.configured || newPassword.length < 8 || newPassword !== confirm}
                >
                  {busy && <Spinner className="h-4 w-4" />}
                  Update password
                </button>
              </div>
            )}
          </form>

          {mode === 'phone' && (
            <button type="button" className={`${btnGhost} mt-3 w-full`} onClick={sendPhoneOtp} disabled={busy || !auth.configured}>
              <Smartphone className="h-4 w-4" /> Send SMS code
            </button>
          )}

          {mode === 'otp' && (
            <button type="button" className="mt-3 w-full text-center text-xs font-semibold text-accent hover:underline" onClick={resend}>
              Resend verification code
            </button>
          )}

          {mode === 'forgot' && (
            <button type="button" className={`${btnGhost} mt-3 w-full`} onClick={() => { setMode('reset'); setOtp('') }}>
              I already have a recovery code
            </button>
          )}

          {(mode === 'signin' || mode === 'signup') && (
            <>
              <div className="my-4 flex items-center gap-3 text-xs text-muted">
                <span className="h-px flex-1 bg-line" /> OR <span className="h-px flex-1 bg-line" />
              </div>
              <button type="button" className={`${btnGhost} w-full`} onClick={google} disabled={busy || !auth.configured}>
                <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
                  <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.7-.2-2.5H12v4.7h6.5c-.3 1.5-1.1 2.7-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
                  <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.2 0-5.9-2.1-6.8-5H1.2v3.1C3.2 21.3 7.3 24 12 24z" />
                  <path fill="#FBBC05" d="M5.2 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3V6.6H1.2C.4 8.3 0 10.1 0 12s.4 3.7 1.2 5.4l4-3.1z" />
                  <path fill="#EA4335" d="M12 4.7c1.8 0 3.4.6 4.6 1.8l3.5-3.5C18 1.1 15.2 0 12 0 7.3 0 3.2 2.7 1.2 6.6l4 3.1c.9-2.9 3.6-5 6.8-5z" />
                </svg>
                Continue with Google
              </button>
            </>
          )}

          <div className="mt-6 space-y-2 text-center text-sm text-muted">
            {mode === 'signin' && (
              <>
                <p>
                  New to FLEETX?{' '}
                  <button type="button" className="font-semibold text-accent hover:underline" onClick={() => switchMode('signup')}>
                    Create an account
                  </button>
                </p>
                <p className="flex justify-center gap-3 text-xs">
                  <button type="button" className="font-semibold text-accent hover:underline" onClick={() => switchMode('forgot')}>
                    Forgot password?
                  </button>
                  <span>·</span>
                  <button type="button" className="font-semibold text-accent hover:underline" onClick={() => switchMode('phone')}>
                    Sign in with phone
                  </button>
                </p>
              </>
            )}
            {mode !== 'signin' && (
              <button type="button" className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline" onClick={() => switchMode('signin')}>
                <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
