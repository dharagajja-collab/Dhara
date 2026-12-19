// Pure business logic: dates, filters, sorting, dashboard/workload/project
// statistics, activity descriptions, search, formatting and offline conflict
// resolution. Kept free of React/DOM/Supabase so it can be unit tested.

import {
  PRIORITY_META,
  STATUS_META,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type Project,
  type Task,
  type NewTaskInput,
  type TaskActivity,
  type TaskAssignee,
  type TaskPriority,
  type TaskStatus,
  type WorkspaceMember,
  type Profile,
} from './types'

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------
export function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y || 1970, (m || 1) - 1, d || 1)
}

export function todayISO(now: Date = new Date()): string {
  return toISODate(now)
}

export function addDays(iso: string, n: number): string {
  const d = parseISODate(iso)
  d.setDate(d.getDate() + n)
  return toISODate(d)
}

export function daysBetween(fromISO: string, toISO: string): number {
  const a = parseISODate(fromISO).getTime()
  const b = parseISODate(toISO).getTime()
  return Math.round((b - a) / 86400000)
}

export function startOfWeek(iso: string, weekStartsOn: 0 | 1 = 0): string {
  const d = parseISODate(iso)
  const diff = (d.getDay() - weekStartsOn + 7) % 7
  return addDays(iso, -diff)
}

export interface CalendarCell {
  date: string
  day: number
  inMonth: boolean
}

/** 6-week (42 day) grid starting on the Sunday on/before the 1st of the month. */
export function buildMonthGrid(year: number, month: number): CalendarCell[] {
  const first = new Date(year, month, 1)
  const start = startOfWeek(toISODate(first), 0)
  const cells: CalendarCell[] = []
  for (let i = 0; i < 42; i++) {
    const iso = addDays(start, i)
    const d = parseISODate(iso)
    cells.push({ date: iso, day: d.getDate(), inMonth: d.getMonth() === month })
  }
  return cells
}

export function buildWeek(anchorISO: string): string[] {
  const s = startOfWeek(anchorISO, 0)
  return Array.from({ length: 7 }, (_, i) => addDays(s, i))
}

