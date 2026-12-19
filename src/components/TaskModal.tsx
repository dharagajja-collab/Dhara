// Create / edit task dialog. Every active workspace member can create tasks
// and assign them to any active member of the same workspace.

import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useData } from '../contexts/DataContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useToast } from '../contexts/ToastContext'
import { errorMessage } from '../lib/errors'
import { labelsToInput, sanitizeLabels, todayISO } from '../lib/logic'
import { PRIORITY_META, TASK_PRIORITIES, type Task, type TaskPriority } from '../lib/types'
import { Avatar, ErrorBanner, Modal, Spinner, btnGhost, btnPrimary, inputCls } from './ui'

export function TaskModal({
  open,
  onClose,
  task = null,
  defaultProjectId = null,
}: {
  open: boolean
  onClose: () => void
  task?: Task | null
  defaultProjectId?: string | null
}) {
  const data = useData()
  const { members, profiles } = useWorkspace()
  const toast = useToast()

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [projectId, setProjectId] = useState<string>('')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [startDate, setStartDate] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [labelsInput, setLabelsInput] = useState('')
  const [progress, setProgress] = useState(0)
  const [assigneeIds, setAssigneeIds] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const activeMembers = useMemo(() => members.filter((m) => m.status === 'active'), [members])

  useEffect(() => {
    if (!open) return
    setError(null)
    if (task) {
      setTitle(task.title)
      setDescription(task.description ?? '')
      setProjectId(task.project_id ?? '')
      setPriority(task.priority)
      setStartDate(task.start_date ?? '')
      setDueDate(task.due_date ?? '')
      setLabelsInput(labelsToInput(task.labels ?? []))
      setProgress(task.progress ?? 0)
      setAssigneeIds(data.assignees.filter((a) => a.task_id === task.id).map((a) => a.user_id))
    } else {
      setTitle('')
      setDescription('')
      setProjectId(defaultProjectId ?? '')
      setPriority('medium')
      setStartDate(todayISO())
      setDueDate('')
      setLabelsInput('')
      setProgress(0)
      setAssigneeIds([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id, defaultProjectId])

  const toggleAssignee = (userId: string) => {
    setAssigneeIds((prev) => (prev.includes(userId) ? prev.filter((x) => x !== userId) : [...prev, userId]))
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const trimmed = title.trim()
    if (!trimmed) {
      setError('Please enter a task title.')
      return
    }
    if (startDate && dueDate && dueDate < startDate) {
      setError('Due date cannot be earlier than the start date.')
      return
    }
    setSaving(true)
    setError(null)
    const payload = {
      title: trimmed,
      description: description.trim(),
      project_id: projectId || null,
      priority,
      start_date: startDate || null,
      due_date: dueDate || null,
      labels: sanitizeLabels(labelsInput),
      progress: Math.max(0, Math.min(100, Number(progress) || 0)),
    }
    try {
      if (task) {
        await data.updateTaskFields(task.id, task.version, payload)
        await data.setTaskAssignees(task.id, assigneeIds)
        toast.success('Task updated')
      } else {
        await data.createTask(payload, assigneeIds)
        toast.success('Task created')
      }
      onClose()
    } catch (err) {
      const msg = errorMessage(err)
      setError(msg)
      toast.error(msg)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={task ? 'Edit task' : 'New task'} wide>
      <form id="task-form" onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />

        <div>
          <label htmlFor="task-title" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
            Title
          </label>
          <input
            id="task-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={inputCls}
            placeholder="What needs to be done?"
            maxLength={200}
            autoFocus
          />
        </div>

        <div>
          <label htmlFor="task-desc" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
            Description
          </label>
          <textarea
            id="task-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={inputCls + ' min-h-24 resize-y'}
            placeholder="Add context, acceptance criteria, links…"
            maxLength={8000}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="task-project" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
              Project
            </label>
            <select id="task-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={inputCls}>
              <option value="">No project</option>
              {data.projects
                .filter((p) => p.status === 'active' || p.id === task?.project_id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label htmlFor="task-priority" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
              Priority
            </label>
            <select
              id="task-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
              className={inputCls}
            >
              {TASK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_META[p].label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="task-start" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
              Start date
            </label>
            <input id="task-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="task-due" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
              Due date
            </label>
            <input id="task-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="task-labels" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
              Labels
            </label>
            <input
              id="task-labels"
              value={labelsInput}
              onChange={(e) => setLabelsInput(e.target.value)}
              className={inputCls}
              placeholder="design, backend, q4 (comma separated)"
            />
          </div>
          <div>
            <label htmlFor="task-progress" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
              Progress: {Math.max(0, Math.min(100, Number(progress) || 0))}%
            </label>
            <input
              id="task-progress"
              type="range"
              min={0}
              max={100}
              step={5}
              value={progress}
              onChange={(e) => setProgress(Number(e.target.value))}
              className="mt-2 w-full accent-[var(--fx-accent)]"
            />
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
            Assigned members ({assigneeIds.length})
          </p>
          {activeMembers.length === 0 ? (
            <p className="text-sm text-muted">No active members yet.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {activeMembers.map((m) => {
                const p = profiles[m.user_id]
                const selected = assigneeIds.includes(m.user_id)
                return (
                  <button
                    type="button"
                    key={m.user_id}
                    onClick={() => toggleAssignee(m.user_id)}
                    aria-pressed={selected}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                      selected
                        ? 'border-accent bg-accent/10 text-accent'
                        : 'border-line bg-surface text-muted hover:bg-surface2 hover:text-ink'
                    }`}
                  >
                    <Avatar name={p?.full_name} email={p?.email} url={p?.avatar_url} size="xs" />
                    {p?.full_name || p?.email || 'Member'}
                  </button>
                )
              })}
            </div>
          )}
          <p className="mt-1.5 text-[11px] text-muted">Any workspace member can assign tasks to any active teammate.</p>
        </div>
      </form>

      <div className="mt-5 flex justify-end gap-2 border-t border-line pt-4">
        <button type="button" className={btnGhost} onClick={onClose} disabled={saving}>
          Cancel
        </button>
        <button type="submit" form="task-form" className={btnPrimary} disabled={saving}>
          {saving ? <Spinner className="h-4 w-4" /> : null}
          {task ? 'Save changes' : 'Create task'}
        </button>
      </div>
    </Modal>
  )
}
