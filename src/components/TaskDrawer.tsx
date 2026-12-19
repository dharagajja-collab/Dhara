// Global task detail drawer controlled by the `?task=<id>` query parameter so
// any page (dashboard, board, calendar, search) can open the same detail view.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Clock,
  Download,
  History,
  MessageSquare,
  Paperclip,
  Pencil,
  Send,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { useData } from '../contexts/DataContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useToast } from '../contexts/ToastContext'
import * as api from '../lib/api'
import { errorMessage } from '../lib/errors'
import {
  describeActivity,
  dueLabel,
  formatBytes,
  formatDate,
  formatRelative,
  isOverdue,
} from '../lib/logic'
import {
  ALLOWED_ATTACHMENT_MIME,
  MAX_ATTACHMENT_BYTES,
  STATUS_META,
  TASK_STATUSES,
  type Task,
  type TaskActivity,
  type TaskStatus,
} from '../lib/types'
import { Avatar, ErrorBanner, PriorityPill, ProgressBar, Spinner, btnDanger, btnGhost, inputCls } from './ui'
import { TaskModal } from './TaskModal'

export function useOpenTask() {
  const [params, setParams] = useSearchParams()
  return useCallback(
    (id: string) => {
      const next = new URLSearchParams(params)
      next.set('task', id)
      setParams(next)
    },
    [params, setParams],
  )
}

