// Route configuration and auth / workspace guards for FLEETX.

import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Building2, Plus } from 'lucide-react'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { ToastProvider, useToast } from './contexts/ToastContext'
import { WorkspaceProvider, useWorkspace } from './contexts/WorkspaceContext'
import { DataProvider } from './contexts/DataContext'
import { api } from './lib/api'
import { errorMessage } from './lib/errors'
import { btnPrimary, ErrorBanner, FullScreenLoader, inputCls, Spinner } from './components/ui'
import Layout from './components/Layout'
import AuthPage from './pages/AuthPage'
import InvitePage from './pages/InvitePage'
import DashboardPage from './pages/DashboardPage'
import BoardPage from './pages/BoardPage'
import TasksPage from './pages/TasksPage'
import ProjectsPage from './pages/ProjectsPage'
import CalendarPage from './pages/CalendarPage'
import WorkloadPage from './pages/WorkloadPage'
import MembersPage from './pages/MembersPage'
import NotificationsPage from './pages/NotificationsPage'
import SettingsPage from './pages/SettingsPage'
import SearchPage from './pages/SearchPage'

function ProtectedRoute({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const loc = useLocation()
  if (auth.initializing) return <FullScreenLoader />
  if (!auth.user) return <Navigate to="/auth" state={{ from: loc.pathname + loc.search }} replace />
  return <>{children}</>
}

/** A signed-in user with no workspace yet creates their first workspace here. */
function WorkspaceGate() {
  const ws = useWorkspace()
  const toast = useToast()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  if (ws.loading && ws.workspaces.length === 0) return <FullScreenLoader label="Loading workspaces…" />

  if (!ws.currentWorkspaceId) {
    const create = async (e: FormEvent) => {
      e.preventDefault()
      setErr(null)
      setBusy(true)
      try {
        if (!name.trim()) throw new Error('Enter a workspace name.')
        const created = await api.rpcCreateWorkspace(name.trim(), null)
        await ws.refresh()
        ws.selectWorkspace(created.id)
        toast.success('Workspace created')
      } catch (e2) {
        setErr(errorMessage(e2))
      } finally {
        setBusy(false)
      }
    }
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
        <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-xl sm:p-8">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-accent/10 text-accent">
            <Building2 className="h-6 w-6" />
          </span>
          <h1 className="mt-4 text-xl font-bold text-ink">Create your workspace</h1>
          <p className="mt-1 text-sm text-muted">
            Workspaces keep your team's projects, tasks and comments isolated. You will be the owner and can invite teammates next.
          </p>
          <ErrorBanner message={err} />
          <form onSubmit={create} className="mt-5 space-y-3">
            <label className="block text-sm font-medium text-ink">
              Workspace name
              <input className={`${inputCls} mt-1`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Operations" />
            </label>
            <button type="submit" className={`${btnPrimary} w-full`} disabled={busy}>
              {busy ? <Spinner className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              Create workspace
            </button>
          </form>
          <p className="mt-4 text-center text-xs text-muted">
            Have an invitation? Open the invitation link from your email to join an existing workspace.
          </p>
        </div>
      </div>
    )
  }

  return <Outlet />
}

/** Pushes the shared workspace data down to every signed-in page. */
function WorkspaceDataLayout() {
  const ws = useWorkspace()
  const auth = useAuth()
  useEffect(() => {
    if (!auth.user) return
    const ping = () => {
      api.rpcNotifyUpcomingDeadlines().catch(() => {})
    }
    const t = window.setTimeout(ping, 2500)
    return () => window.clearTimeout(t)
  }, [auth.user, ws.currentWorkspaceId])
  return (
    <DataProvider>
      <Outlet />
    </DataProvider>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <WorkspaceProvider>
              <Routes>
                <Route path="/auth" element={<AuthPage />} />
                <Route path="/auth/callback" element={<AuthPage />} />
                <Route path="/invite/:token" element={<InvitePage />} />
                <Route
                  element={
                    <ProtectedRoute>
                      <WorkspaceGate />
                    </ProtectedRoute>
                  }
                >
                  <Route element={<WorkspaceDataLayout />}>
                    <Route element={<Layout />}>
                      <Route path="/dashboard" element={<DashboardPage />} />
                      <Route path="/board" element={<BoardPage />} />
                      <Route path="/tasks" element={<TasksPage />} />
                      <Route path="/projects" element={<ProjectsPage />} />
                      <Route path="/calendar" element={<CalendarPage />} />
                      <Route path="/workload" element={<WorkloadPage />} />
                      <Route path="/members" element={<MembersPage />} />
                      <Route path="/notifications" element={<NotificationsPage />} />
                      <Route path="/settings" element={<SettingsPage />} />
                      <Route path="/search" element={<SearchPage />} />
                      <Route path="/app" element={<Navigate to="/dashboard" replace />} />
                    </Route>
                  </Route>
                </Route>
                <Route path="/" element={<Navigate to="/dashboard" replace />} />
                <Route path="*" element={<Navigate to="/dashboard" replace />} />
              </Routes>
            </WorkspaceProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  )
}
