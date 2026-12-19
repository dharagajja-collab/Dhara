// Projects page: create/edit/archive projects, manage project members,
// track progress from real task completion data.

import { useMemo, useState, type FormEvent } from 'react'
import { Archive, ArchiveRestore, FolderKanban, Plus, Users } from 'lucide-react'
import { useData } from '../contexts/DataContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { formatDate, projectStats } from '../lib/logic'
import { canCollaborate, canManageMembers } from '../lib/constants'
import type { Project } from '../lib/types'
import { Avatar, btnGhost, btnPrimary, Card, EmptyState, inputCls, Modal, PageHeader, ProgressBar } from '../components/ui'

const COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6']

export default function ProjectsPage() {
  const data = useData()
  const ws = useWorkspace()
  const auth = useAuth()
  const toast = useToast()

  const [modal, setModal] = useState<{ open: boolean; project: Project | null }>({ open: false, project: null })
  const [membersFor, setMembersFor] = useState<Project | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [form, setForm] = useState({ name: '', description: '', due_date: '', color: COLORS[0] })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [memberBusy, setMemberBusy] = useState<string | null>(null)

  const activeMembers = useMemo(() => ws.members.filter((m) => m.status === 'active'), [ws.members])
  const projects = useMemo(
    () => data.projects.filter((p) => (showArchived ? p.status === 'archived' : p.status === 'active')),
    [data.projects, showArchived],
  )
  const archivedCount = data.projects.filter((p) => p.status === 'archived').length

  const projectMemberIds = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const pm of data.projectMembers) {
      if (!map.has(pm.project_id)) map.set(pm.project_id, new Set())
      map.get(pm.project_id)!.add(pm.user_id)
    }
    return map
  }, [data.projectMembers])

  const openCreate = () => {
    setForm({ name: '', description: '', due_date: '', color: COLORS[Math.floor(Math.random() * COLORS.length)] })
    setError(null)
    setModal({ open: true, project: null })
  }

  const openEdit = (p: Project) => {
    setForm({ name: p.name, description: p.description ?? '', due_date: p.due_date ?? '', color: p.color })
    setError(null)
    setModal({ open: true, project: p })
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) {
      setError('Project name is required.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      if (modal.project) {
        await data.updateProject(modal.project.id, {
          name: form.name.trim(),
          description: form.description.trim() || null,
          due_date: form.due_date || null,
          color: form.color,
        })
        toast.success('Project updated')
      } else {
        await data.createProject({
          name: form.name.trim(),
          description: form.description.trim() || undefined,
          due_date: form.due_date || null,
          color: form.color,
        })
        toast.success('Project created')
      }
      setModal({ open: false, project: null })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save project')
    } finally {
      setSaving(false)
    }
  }

  const toggleArchive = async (p: Project) => {
    try {
      await data.updateProject(p.id, { status: p.status === 'active' ? 'archived' : 'active' })
      toast.success(p.status === 'active' ? 'Project archived' : 'Project restored')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update project')
    }
  }

  const toggleMember = async (project: Project, userId: string, add: boolean) => {
    setMemberBusy(userId)
    try {
      await data.toggleProjectMember(project.id, userId, add)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update project members')
    } finally {
      setMemberBusy(null)
    }
  }

  if (data.loading && !data.loaded) {
    return <div className="h-64 animate-pulse rounded-2xl bg-surface2" />
  }

  return (
    <div>
      <PageHeader
        title="Projects"
        subtitle="Group tasks into projects and track completion from real task data."
        actions={
          <>
            {archivedCount > 0 && (
              <button type="button" className={btnGhost} onClick={() => setShowArchived((v) => !v)}>
                <Archive className="h-4 w-4" /> {showArchived ? 'Active projects' : `Archived (${archivedCount})`}
              </button>
            )}
            {canCollaborate(ws.role) && (
              <button type="button" className={btnPrimary} onClick={openCreate}>
                <Plus className="h-4 w-4" /> New project
              </button>
            )}
          </>
        }
      />

      {projects.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-6 w-6" />}
          title={showArchived ? 'No archived projects' : 'No projects yet'}
          hint={showArchived ? 'Archive a project to see it here.' : 'Create your first project to organize tasks and track progress.'}
          action={
            !showArchived && canCollaborate(ws.role) ? (
              <button type="button" className={btnPrimary} onClick={openCreate}>
                <Plus className="h-4 w-4" /> Create a project
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {projects.map((p) => {
            const ps = projectStats(p.id, data.tasks)
            const ids = [...(projectMemberIds.get(p.id) ?? [])]
            return (
              <Card key={p.id} className="flex flex-col p-5">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: p.color }} />
                    <h2 className="truncate text-base font-bold text-ink">{p.name}</h2>
                  </div>
                  <span className="shrink-0 rounded-full bg-surface2 px-2 py-0.5 text-[11px] font-semibold text-muted">
                    {p.status === 'archived' ? 'Archived' : 'Active'}
                  </span>
                </div>
                <p className="mb-3 line-clamp-2 min-h-[2.5rem] text-sm text-muted">{p.description || 'No description'}</p>

                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-ink">{ps.completed}/{ps.total} tasks completed</span>
                  <span className="text-muted">{ps.percent}%</span>
                </div>
                <ProgressBar value={ps.percent} />
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
                  <span>{ps.open} open</span>
                  {ps.overdue > 0 && <span className="font-semibold text-rose-500">{ps.overdue} overdue</span>}
                  {p.due_date && <span>Due {formatDate(p.due_date, 'medium')}</span>}
                </div>

                <div className="mt-3 flex items-center gap-1.5">
                  {ids.slice(0, 5).map((uid) => {
                    const prof = ws.profiles[uid]
                    return <Avatar key={uid} size="xs" name={prof?.full_name} email={prof?.email} url={prof?.avatar_url} />
                  })}
                  {ids.length === 0 && <span className="text-[11px] text-muted">No project members yet</span>}
                  {ids.length > 5 && <span className="text-[11px] text-muted">+{ids.length - 5}</span>}
                </div>

                {canCollaborate(ws.role) && (
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
                    <button type="button" className={btnGhost} onClick={() => openEdit(p)}>Edit</button>
                    <button type="button" className={btnGhost} onClick={() => setMembersFor(p)}>
                      <Users className="h-3.5 w-3.5" /> Members
                    </button>
                    <button type="button" className={btnGhost} onClick={() => void toggleArchive(p)}>
                      {p.status === 'active' ? <Archive className="h-3.5 w-3.5" /> : <ArchiveRestore className="h-3.5 w-3.5" />}
                      {p.status === 'active' ? 'Archive' : 'Restore'}
                    </button>
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}

      <Modal open={modal.open} onClose={() => setModal({ open: false, project: null })} title={modal.project ? 'Edit project' : 'New project'}>
        <form onSubmit={submit} className="space-y-4">
          {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">{error}</div>}
          <div>
            <label htmlFor="proj-name" className="mb-1 block text-xs font-semibold text-muted">Name</label>
            <input id="proj-name" className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={80} required autoFocus />
          </div>
          <div>
            <label htmlFor="proj-desc" className="mb-1 block text-xs font-semibold text-muted">Description</label>
            <textarea id="proj-desc" className={inputCls} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="proj-due" className="mb-1 block text-xs font-semibold text-muted">Deadline</label>
              <input id="proj-due" type="date" className={inputCls} value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
            </div>
            <div>
              <span className="mb-1 block text-xs font-semibold text-muted">Color</span>
              <div className="flex flex-wrap gap-2">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Color ${c}`}
                    onClick={() => setForm({ ...form, color: c })}
                    className={`h-7 w-7 rounded-full ring-offset-2 ring-offset-surface transition ${form.color === c ? 'ring-2 ring-accent' : ''}`}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className={btnGhost} onClick={() => setModal({ open: false, project: null })}>Cancel</button>
            <button type="submit" className={btnPrimary} disabled={saving}>{saving ? 'Saving…' : modal.project ? 'Save changes' : 'Create project'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!membersFor} onClose={() => setMembersFor(null)} title={membersFor ? `Members · ${membersFor.name}` : 'Members'}>
        {membersFor && (
          <ul className="space-y-2">
            {activeMembers.map((m) => {
              const prof = ws.profiles[m.user_id]
              const included = projectMemberIds.get(membersFor.id)?.has(m.user_id) ?? false
              const canEdit = canCollaborate(ws.role)
              return (
                <li key={m.user_id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2">
                  <Avatar size="sm" name={prof?.full_name} email={prof?.email} url={prof?.avatar_url} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{prof?.full_name || prof?.email || 'Member'}{m.user_id === auth.user?.id ? ' (you)' : ''}</p>
                    <p className="truncate text-xs text-muted">{prof?.email}</p>
                  </div>
                  <label className="flex items-center gap-1.5 text-xs text-muted">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[var(--accent)]"
                      checked={included}
                      disabled={!canEdit || memberBusy === m.user_id}
                      onChange={(e) => void toggleMember(membersFor, m.user_id, e.target.checked)}
                    />
                    {included ? 'In project' : 'Add'}
                  </label>
                </li>
              )
            })}
          </ul>
        )}
        {!canManageMembers(ws.role) && (
          <p className="mt-3 text-xs text-muted">Any workspace member can add project members; workspace-wide member management needs an admin or owner.</p>
        )}
      </Modal>
    </div>
  )
}