export function TaskDrawerHost() {
  const [params, setParams] = useSearchParams()
  const taskId = params.get('task')
  const data = useData()
  const task = useMemo(() => data.tasks.find((t) => t.id === taskId) ?? null, [data.tasks, taskId])
  const [fetched, setFetched] = useState<Task | null>(null)

  useEffect(() => {
    setFetched(null)
    if (!taskId || task) return
    let cancelled = false
    data
      .showTask(taskId)
      .then((t) => {
        if (!cancelled && t) setFetched(t)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, task])

  const close = useCallback(() => {
    const next = new URLSearchParams(params)
    next.delete('task')
    setParams(next, { replace: true })
  }, [params, setParams])

  const resolved = task ?? fetched
  if (!taskId || !resolved) return null
  return <TaskDrawer task={resolved} onClose={close} />
}

function TaskDrawer({ task, onClose }: { task: Task; onClose: () => void }) {
  const data = useData()
  const { members, profiles, workspace } = useWorkspace()
  const toast = useToast()
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [activity, setActivity] = useState<TaskActivity[]>([])
  const [comment, setComment] = useState(() => data.getDraft(`comment:${task.id}`) ?? '')
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editing) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, editing])

  // Load comments + activity for this task.
  useEffect(() => {
    data.loadComments(task.id).catch(() => {})
    let cancelled = false
    api
      .fetchTaskActivity(task.id)
      .then((rows) => {
        if (!cancelled) setActivity(rows)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id, task.updated_at])

  const taskAssignees = useMemo(
    () => data.assignees.filter((a) => a.task_id === task.id),
    [data.assignees, task.id],
  )
  const comments = data.comments[task.id] ?? []
  const files = useMemo(() => data.attachments.filter((a) => a.task_id === task.id), [data.attachments, task.id])
  const project = data.projects.find((p) => p.id === task.project_id) ?? null
  const overdue = isOverdue(task)
  const due = dueLabel(task.due_date, task.status)
  const names = useMemo(() => {
    const out: Record<string, string> = {}
    for (const [id, p] of Object.entries(profiles)) out[id] = p.full_name || p.email
    return out
  }, [profiles])

  const changeStatus = async (status: TaskStatus) => {
    if (status === task.status) return
    setBusy('status')
    setError(null)
    try {
      const res = await data.moveTask(task.id, status)
      if (res.task === undefined) toast.info('Status change queued — it will sync when you are back online.')
      else toast.success(`Moved to ${STATUS_META[status].label}`)
    } catch (err) {
      const msg = errorMessage(err)
      setError(msg)
      toast.error(msg)
    } finally {
      setBusy(null)
    }
  }

  const submitComment = async (e: FormEvent) => {
    e.preventDefault()
    const body = comment.trim()
    if (!body || busy === 'comment') return
    setBusy('comment')
    setError(null)
    try {
      const row = await data.addComment(task.id, body)
      setComment('')
      data.setDraft(`comment:${task.id}`, null)
      if (!row) toast.info('Comment queued — it will post when you are back online.')
      else toast.success('Comment posted')
    } catch (err) {
      const msg = errorMessage(err)
      setError(msg)
      toast.error(msg)
    } finally {
      setBusy(null)
    }
  }

  const onPickFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setError(`Attachments must be ${formatBytes(MAX_ATTACHMENT_BYTES)} or smaller.`)
      return
    }
    if (ALLOWED_ATTACHMENT_MIME.length > 0 && !ALLOWED_ATTACHMENT_MIME.includes(file.type)) {
      setError('That file type is not allowed.')
      return
    }
    setUploading(true)
    try {
      await data.addAttachment(task.id, file)
      toast.success('Attachment uploaded')
    } catch (err) {
      const msg = errorMessage(err)
      setError(msg)
      toast.error(msg)
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const download = async (att: (typeof files)[number]) => {
    try {
      const url = await api.signedAttachmentUrl(att)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const removeFile = async (att: (typeof files)[number]) => {
    setBusy('file:' + att.id)
    try {
      await data.removeAttachment(att)
      toast.success('Attachment removed')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const deleteTask = async () => {
    if (!window.confirm(`Delete “${task.title}”? This cannot be undone.`)) return
    setBusy('delete')
    try {
      await data.deleteTask(task.id)
      toast.success('Task deleted')
      onClose()
    } catch (err) {
      const msg = errorMessage(err)
      setError(msg)
      toast.error(msg)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <div className="fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-sm" onClick={onClose} />
      <aside
        className="animate-slide-up fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col border-l border-line bg-surface shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={task.title}
      >
        {/* Header */}
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="mb-1 flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
              <span>Task</span>
              {project ? (
                <>
                  <span className="text-line">/</span>
                  <span className="inline-flex items-center gap-1.5 normal-case tracking-normal text-ink">
                    <span className="h-2 w-2 rounded-full" style={{ background: project.color }} />
                    {project.name}
                  </span>
                </>
              ) : null}
            </p>
            <h2 className="break-words text-lg font-bold leading-snug text-ink">{task.title}</h2>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" className={btnGhost + ' !px-2.5 !py-1.5'} onClick={() => setEditing(true)} aria-label="Edit task">
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </button>
            <button type="button" onClick={onClose} className="rounded-lg p-2 text-muted hover:bg-surface2 hover:text-ink" aria-label="Close task details">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <ErrorBanner message={error} />

          {/* Status + priority + due */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="drawer-status" className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted">
                Status
              </label>
              <select
                id="drawer-status"
                className={inputCls}
                value={task.status}
                onChange={(e) => changeStatus(e.target.value as TaskStatus)}
                disabled={busy === 'status'}
              >
                {TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_META[s].label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Priority</p>
              <div className="flex h-[38px] items-center gap-2">
                <PriorityPill priority={task.priority} />
                <span className="text-xs text-muted">Progress {task.progress ?? 0}%</span>
              </div>
              <ProgressBar value={task.progress ?? 0} className="mt-1 h-1.5" />
            </div>
          </div>

          <div className="grid gap-3 rounded-xl border border-line bg-surface2/60 p-3 text-sm sm:grid-cols-3">
            <div>
              <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
                <Clock className="h-3 w-3" /> Due
              </p>
              <p className={`mt-0.5 font-medium ${overdue ? 'text-rose-600 dark:text-rose-300' : 'text-ink'}`}>
                {task.due_date ? formatDate(task.due_date, 'medium') : 'No due date'}
              </p>
              {due ? (
                <p className={`text-xs ${due.tone === 'overdue' ? 'text-rose-600 dark:text-rose-300' : 'text-muted'}`}>{due.text}</p>
              ) : null}
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Start</p>
              <p className="mt-0.5 font-medium text-ink">{task.start_date ? formatDate(task.start_date, 'medium') : '—'}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Created by</p>
              <p className="mt-0.5 truncate font-medium text-ink">{names[task.created_by] || 'Member'}</p>
              <p className="text-xs text-muted">{formatRelative(task.created_at)}</p>
            </div>
          </div>

          {task.labels?.length ? (
            <div className="flex flex-wrap gap-1.5">
              {task.labels.map((l) => (
                <span key={l} className="rounded-full bg-accent/10 px-2.5 py-0.5 text-xs font-medium text-accent">
                  #{l}
                </span>
              ))}
            </div>
          ) : null}

          {/* Description */}
          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Description</h3>
            {task.description ? (
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{task.description}</p>
            ) : (
              <p className="text-sm italic text-muted">No description provided.</p>
            )}
          </section>

          {/* Assignees */}
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
              <UserRound className="h-3.5 w-3.5" /> Assigned members ({taskAssignees.length})
            </h3>
            {taskAssignees.length === 0 ? (
              <p className="text-sm text-muted">Unassigned — open Edit to assign teammates.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {taskAssignees.map((a) => {
                  const p = profiles[a.user_id]
                  return (
                    <span key={a.id} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface2 py-1 pl-1 pr-3 text-xs font-medium text-ink">
                      <Avatar name={p?.full_name} email={p?.email} url={p?.avatar_url} size="xs" />
                      {p?.full_name || p?.email || 'Member'}
                    </span>
                  )
                })}
              </div>
            )}
          </section>

          {/* Attachments */}
          <section>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                <Paperclip className="h-3.5 w-3.5" /> Attachments ({files.length})
              </h3>
              <button
                type="button"
                className={btnGhost + ' !px-2.5 !py-1.5 text-xs'}
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? <Spinner className="h-3.5 w-3.5" /> : <Paperclip className="h-3.5 w-3.5" />}
                Upload
              </button>
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                onChange={(e) => onPickFile(e.target.files?.[0])}
                aria-label="Upload attachment"
              />
            </div>
            {files.length === 0 ? (
              <p className="text-sm text-muted">No files attached yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {files.map((f) => (
                  <li key={f.id} className="flex items-center gap-2 rounded-lg border border-line bg-surface2/60 px-2.5 py-1.5 text-sm">
                    <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-ink">{f.file_name}</p>
                      <p className="text-[11px] text-muted">
                        {formatBytes(f.file_size)} · {names[f.uploaded_by] || 'Member'}
                      </p>
                    </div>
                    <button type="button" onClick={() => download(f)} className="rounded p-1.5 text-muted hover:bg-surface3 hover:text-ink" aria-label={`Download ${f.file_name}`}>
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeFile(f)}
                      disabled={busy === 'file:' + f.id}
                      className="rounded p-1.5 text-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                      aria-label={`Remove ${f.file_name}`}
                    >
                      {busy === 'file:' + f.id ? <Spinner className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Comments */}
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
              <MessageSquare className="h-3.5 w-3.5" /> Comments ({comments.length})
            </h3>
            <div className="space-y-2.5">
              {comments.length === 0 ? (
                <p className="text-sm text-muted">No comments yet — start the discussion.</p>
              ) : (
                comments.map((c) => {
                  const p = profiles[c.author_id]
                  return (
                    <div key={c.id} className="flex gap-2.5">
                      <Avatar name={p?.full_name} email={p?.email} url={p?.avatar_url} size="sm" />
                      <div className="min-w-0 flex-1 rounded-xl border border-line bg-surface2/60 px-3 py-2">
                        <p className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold text-ink">{p?.full_name || p?.email || 'Member'}</span>
                          <span className="text-muted">{formatRelative(c.created_at)}</span>
                        </p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink">{c.body}</p>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
            <form onSubmit={submitComment} className="mt-3 flex items-end gap-2">
              <textarea
                value={comment}
                onChange={(e) => {
                  setComment(e.target.value)
                  data.setDraft(`comment:${task.id}`, e.target.value)
                }}
                placeholder="Write a comment…"
                aria-label="New comment"
                className={inputCls + ' min-h-10 flex-1 resize-y'}
                maxLength={5000}
                rows={1}
              />
              <button type="submit" className={btnGhost} disabled={busy === 'comment' || !comment.trim()} aria-label="Post comment">
                {busy === 'comment' ? <Spinner className="h-4 w-4" /> : <Send className="h-4 w-4" />}
              </button>
            </form>
          </section>

          {/* Activity */}
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
              <History className="h-3.5 w-3.5" /> Activity
            </h3>
            {activity.length === 0 ? (
              <p className="text-sm text-muted">No recorded activity yet.</p>
            ) : (
              <ol className="relative space-y-2.5 border-l border-line pl-4">
                {activity.map((a) => (
                  <li key={a.id} className="relative text-sm">
                    <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-accent" />
                    <p className="text-ink">{describeActivity(a, names)}</p>
                    <p className="text-[11px] text-muted">{formatRelative(a.created_at)}</p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          <button type="button" className={btnDanger} onClick={deleteTask} disabled={busy === 'delete'}>
            {busy === 'delete' ? <Spinner className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
            Delete task
          </button>
          <p className="truncate text-[11px] text-muted">
            {workspace?.name ? `${workspace.name} · ` : ''}
            Updated {formatRelative(task.updated_at)}
          </p>
        </div>
      </aside>

      <TaskModal open={editing} onClose={() => setEditing(false)} task={task} defaultProjectId={task.project_id} />
    </>
  )
}
