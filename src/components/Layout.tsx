// Application shell: sidebar, responsive header, mobile navigation, offline
// status banner and the global task detail drawer host.

import { useEffect, useState, type FormEvent } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell,
  CalendarDays,
  CheckSquare,
  FolderKanban,
  Gauge,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings,
  Sun,
  Users,
  WifiOff,
  X,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useData } from '../contexts/DataContext'
import { useToast } from '../contexts/ToastContext'
import { useTheme } from '../contexts/ThemeContext'
import { Avatar, Spinner } from './ui'
import { TaskDrawerHost } from './TaskDrawer'

const NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/board', label: 'Board', icon: Gauge },
  { to: '/tasks', label: 'Tasks', icon: CheckSquare },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/workload', label: 'Workload', icon: Users },
  { to: '/members', label: 'Members', icon: Users },
  { to: '/notifications', label: 'Notifications', icon: Bell },
  { to: '/settings', label: 'Settings', icon: Settings },
]

function BrandMark() {
  return (
    <div className="flex items-center gap-2.5">
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-sm font-black text-white shadow-md">
        FX
      </span>
      <div className="leading-tight">
        <p className="text-sm font-black tracking-[0.18em] text-ink">FLEETX</p>
        <p className="text-[10px] font-medium uppercase tracking-wider text-muted">Team task management</p>
      </div>
    </div>
  )
}

export function Layout() {
  const { profile, signOut } = useAuth()
  const { workspaces, workspace, currentWorkspaceId, selectWorkspace, role } = useWorkspace()
  const { online, queue, syncing, socket, notifications } = useData()
  const { theme, resolved, setTheme } = useTheme()
  const toast = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [signingOut, setSigningOut] = useState(false)

  useEffect(() => {
    setSidebarOpen(false)
  }, [location.pathname])

  const unread = notifications.filter((n) => !n.read_at).length

  const submitSearch = (e: FormEvent) => {
    e.preventDefault()
    const q = query.trim()
    if (q) navigate(`/search?q=${encodeURIComponent(q)}`)
  }

  const doSignOut = async () => {
    setSigningOut(true)
    try {
      await signOut()
      navigate('/auth', { replace: true })
    } catch {
      toast.error('Could not sign out. Please try again.')
    } finally {
      setSigningOut(false)
    }
  }

  const toggleTheme = () => setTheme(resolved === 'dark' ? 'light' : 'dark')

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Sidebar */}
      {sidebarOpen ? (
        <div className="fixed inset-0 z-30 bg-slate-950/50 backdrop-blur-sm lg:hidden" onClick={() => setSidebarOpen(false)} />
      ) : null}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-surface transition-transform duration-200 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-4 pb-2 pt-4">
          <BrandMark />
          <button
            type="button"
            className="rounded-lg p-1.5 text-muted hover:bg-surface2 lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-4 py-3">
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-muted" htmlFor="ws-switcher">
            Workspace
          </label>
          <select
            id="ws-switcher"
            className="w-full rounded-lg border border-line bg-surface2 px-2.5 py-2 text-sm font-medium text-ink outline-none focus:border-accent"
            value={currentWorkspaceId ?? ''}
            onChange={(e) => selectWorkspace(e.target.value)}
          >
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          {workspace && role ? (
            <p className="mt-1.5 truncate text-[11px] text-muted">
              Signed in as <span className="font-semibold capitalize text-ink">{role}</span>
            </p>
          ) : null}
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-2">
          {NAV.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    isActive ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-surface2 hover:text-ink'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                <span className="flex-1">{item.label}</span>
                {item.to === '/notifications' && unread > 0 ? (
                  <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">
                    {unread > 99 ? '99+' : unread}
                  </span>
                ) : null}
              </NavLink>
            )
          })}
        </nav>

        <div className="border-t border-line p-3">
          <div className="flex items-center gap-2.5 rounded-lg px-1 py-1.5">
            <Avatar name={profile?.full_name} email={profile?.email} url={profile?.avatar_url} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink">{profile?.full_name || 'Account'}</p>
              <p className="truncate text-[11px] text-muted">{profile?.email}</p>
            </div>
            <button
              type="button"
              onClick={doSignOut}
              disabled={signingOut}
              className="rounded-lg p-1.5 text-muted transition hover:bg-surface2 hover:text-ink disabled:opacity-50"
              title="Sign out"
              aria-label="Sign out"
            >
              {signingOut ? <Spinner className="h-4 w-4" /> : <LogOut className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-20 border-b border-line bg-surface/85 backdrop-blur">
          <div className="flex h-14 items-center gap-2 px-3 sm:gap-3 sm:px-5">
            <button
              type="button"
              className="rounded-lg p-2 text-muted hover:bg-surface2 hover:text-ink lg:hidden"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>

            <form onSubmit={submitSearch} className="relative min-w-0 flex-1 sm:max-w-md">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search tasks, projects, members…"
                aria-label="Global search"
                className="w-full rounded-lg border border-line bg-surface2 py-1.5 pl-8 pr-3 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/25 placeholder:text-muted"
              />
            </form>

            <div className="ml-auto flex items-center gap-1.5">
              <span
                title={
                  !online
                    ? 'Offline — changes are queued'
                    : socket === 'connected'
                      ? 'Live sync connected'
                      : 'Connecting to live sync…'
                }
                className={`hidden h-2 w-2 rounded-full sm:inline-block ${
                  !online ? 'bg-slate-400' : socket === 'connected' ? 'bg-emerald-500' : 'animate-pulse bg-amber-400'
                }`}
              />
              <button
                type="button"
                onClick={toggleTheme}
                className="rounded-lg p-2 text-muted transition hover:bg-surface2 hover:text-ink"
                aria-label="Toggle theme"
                title={`Theme: ${theme}`}
              >
                {resolved === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => navigate('/notifications')}
                className="relative rounded-lg p-2 text-muted transition hover:bg-surface2 hover:text-ink"
                aria-label={`Notifications${unread ? ` (${unread} unread)` : ''}`}
              >
                <Bell className="h-4 w-4" />
                {unread > 0 ? (
                  <span className="absolute right-1 top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
                    {unread > 9 ? '9+' : unread}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => navigate('/settings')}
                className="ml-1 rounded-full ring-offset-2 transition hover:ring-2 hover:ring-accent/40"
                aria-label="Account settings"
              >
                <Avatar name={profile?.full_name} email={profile?.email} url={profile?.avatar_url} size="sm" />
              </button>
            </div>
          </div>

          {!online || queue.length > 0 || syncing ? (
            <div
              className={`flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-medium ${
                !online
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200'
                  : 'bg-accent/10 text-accent'
              }`}
              role="status"
            >
              {!online ? <WifiOff className="h-3.5 w-3.5" /> : <Spinner className="h-3.5 w-3.5" />}
              {!online
                ? `You're offline${queue.length ? ` — ${queue.length} change${queue.length === 1 ? '' : 's'} queued and will sync when the connection returns.` : ' — showing cached data.'}`
                : syncing || queue.length > 0
                  ? `Syncing ${queue.length} queued offline change${queue.length === 1 ? '' : 's'}…`
                  : 'Reconnecting…'}
            </div>
          ) : null}
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-3 py-5 sm:px-5 lg:px-8 lg:py-7">
          <Outlet />
        </main>
      </div>

      <TaskDrawerHost />
    </div>
  )
}