export function monthTitle(year: number, month: number): string {
  return new Date(year, month, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

export function weekdayLabels(): string[] {
  const base = new Date(2024, 0, 7) // a Sunday
  return Array.from({ length: 7 }, (_, _i) => base.toLocaleDateString(undefined, { weekday: 'short' }))
}

export function isOverdue(task: Pick<Task, 'status' | 'due_date'>, today: string = todayISO()): boolean {
  return task.status !== 'completed' && !!task.due_date && task.due_date < today
}

// ---------------------------------------------------------------------------
// Filtering / sorting
// ---------------------------------------------------------------------------
export type DueFilter = 'all' | 'overdue' | 'today' | 'week' | 'soon' | 'none'

export interface TaskFilters {
  search?: string
  status?: TaskStatus | 'all'
  priority?: TaskPriority | 'all'
  projectId?: string | 'all' | 'none'
  assigneeId?: string | 'all' | 'unassigned'
  due?: DueFilter
  label?: string | 'all'
}

export const DEFAULT_FILTERS: TaskFilters = {
  search: '',
  status: 'all',
  priority: 'all',
  projectId: 'all',
  assigneeId: 'all',
  due: 'all',
  label: 'all',
}

export function activeFilterCount(f: TaskFilters): number {
  let n = 0
  if (f.search?.trim()) n++
  if (f.status && f.status !== 'all') n++
  if (f.priority && f.priority !== 'all') n++
  if (f.projectId && f.projectId !== 'all') n++
  if (f.assigneeId && f.assigneeId !== 'all') n++
  if (f.due && f.due !== 'all') n++
  if (f.label && f.label !== 'all') n++
  return n
}

export function filterTasks(
  tasks: Task[],
  assignees: TaskAssignee[],
  filters: TaskFilters,
  today: string = todayISO(),
): Task[] {
  const q = (filters.search ?? '').trim().toLowerCase()
  const assignedByTask = new Map<string, string[]>()
  for (const a of assignees) {
    const list = assignedByTask.get(a.task_id)
    if (list) list.push(a.user_id)
    else assignedByTask.set(a.task_id, [a.user_id])
  }
  return tasks.filter((t) => {
    if (filters.status && filters.status !== 'all' && t.status !== filters.status) return false
    if (filters.priority && filters.priority !== 'all' && t.priority !== filters.priority) return false
    if (filters.projectId === 'none') {
      if (t.project_id) return false
    } else if (filters.projectId && filters.projectId !== 'all' && t.project_id !== filters.projectId) {
      return false
    }
    const who = assignedByTask.get(t.id) ?? []
    if (filters.assigneeId === 'unassigned') {
      if (who.length > 0) return false
    } else if (filters.assigneeId && filters.assigneeId !== 'all') {
      if (!who.includes(filters.assigneeId)) return false
    }
    if (filters.due && filters.due !== 'all') {
      const d = t.due_date
      if (filters.due === 'none') {
        if (d) return false
      } else if (filters.due === 'overdue') {
        if (!(d && t.status !== 'completed' && d < today)) return false
      } else if (filters.due === 'today') {
        if (d !== today) return false
      } else if (filters.due === 'week') {
        if (!d) return false
        const diff = daysBetween(today, d)
        if (diff < 0 || diff > 7) return false
      } else if (filters.due === 'soon') {
        if (!d) return false
        const diff = daysBetween(today, d)
        if (diff < 0 || diff > 3) return false
      }
    }
    if (filters.label && filters.label !== 'all' && !t.labels.includes(filters.label)) return false
    if (q) {
      const hay = `${t.title} ${t.description} ${t.labels.join(' ')}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export type TaskSort = 'due_asc' | 'due_desc' | 'created_desc' | 'updated_desc' | 'priority_desc' | 'title_asc'

const NO_DUE = '9999-12-31'

export function sortTasks(tasks: Task[], sort: TaskSort): Task[] {
  const arr = [...tasks]
  const tie = (a: Task, b: Task) => PRIORITY_META[b.priority].rank - PRIORITY_META[a.priority].rank || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0)
  arr.sort((a, b) => {
    switch (sort) {
      case 'due_asc': {
        const da = a.due_date ?? NO_DUE
        const db = b.due_date ?? NO_DUE
        return da === db ? tie(a, b) : da < db ? -1 : 1
      }
      case 'due_desc': {
        const da = a.due_date ?? ''
        const db = b.due_date ?? ''
        return da === db ? tie(a, b) : da > db ? -1 : 1
      }
      case 'created_desc':
        return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0
      case 'updated_desc':
        return a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0
      case 'priority_desc':
        return PRIORITY_META[b.priority].rank - PRIORITY_META[a.priority].rank || (a.due_date ?? NO_DUE) < (b.due_date ?? NO_DUE) ? -1 : 1
      case 'title_asc':
        return a.title.localeCompare(b.title)
      default:
        return 0
    }
  })
  return arr
}

export function groupByStatus(tasks: Task[]): Record<TaskStatus, Task[]> {
  const groups = { todo: [], in_progress: [], in_review: [], completed: [], on_hold: [] } as unknown as Record<TaskStatus, Task[]>
  for (const s of TASK_STATUSES) groups[s] = []
  for (const t of tasks) groups[t.status].push(t)
  return groups
}

// ---------------------------------------------------------------------------
// Dashboard / workload / project progress
// ---------------------------------------------------------------------------
export interface DashboardStats {
  total: number
  completed: number
  inProgress: number
  inReview: number
  pending: number
  overdue: number
  completionRate: number
  byStatus: Record<TaskStatus, number>
  byPriority: Record<TaskPriority, number>
}

export function computeDashboard(tasks: Task[], today: string = todayISO()): DashboardStats {
  const byStatus = { todo: 0, in_progress: 0, in_review: 0, completed: 0, on_hold: 0 } as Record<TaskStatus, number>
  const byPriority = { low: 0, medium: 0, high: 0, urgent: 0 } as Record<TaskPriority, number>
  let overdue = 0
  for (const t of tasks) {
    byStatus[t.status] = (byStatus[t.status] ?? 0) + 1
    byPriority[t.priority] = (byPriority[t.priority] ?? 0) + 1
    if (isOverdue(t, today)) overdue++
  }
  const total = tasks.length
  const completed = byStatus.completed
  return {
    total,
    completed,
    inProgress: byStatus.in_progress,
    inReview: byStatus.in_review,
    pending: byStatus.todo + byStatus.on_hold,
    overdue,
    completionRate: total === 0 ? 0 : Math.round((completed / total) * 100),
    byStatus,
    byPriority,
  }
}

export interface WorkloadRow {
  userId: string
  total: number
  completed: number
  inProgress: number
  pending: number
  overdue: number
  completionRate: number
}

export interface WorkloadOptions {
  projectId?: string | 'all' | 'none'
  memberId?: string | 'all'
  status?: TaskStatus | 'all'
}

export function computeWorkload(
  tasks: Task[],
  members: WorkspaceMember[],
  assignees: TaskAssignee[],
  options: WorkloadOptions = {},
  today: string = todayISO(),
): WorkloadRow[] {
  const activeMembers = members.filter((m) => m.status === 'active')
  const taskById = new Map(tasks.map((t) => [t.id, t]))
  const rows = new Map<string, WorkloadRow>()
  for (const m of activeMembers) {
    rows.set(m.user_id, { userId: m.user_id, total: 0, completed: 0, inProgress: 0, pending: 0, overdue: 0, completionRate: 0 })
  }
  const counted = new Set<string>()
  for (const a of assignees) {
    if (!rows.has(a.user_id)) continue
    const t = taskById.get(a.task_id)
    if (!t) continue
    const key = `${a.task_id}:${a.user_id}`
    if (counted.has(key)) continue
    counted.add(key)
    if (options.projectId === 'none') {
      if (t.project_id) continue
    } else if (options.projectId && options.projectId !== 'all' && t.project_id !== options.projectId) {
      continue
    }
    if (options.memberId && options.memberId !== 'all' && a.user_id !== options.memberId) continue
    if (options.status && options.status !== 'all' && t.status !== options.status) continue
    const row = rows.get(a.user_id)!
    row.total++
    if (t.status === 'completed') row.completed++
    else {
      if (t.status === 'in_progress' || t.status === 'in_review') row.inProgress++
      else row.pending++
      if (isOverdue(t, today)) row.overdue++
    }
  }
  for (const row of rows.values()) {
    row.completionRate = row.total === 0 ? 0 : Math.round((row.completed / row.total) * 100)
  }
  const list = [...rows.values()].sort((a, b) => b.total - a.total || a.userId.localeCompare(b.userId))
  return options.memberId && options.memberId !== 'all' ? list.filter((r) => r.userId === options.memberId) : list
}

export interface ProjectStats {
  total: number
  completed: number
  open: number
  overdue: number
  percent: number
}

export function projectStats(projectId: string, tasks: Task[], today: string = todayISO()): ProjectStats {
  let total = 0
  let completed = 0
  let overdue = 0
  for (const t of tasks) {
    if (t.project_id !== projectId) continue
    total++
    if (t.status === 'completed') completed++
    else if (isOverdue(t, today)) overdue++
  }
  return { total, completed, open: total - completed, overdue, percent: total === 0 ? 0 : Math.round((completed / total) * 100) }
}

export function upcomingDeadlines(tasks: Task[], today: string = todayISO(), days = 7): Task[] {
  return tasks
    .filter((t) => {
      if (t.status === 'completed' || !t.due_date) return false
      const diff = daysBetween(today, t.due_date)
      return diff <= days
    })
    .sort((a, b) => (a.due_date! < b.due_date! ? -1 : a.due_date! > b.due_date! ? 1 : PRIORITY_META[b.priority].rank - PRIORITY_META[a.priority].rank))
}

export function tasksOnDate(tasks: Task[], iso: string): Task[] {
  return tasks.filter((t) => t.due_date === iso)
}

export interface ProjectEvent {
  project: Project
  kind: 'starts' | 'ends'
}

export function projectEventsOnDate(projects: Project[], iso: string): ProjectEvent[] {
  const out: ProjectEvent[] = []
  for (const p of projects) {
    if (p.start_date === iso) out.push({ project: p, kind: 'starts' })
    if (p.due_date === iso) out.push({ project: p, kind: 'ends' })
  }
  return out
}

export function recentActivity(activity: TaskActivity[], limit = 12): TaskActivity[] {
  return [...activity].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)).slice(0, limit)
}

// ---------------------------------------------------------------------------
// Global search
// ---------------------------------------------------------------------------
export interface MemberHit {
  member: WorkspaceMember
  profile: Profile | undefined
}

export interface SearchResults {
  tasks: Task[]
  projects: Project[]
  members: MemberHit[]
}

export function globalSearch(
  query: string,
  tasks: Task[],
  projects: Project[],
  members: WorkspaceMember[],
  profiles: Record<string, Profile>,
  limit = 6,
): SearchResults {
  const q = query.trim().toLowerCase()
  if (!q) return { tasks: [], projects: [], members: [] }
  const taskHits = tasks
    .filter((t) => `${t.title} ${t.description} ${t.labels.join(' ')}`.toLowerCase().includes(q))
    .slice(0, limit)
  const projectHits = projects
    .filter((p) => `${p.name} ${p.description}`.toLowerCase().includes(q))
    .slice(0, limit)
  const memberHits: MemberHit[] = members
    .filter((m) => m.status === 'active')
    .map((m) => ({ member: m, profile: profiles[m.user_id] }))
    .filter((h) => {
      const p = h.profile
      return p ? `${p.full_name} ${p.email}`.toLowerCase().includes(q) : false
    })
    .slice(0, limit)
  return { tasks: taskHits, projects: projectHits, members: memberHits }
}

// ---------------------------------------------------------------------------
// Formatting / display helpers
// ---------------------------------------------------------------------------
export function formatDate(iso: string | null | undefined, style: 'short' | 'medium' | 'long' | 'datetime' | 'weekday' = 'medium'): string {
  if (!iso) return ''
  const date = iso.length === 10 ? parseISODate(iso) : new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const opts: Intl.DateTimeFormatOptions =
    style === 'short'
      ? { month: 'short', day: 'numeric' }
      : style === 'long'
        ? { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' }
        : style === 'datetime'
          ? { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
          : style === 'weekday'
            ? { weekday: 'long', month: 'short', day: 'numeric' }
            : { month: 'short', day: 'numeric', year: 'numeric' }
  return date.toLocaleDateString(undefined, opts)
}

export function formatRelative(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`
  if (s < 86400) return `${Math.max(1, Math.round(s / 3600))}h ago`
  if (s < 604800) return `${Math.max(1, Math.round(s / 86400))}d ago`
  return formatDate(iso, 'short')
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function dueLabel(due: string | null | undefined, status: TaskStatus, today: string = todayISO()): { text: string; tone: 'overdue' | 'today' | 'soon' | 'normal' } | null {
  if (!due) return null
  if (status === 'completed') return { text: formatDate(due, 'short'), tone: 'normal' }
  const diff = daysBetween(today, due)
  if (diff < 0) return { text: `${Math.abs(diff)}d overdue`, tone: 'overdue' }
  if (diff === 0) return { text: 'Due today', tone: 'today' }
  if (diff === 1) return { text: 'Due tomorrow', tone: 'soon' }
  if (diff <= 3) return { text: `Due in ${diff}d`, tone: 'soon' }
  return { text: formatDate(due, 'short'), tone: 'normal' }
}

export function initials(name: string, email?: string): string {
  const src = (name || email || '?').trim()
  const parts = src.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return src.slice(0, 2).toUpperCase()
}

const AVATAR_PALETTE = [
  'from-indigo-500 to-violet-500',
  'from-sky-500 to-cyan-500',
  'from-emerald-500 to-teal-500',
  'from-amber-500 to-orange-500',
  'from-rose-500 to-pink-500',
  'from-fuchsia-500 to-purple-500',
  'from-blue-500 to-indigo-500',
  'from-teal-500 to-emerald-500',
]

export function avatarGradient(seed: string | null | undefined): string {
  let h = 0
  for (const ch of seed ?? 'x') h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length]
}

export function sanitizeLabels(input: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of String(input ?? '').split(',')) {
    const l = raw.trim().replace(/\s+/g, ' ').slice(0, 30)
    const k = l.toLowerCase()
    if (l && !seen.has(k)) {
      seen.add(k)
      out.push(l)
    }
  }
  return out.slice(0, 12)
}

export function labelsToInput(labels: string[]): string {
  return (labels ?? []).join(', ')
}

export function collectLabels(tasks: Task[]): string[] {
  const set = new Set<string>()
  for (const t of tasks) for (const l of t.labels) set.add(l)
  return [...set].sort((a, b) => a.localeCompare(b))
}

export function describeActivity(a: TaskActivity, names: Record<string, string>): string {
  const who = a.actor_id ? names[a.actor_id] || 'Someone' : 'System'
  const d = (a.details ?? {}) as Record<string, unknown>
  const label = (map: Record<string, { label: string }>, key: unknown) =>
    typeof key === 'string' && map[key] ? map[key].label : String(key ?? '—')
  switch (a.action) {
    case 'created':
      return `${who} created this task`
    case 'status_changed':
      return `${who} moved status from ${label(STATUS_META, d.from)} to ${label(STATUS_META, d.to)}`
    case 'priority_changed':
      return `${who} changed priority from ${label(PRIORITY_META, d.from)} to ${label(PRIORITY_META, d.to)}`
    case 'due_date_changed':
      return d.to ? `${who} set the due date to ${formatDate(String(d.to), 'short')}` : `${who} removed the due date`
    case 'assigned':
      return `${who} assigned ${names[String(d.user_id)] || 'a member'}`
    case 'unassigned':
      return `${who} unassigned ${names[String(d.user_id)] || 'a member'}`
    case 'commented':
      return `${who} commented`
    case 'attachment_added':
      return `${who} attached ${String(d.file_name ?? 'a file')}`
    case 'attachment_removed':
      return `${who} removed ${String(d.file_name ?? 'a file')}`
    case 'updated': {
      const fields = Array.isArray(d.fields) ? (d.fields as string[]) : []
      return fields.length ? `${who} updated ${fields.join(', ')}` : `${who} updated this task`
    }
    default:
      return `${who} updated this task`
  }
}

// ---------------------------------------------------------------------------
// Offline queue (pure conflict resolution)
// ---------------------------------------------------------------------------
export interface QueuedStatusOp {
  id: string
  kind: 'status'
  taskId: string
  status: TaskStatus
  baseVersion: number
  title?: string
  createdAt?: string
}

export interface QueuedCommentOp {
  id: string
  kind: 'comment'
  taskId: string
  body: string
  clientId: string
  createdAt?: string
}

export interface QueuedCreateTaskOp {
  id: string
  kind: 'create_task'
  taskId: string
  workspaceId: string
  input: NewTaskInput
  assigneeIds: string[]
  createdAt?: string
}

export type QueuedOp = QueuedStatusOp | QueuedCommentOp | QueuedCreateTaskOp

export type QueueResolution =
  | { action: 'apply' }
  | { action: 'skip'; reason: 'already_applied' | 'task_missing' }
  | { action: 'conflict'; serverStatus: TaskStatus; serverVersion: number }

/**
 * Decide how to replay an offline status change without ever overwriting newer
 * server data: apply only when the server row still matches the version the
 * change was made against; skip if already applied; otherwise report conflict.
 */
export function resolveQueuedStatus(
  server: Pick<Task, 'version' | 'status'> | null | undefined,
  status: TaskStatus,
  baseVersion: number,
): QueueResolution {
  if (!server) return { action: 'skip', reason: 'task_missing' }
  if (server.status === status) return { action: 'skip', reason: 'already_applied' }
  if (server.version === baseVersion) return { action: 'apply' }
  return { action: 'conflict', serverStatus: server.status, serverVersion: server.version }
}

export function queuedOpLabel(op: QueuedOp, _names: Record<string, string> = {}): string {
  if (op.kind === 'status') return `Move “${op.title ?? 'Task'}” to ${STATUS_META[op.status]?.label ?? op.status}`
  if (op.kind === 'comment') return 'Post a queued comment'
  return `Create task “${op.input.title}”`
}

export function priorityOrder(): TaskPriority[] {
  return [...TASK_PRIORITIES]
}

export function countCompletedByDay(tasks: Task[], days: number, today: string = todayISO()): { date: string; count: number }[] {
  const out: { date: string; count: number }[] = []
  for (let i = days - 1; i >= 0; i--) {
    const iso = addDays(today, -i)
    const count = tasks.filter((t) => t.status === 'completed' && t.completed_at && t.completed_at.slice(0, 10) === iso).length
    out.push({ date: iso, count })
  }
  return out
}
