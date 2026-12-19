// Task list page: filtering, sorting, inline status/priority editing,
// bulk view of every task in the active workspace.

import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDownUp, ListChecks, Plus } from 'lucide-react'
import { useData } from '../contexts/DataContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useToast } from '../contexts/ToastContext'
import { dueLabel, formatDate, filterTasks, sortTasks, type TaskSort, DEFAULT_FILTERS, type TaskFilters } from '../lib/logic'
import { STATUS_META, TASK_STATUSES, type TaskStatus } from '../lib/types'
import { Avatar, btnPrimary, EmptyState, PageHeader, PriorityPill, Spinner, StatusPill } from '../components/ui'
import { TaskFilterBar } from '../components/TaskFilters'
import { TaskModal } from '../components/TaskModal'

export default function TasksPage() {
  const data = useData()
  const ws = useWorkspace()
  const toast = useToast()
  const nav = useNavigate()
  const [filters, setFilters] = useState<TaskFilters>({ ...DEFAULT_FILTERS })
  const [sort, setSort] = useState<TaskSort>('due_asc')
  const [modalOpen, setModalOpen] = useState(false)

  const visible = useMemo(() => sortTasks(filterTasks(data.tasks, data.assignees, filters), sort), [data.tasks, data.assignees, filters, sort])

  const assigneesByTask = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const a of data.assignees) {
      const list = map.get(a.task_id) ?? []
      list.push(a.user_id)
      map.set(a.task_id, list)
    }
    return map
  }, [data.assignees])

  const projectById = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects])

  const openTask = (id: string) => {
    nav(`/tasks?task=${encodeURIComponent(id)}`)
  }

  const quickStatus = async (id: string, status: TaskStatus) => {
    const task = data.tasks.find((t) => t.id === id)
    if (!task || task.status === status) return
    try {
      const res = await data.moveTask(id, status)
      if (res.status === 'queued') toast.info('Saved offline — will sync when reconnected')
      else toast.success(`Status updated to ${STATUS_META[status].label}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update status')
    }
  }

  if (data.loading && !data.loaded) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner className="h-7 w-7 text-accent" />
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        title="Tasks"
        subtitle={`${data.tasks.length} task${data.tasks.length === 1 ? '' : 's'} in this workspace`}
        actions={
          <button type="button" className={btnPrimary} onClick={() => setModalOpen(true)}>
            <Plus className="h-4 w-4" /> New task
          </button>
        }
      />

      <TaskFilterBar filters={filters} onChange={setFilters} />

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>Showing {visible.length} of {data.tasks.length}</span>
        <label className="flex items-center gap-1.5">
          <ArrowDownUp className="h-3.5 w-3.5" />
          <span className="sr-only">Sort tasks</span>
          <select
            className="rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink"
            value={sort}
            onChange={(e) => setSort(e.target.value as TaskSort)}
          >
            <option value="due_asc">Due date (soonest)</option>
            <option value="due_desc">Due date (latest)</option>
            <option value="priority_desc">Priority (highest)</option>
            <option value="updated_desc">Recently updated</option>
            <option value="created_desc">Recently created</option>
            <option value="title_asc">Title (A–Z)</option>
          </select>
        </label>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<ListChecks className="h-6 w-6" />}
          title={data.tasks.length === 0 ? 'No tasks yet' : 'No tasks match your filters'}
          hint={data.tasks.length === 0 ? 'Create a task and assign it to any teammate — everyone can do this.' : 'Try clearing some filters.'}
          action={
            data.tasks.length === 0 ? (
              <button type="button" className={btnPrimary} onClick={() => setModalOpen(true)}>
                <Plus className="h-4 w-4" /> Create a task
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="hidden grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_140px] gap-3 border-b border-line bg-surface2/60 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted md:grid">
            <span>Task</span>
            <span>Assignees</span>
            <span>Due</span>
            <span>Status</span>
            <span>Priority</span>
          </div>
          <ul className="divide-y divide-line">
            {visible.map((t) => {
              const ids = assigneesByTask.get(t.id) ?? []
              const due = dueLabel(t.due_date, t.status)
              const project = t.project_id ? projectById.get(t.project_id) : undefined
              return (
                <li key={t.id} className="grid gap-2 px-4 py-3 transition hover:bg-surface2/40 md:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_140px] md:items-center md:gap-3">
                  <button type="button" onClick={() => openTask(t.id)} className="min-w-0 text-left">
                    <span className="block truncate text-sm font-semibold text-ink">{t.title}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                      {project ? (
                        <span className="inline-flex items-center gap-1">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: project.color }} />
                          {project.name}
                        </span>
                      ) : (
                        <span>No project</span>
                      )}
                      {t.labels.slice(0, 2).map((l) => (
                        <span key={l} className="rounded-full bg-surface2 px-1.5 py-0.5">{l}</span>
                      ))}
                    </span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    {ids.length === 0 ? (
                      <span className="text-xs text-muted">Unassigned</span>
                    ) : (
                      <div className="flex -space-x-1.5">
                        {ids.slice(0, 3).map((uid) => {
                          const p = ws.profiles[uid]
                          return <Avatar key={uid} size="xs" name={p?.full_name} email={p?.email} url={p?.avatar_url} />
                        })}
                        {ids.length > 3 && <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-surface2 text-[10px] font-semibold text-muted">+{ids.length - 3}</span>}
                      </div>
                    )}
                  </div>

                  <span className={`text-xs font-medium ${due.tone === 'overdue' ? 'text-rose-500' : due.tone === 'soon' ? 'text-amber-500' : 'text-muted'}`}>
                    {t.due_date ? `${formatDate(t.due_date, 'short')}${due.tone !== 'normal' ? ` · ${due.text}` : ''}` : '—'}
                  </span>

                  <div>
                    <label className="sr-only" htmlFor={`status-${t.id}`}>Status for {t.title}</label>
                    <select
                      id={`status-${t.id}`}
                      value={t.status}
                      onChange={(e) => void quickStatus(t.id, e.target.value as TaskStatus)}
                      className="w-full max-w-[150px] rounded-lg border border-line bg-surface px-2 py-1.5 text-xs font-medium text-ink"
                    >
                      {TASK_STATUSES.map((s) => (
                        <option key={s} value={s}>{STATUS_META[s].label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <PriorityPill priority={t.priority} />
                    <StatusPill status={t.status} />
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <TaskModal open={modalOpen} onClose={() => setModalOpen(false)} />
    </div>
  )
}
