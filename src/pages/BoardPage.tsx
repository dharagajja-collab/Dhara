// Interactive Kanban board with drag-and-drop. Moves are persisted through
// DataContext.moveTask (optimistic + versioned RPC + offline queue) so every
// connected user sees the new status immediately.

import { useMemo, useState, type DragEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { useData } from '../contexts/DataContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useToast } from '../contexts/ToastContext'
import { dueLabel, filterTasks, groupByStatus } from '../lib/logic'
import { STATUS_META, TASK_STATUSES, type Task, type TaskStatus } from '../lib/types'
import { Avatar, btnPrimary, EmptyState, PriorityPill, Spinner } from '../components/ui'
import { TaskFilterBar } from '../components/TaskFilters'
import TaskModal from '../components/TaskModal'

export default function BoardPage() {
  const data = useData()
  const ws = useWorkspace()
  const toast = useToast()
  const [, setParams] = useSearchParams()
  const [filters, setFilters] = useState<{ search?: string; assignee?: string; project?: string; priority?: string; due?: string }>({})
  const [dragId, setDragId] = useState<string | null>(null)
  const [overCol, setOverCol] = useState<TaskStatus | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [defaultStatus] = useState<TaskStatus>('todo')

  const visible = useMemo(() => filterTasks(data.tasks, data.assignees, filters), [data.tasks, data.assignees, filters])
  const groups = useMemo(() => groupByStatus(visible), [visible])

  const openTask = (id: string) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      next.set('task', id)
      return next
    })
  }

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

  const onDrop = async (e: DragEvent<HTMLDivElement>, status: TaskStatus) => {
    e.preventDefault()
    setOverCol(null)
    const id = dragId || e.dataTransfer.getData('text/task-id')
    setDragId(null)
    if (!id) return
    const task = data.tasks.find((t) => t.id === id)
    if (!task || task.status === status) return
    try {
      const res = await data.moveTask(id, status)
      if (res.status === 'queued') {
        toast.info(`Saved offline — “${task.title}” will move to ${STATUS_META[status].label} when back online`)
      } else {
        toast.success(`Moved to ${STATUS_META[status].label}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update task status')
    }
  }

  const renderCard = (t: Task) => {
    const due = dueLabel(t.due_date, t.status)
    const ids = assigneesByTask.get(t.id) ?? []
    const project = t.project_id ? projectById.get(t.project_id) : undefined
    return (
      <article
        key={t.id}
        draggable
        onDragStart={(e) => {
          setDragId(t.id)
          e.dataTransfer.setData('text/task-id', t.id)
          e.dataTransfer.effectAllowed = 'move'
        }}
        onDragEnd={() => {
          setDragId(null)
          setOverCol(null)
        }}
        onClick={() => openTask(t.id)}
        className={`cursor-pointer rounded-xl border border-line bg-surface p-3 shadow-sm transition hover:border-accent/50 hover:shadow-md ${
          dragId === t.id ? 'opacity-50' : ''
        }`}
      >
        <div className="mb-2 flex items-start justify-between gap-2">
          <p className="text-sm font-semibold leading-snug text-ink">{t.title}</p>
        </div>
        {project && (
          <p className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-muted">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: project.color }} />
            {project.name}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <PriorityPill priority={t.priority} />
          {t.due_date && (
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                due.tone === 'overdue'
                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                  : due.tone === 'soon'
                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                    : 'bg-surface2 text-muted'
              }`}
            >
              {due.text}
            </span>
          )}
        </div>
        {ids.length > 0 && (
          <div className="mt-2.5 flex -space-x-1.5">
            {ids.slice(0, 4).map((uid) => {
              const p = ws.profiles[uid]
              return <Avatar key={uid} size="xs" name={p?.full_name} email={p?.email} url={p?.avatar_url} />
            })}
            {ids.length > 4 && <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-surface2 text-[10px] font-semibold text-muted">+{ids.length - 4}</span>}
          </div>
        )}
      </article>
    )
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
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink sm:text-2xl">Kanban board</h1>
          <p className="text-sm text-muted">Drag tasks between columns — changes sync in real time.</p>
        </div>
        <button type="button" className={btnPrimary} onClick={() => setModalOpen(true)}>
          <Plus className="h-4 w-4" /> New task
        </button>
      </div>

      <TaskFilterBar filters={filters} onChange={setFilters} showStatus={false} />

      {visible.length === 0 && data.tasks.length === 0 ? (
        <EmptyState
          icon={<Plus className="h-6 w-6" />}
          title="Your board is empty"
          description="Create a task to start tracking work with your team."
          action={
            <button type="button" className={btnPrimary} onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" /> Create a task
            </button>
          }
        />
      ) : (
        <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-3 lg:grid lg:grid-cols-5 lg:overflow-visible">
          {TASK_STATUSES.map((status) => {
            const meta = STATUS_META[status]
            const colTasks = groups[status] ?? []
            return (
              <section
                key={status}
                onDragOver={(e) => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (overCol !== status) setOverCol(status)
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverCol(null)
                }}
                onDrop={(e) => void onDrop(e, status)}
                className={`min-w-[78vw] shrink-0 snap-start rounded-2xl border border-line p-3 transition sm:min-w-[320px] lg:min-w-0 ${
                  meta.columnBg
                } ${overCol === status ? 'ring-2 ring-accent/60' : ''}`}
              >
                <div className={`mb-3 flex items-center justify-between border-t-4 ${meta.columnTop} -mx-3 -mt-3 rounded-t-2xl px-3 py-2.5`}>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
                    <span className={`h-2.5 w-2.5 rounded-full ${meta.dot}`} />
                    {meta.label}
                  </h2>
                  <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-semibold text-muted">{colTasks.length}</span>
                </div>
                <div className="space-y-2.5">
                  {colTasks.map(renderCard)}
                  {colTasks.length === 0 && (
                    <div className="rounded-xl border border-dashed border-line py-6 text-center text-xs text-muted">
                      Drop tasks here
                    </div>
                  )}
                </div>
              </section>
            )
          })}
        </div>
      )}

      <TaskModal open={modalOpen} onClose={() => setModalOpen(false)} defaultStatus={defaultStatus} />
    </div>
  )
}
