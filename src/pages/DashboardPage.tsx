// Dashboard: every number comes from real workspace rows and updates live
// because DataContext applies Supabase Realtime events to shared state.

import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  CircleDot,
  Clock3,
  FolderKanban,
  ListChecks,
  TrendingUp,
  Users,
} from 'lucide-react'
import { useData } from '../contexts/DataContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useAuth } from '../contexts/AuthContext'
import {
  computeDashboard,
  computeWorkload,
  countCompletedByDay,
  describeActivity,
  dueLabel,
  formatDate,
  formatRelative,
  isOverdue,
  projectStats,
  recentActivity,
  upcomingDeadlines,
} from '../lib/logic'
import { PRIORITY_META, STATUS_META, TASK_PRIORITIES, TASK_STATUSES } from '../lib/types'
import { Avatar, Card, EmptyState, PageHeader, PriorityPill, ProgressBar, Spinner, StatusPill } from '../components/ui'
import { btnPrimary } from '../components/ui'

function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'text-accent',
}: {
  label: string
  value: number | string
  hint?: string
  icon: React.ReactNode
  tone?: string
}) {
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
          <p className="mt-1 text-2xl font-bold text-ink">{value}</p>
          {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
        </div>
        <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface2 ${tone}`}>{icon}</span>
      </div>
    </Card>
  )
}

export default function DashboardPage() {
  const data = useData()
  const ws = useWorkspace()
  const auth = useAuth()
  const nav = useNavigate()

  const stats = useMemo(() => computeDashboard(data.tasks), [data.tasks])
  const myTasks = useMemo(() => {
    const mine = new Set(data.assignees.filter((a) => a.user_id === auth.user?.id).map((a) => a.task_id))
    return data.tasks.filter((t) => mine.has(t.id))
  }, [data.tasks, data.assignees, auth.user?.id])
  const upcoming = useMemo(() => upcomingDeadlines(data.tasks).slice(0, 6), [data.tasks])
  const activity = useMemo(() => recentActivity(data.activity, 10), [data.activity])
  const week = useMemo(() => countCompletedByDay(data.tasks, 7), [data.tasks])
  const workload = useMemo(() => computeWorkload(data.tasks, ws.members, data.assignees), [data.tasks, ws.members, data.assignees])
  const maxWeek = Math.max(1, ...week.map((d) => d.count))
  const names = useMemo(() => {
    const m: Record<string, string> = {}
    for (const [id, p] of Object.entries(ws.profiles)) m[id] = p.full_name || p.email
    return m
  }, [ws.profiles])

  if (data.loading && !data.loaded) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner className="h-7 w-7 text-accent" />
      </div>
    )
  }

  const openTask = (id: string) => nav(`/dashboard?task=${encodeURIComponent(id)}`)

  return (
    <div>
      <PageHeader
        title={`Welcome back${ws.workspace ? `, ${ws.workspace.name}` : ''}`}
        subtitle="Live overview of your team's tasks, projects and activity."
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <StatCard label="Total tasks" value={stats.total} icon={<ListChecks className="h-4 w-4" />} />
        <StatCard label="Completed" value={stats.completed} hint={`${stats.completionRate}% completion rate`} icon={<CheckCircle2 className="h-4 w-4" />} tone="text-emerald-500" />
        <StatCard label="In progress" value={stats.inProgress + stats.inReview} hint={`${stats.inReview} in review`} icon={<Clock3 className="h-4 w-4" />} tone="text-blue-500" />
        <StatCard label="Pending" value={stats.pending} hint="To Do + On Hold" icon={<CircleDot className="h-4 w-4" />} tone="text-slate-500" />
        <StatCard label="Overdue" value={stats.overdue} icon={<AlertTriangle className="h-4 w-4" />} tone="text-rose-500" />
        <StatCard label="Projects" value={data.projects.filter((p) => p.status === 'active').length} hint={`${data.projects.length} total`} icon={<FolderKanban className="h-4 w-4" />} tone="text-violet-500" />
        <StatCard label="Team members" value={ws.members.filter((m) => m.status === 'active').length} icon={<Users className="h-4 w-4" />} tone="text-cyan-500" />
        <StatCard label="My assigned tasks" value={myTasks.length} hint={`${myTasks.filter((t) => isOverdue(t)).length} overdue`} icon={<TrendingUp className="h-4 w-4" />} tone="text-amber-500" />
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Tasks by status & priority</h2>
            <Link to="/board" className="text-xs font-semibold text-accent hover:underline">Open board</Link>
          </div>
          {stats.total === 0 ? (
            <EmptyState icon={<ListChecks className="h-6 w-6" />} title="No tasks yet" description="Create the first task and assign it to a teammate — it appears here instantly." action={<Link to="/board" className={btnPrimary}>Create a task</Link>} />
          ) : (
            <div className="space-y-5">
              <div className="space-y-3">
                {TASK_STATUSES.map((s) => {
                  const count = stats.byStatus[s]
                  const pct = stats.total ? Math.round((count / stats.total) * 100) : 0
                  return (
                    <div key={s}>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <span className="font-medium text-ink">{STATUS_META[s].label}</span>
                        <span className="text-muted">{count} · {pct}%</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-surface2">
                        <div className={`h-full rounded-full ${STATUS_META[s].bar}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  )
                })}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {TASK_PRIORITIES.map((p) => (
                  <div key={p} className="rounded-xl border border-line bg-surface2/60 px-3 py-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{PRIORITY_META[p].label}</p>
                    <p className="mt-0.5 text-lg font-bold text-ink">{stats.byPriority[p]}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-4 text-sm font-semibold text-ink">Completed · last 7 days</h2>
          <div className="flex h-40 items-end gap-2">
            {week.map((d) => (
              <div key={d.date} className="flex flex-1 flex-col items-center gap-1.5">
                <span className="text-[10px] font-semibold text-muted">{d.count}</span>
                <div
                  className="w-full rounded-t-md bg-gradient-to-t from-brand-600 to-brand-400 transition-all"
                  style={{ height: `${Math.max(4, (d.count / maxWeek) * 100)}%` }}
                  title={`${d.date}: ${d.count} completed`}
                />
                <span className="text-[10px] text-muted">{formatDate(d.date, 'weekday')}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold text-ink">Upcoming deadlines</h2>
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted">Nothing due in the next 7 days.</p>
          ) : (
            <ul className="space-y-2.5">
              {upcoming.map((t) => {
                const label = dueLabel(t.due_date, t.status)
                return (
                  <li key={t.id}>
                    <button type="button" onClick={() => openTask(t.id)} className="flex w-full items-start gap-2 rounded-xl px-2 py-1.5 text-left transition hover:bg-surface2">
                      <CalendarClock className={`mt-0.5 h-4 w-4 shrink-0 ${label.tone === 'overdue' ? 'text-rose-500' : label.tone === 'soon' ? 'text-amber-500' : 'text-muted'}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink">{t.title}</span>
                        <span className="block text-xs text-muted">{label.text} · {formatDate(t.due_date, 'medium')}</span>
                      </span>
                      <PriorityPill priority={t.priority} />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold text-ink">My assigned tasks</h2>
          {myTasks.length === 0 ? (
            <p className="text-sm text-muted">No tasks are assigned to you yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {myTasks.slice(0, 7).map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => openTask(t.id)} className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition hover:bg-surface2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{t.title}</span>
                      <span className="block text-xs text-muted">{t.due_date ? formatDate(t.due_date, 'medium') : 'No due date'}</span>
                    </span>
                    <StatusPill status={t.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold text-ink">Team task progress</h2>
          {workload.every((w) => w.total === 0) ? (
            <p className="text-sm text-muted">No assignments yet.</p>
          ) : (
            <ul className="space-y-3">
              {workload.map((row) => {
                const p = ws.profiles[row.userId]
                return (
                  <li key={row.userId}>
                    <div className="mb-1 flex items-center gap-2">
                      <Avatar size="xs" name={p?.full_name} email={p?.email} url={p?.avatar_url} />
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{p?.full_name || p?.email || 'Member'}</span>
                      <span className="text-[11px] text-muted">{row.completed}/{row.total}</span>
                    </div>
                    <ProgressBar value={row.completionRate} />
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold text-ink">Recent activity</h2>
          {activity.length === 0 ? (
            <p className="text-sm text-muted">Activity from task changes and comments will appear here.</p>
          ) : (
            <ul className="space-y-3">
              {activity.map((a) => (
                <li key={a.id} className="flex items-start gap-3">
                  <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
                    <Activity className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-ink">
                      <span className="font-medium">{names[a.actor_id] || 'Someone'}</span> {describeActivity(a, names).replace(`${names[a.actor_id] || 'Someone'} `, '')}
                    </p>
                    <p className="text-xs text-muted">{formatRelative(a.created_at)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold text-ink">Project progress</h2>
          {data.projects.length === 0 ? (
            <p className="text-sm text-muted">No projects yet.</p>
          ) : (
            <ul className="space-y-3">
              {data.projects.slice(0, 6).map((p) => {
                const ps = projectStats(p.id, data.tasks)
                return (
                  <li key={p.id}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: p.color }} />
                        <span className="truncate font-medium text-ink">{p.name}</span>
                      </span>
                      <span className="text-muted">{ps.completed}/{ps.total}</span>
                    </div>
                    <ProgressBar value={ps.percent} />
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}
