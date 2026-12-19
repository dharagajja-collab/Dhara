// Workspace invitation landing page (`/invite/:token`). Loads invitation info
// through a safe SECURITY DEFINER RPC and accepts it once the user is signed in.

import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CheckCircle2, MailPlus, XCircle } from 'lucide-react'
import { api } from '../lib/api'
import { errorMessage } from '../lib/errors'
import type { InvitationInfo } from '../lib/types'
import { useAuth } from '../contexts/AuthContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useToast } from '../contexts/ToastContext'
import { btnGhost, btnPrimary, FullScreenLoader, Spinner } from '../components/ui'

export default function InvitePage() {
  const { token = '' } = useParams()
  const auth = useAuth()
  const ws = useWorkspace()
  const toast = useToast()
  const nav = useNavigate()
  const [info, setInfo] = useState<InvitationInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await api.rpcGetInvitation(token)
        if (!cancelled) setInfo(res)
      } catch (e) {
        if (!cancelled) setErr(errorMessage(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [token])

  const accept = async () => {
    setBusy(true)
    setErr(null)
    try {
      const workspaceId = await api.rpcAcceptInvitation(token)
      await ws.refresh()
      ws.selectWorkspace(workspaceId)
      toast.success('You joined the workspace')
      nav('/dashboard', { replace: true })
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (auth.initializing || loading) return <FullScreenLoader label="Loading invitation…" />

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-xl sm:p-8">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-accent/10 text-accent">
          {err || !info ? <XCircle className="h-6 w-6" /> : <MailPlus className="h-6 w-6" />}
        </span>
        <h1 className="mt-4 text-xl font-bold text-ink">Workspace invitation</h1>

        {err && <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">{err}</p>}

        {!err && info && (
          <div className="mt-3 space-y-3 text-sm text-muted">
            <p>
              You have been invited to join <span className="font-semibold text-ink">{info.workspace_name}</span> as{' '}
              <span className="font-semibold text-ink">{info.role}</span>.
            </p>
            <p>
              Invitation for <span className="font-medium text-ink">{info.email}</span>
            </p>
            {info.status !== 'pending' && (
              <p className="flex items-center gap-2 rounded-xl bg-surface2 px-3 py-2 text-ink">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" /> This invitation is already {info.status}.
              </p>
            )}
            {info.status === 'pending' && !auth.user && (
              <div className="space-y-2">
                <p>Sign in or create an account with the invited email to accept.</p>
                <Link to={`/auth?next=${encodeURIComponent(`/invite/${token}`)}`} className={`${btnPrimary} w-full`}>
                  Sign in with {info.email}
                </Link>
              </div>
            )}
            {info.status === 'pending' && auth.user && (
              <button type="button" className={`${btnPrimary} w-full`} onClick={accept} disabled={busy}>
                {busy && <Spinner className="h-4 w-4" />}
                Accept invitation
              </button>
            )}
          </div>
        )}

        {!info && !err && <p className="mt-3 text-sm text-muted">This invitation link is not valid.</p>}

        <Link to={auth.user ? '/dashboard' : '/auth'} className={`${btnGhost} mt-5 w-full`}>
          {auth.user ? 'Go to dashboard' : 'Back to sign in'}
        </Link>
      </div>
    </div>
  )
}
