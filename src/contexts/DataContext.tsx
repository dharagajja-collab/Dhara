import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { useAuth } from './AuthContext'
import { useWorkspace } from './WorkspaceContext'
import { useToast } from './ToastContext'
import * as api from '../lib/api'
import { errorMessage, isOnlineError, isVersionConflict, VersionConflictError } from '../lib/errors'
import { resolveQueuedStatus, type QueuedOp } from '../lib/logic'
import { loadQueue, saveQueue, loadDraft, saveDraft, clearDraft } from '../lib/offline'
import type {
  AppNotification,
  NewTaskInput,
  Project,
  ProjectMember,
  Task,
  TaskActivity,
  TaskAssignee,
  TaskAttachment,
  TaskComment,
  TaskStatus,
  UpdateTaskInput,
} from '../lib/types'

type SocketState = 'disconnected' | 'connecting' | 'connected' | 'error'

interface DataApi {
  // state
  projects: Project[]
  projectMembers: ProjectMember[]
  tasks: Task[]
  assignees: TaskAssignee[]
  attachments: TaskAttachment[]
  comments: Record<string, TaskComment[]>
  activity: TaskActivity[]
  notifications: AppNotification[]
  loading: boolean
  loaded: boolean
  error: string | null
  online: boolean
  socket: SocketState
  queue: QueuedOp[]
  syncing: boolean
  refreshAll: () => Promise<void>
  // tasks
  createTask: (input: NewTaskInput, assigneeIds: string[]) => Promise<Task>
  updateTaskFields: (taskId: string, expectedVersion: number, input: UpdateTaskInput) => Promise<Task>
  setTaskAssignees: (taskId: string, userIds: string[], expectedVersion?: number) => Promise<void>
  moveTask: (taskId: string, status: TaskStatus) => Promise<{ status: TaskStatus; task?: Task }>
  deleteTask: (taskId: string) => Promise<void>
  showTask: (taskId: string) => Promise<Task | null>
  // comments / attachments / activity
  loadComments: (taskId: string) => Promise<void>
  addComment: (taskId: string, body: string) => Promise<TaskComment | null>
  addAttachment: (taskId: string, file: File) => Promise<void>
  removeAttachment: (attachment: TaskAttachment) => Promise<void>
  // projects
  createProject: (input: { name: string; description?: string; due_date?: string | null; color?: string }) => Promise<Project>
  updateProject: (projectId: string, patch: { name?: string; description?: string | null; due_date?: string | null; status?: 'active' | 'archived'; color?: string }) => Promise<Project>
  addProjectMembers: (projectId: string, userIds: string[]) => Promise<void>
  toggleProjectMember: (projectId: string, userId: string, add: boolean) => Promise<void>
  // notifications
  markNotificationRead: (id: string) => Promise<void>
  markAllNotificationsRead: () => Promise<void>
  // drafts
  getDraft: (key: string) => string | null
  setDraft: (key: string, value: string | null) => void
}

const DataCtx = createContext<DataApi | null>(null)

export function useData(): DataApi {
  const ctx = useContext(DataCtx)
  if (!ctx) throw new Error('useData must be used inside DataProvider')
  return ctx
}

function upsertById<T extends { id: string }>(list: T[], row: T): T[] {
  const idx = list.findIndex((x) => x.id === row.id)
  if (idx === -1) return [row, ...list]
  const next = list.slice()
  next[idx] = row
  return next
}

function sortByCreated<T extends { created_at: string }>(list: T[], dir: 'asc' | 'desc' = 'asc'): T[] {
  return list.sort((a, b) => (dir === 'asc' ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at)))
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return 'local-' + crypto.randomUUID()
  return 'local-' + Math.random().toString(36).slice(2)
}

interface TempTask {
  id: string
  input: NewTaskInput
  assigneeIds: string[]
  created_at: string
  clientId: string
}

export function DataProvider({ children }: { children: ReactNode }) {
  const { configured, user } = useAuth()
  const { currentWorkspaceId, members, workspace } = useWorkspace()
  const toast = useToast()

  const [projects, setProjects] = useState<Project[]>([])
  const [projectMembers, setProjectMembers] = useState<ProjectMember[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [assignees, setAssignees] = useState<TaskAssignee[]>([])
  const [attachments, setAttachments] = useState<TaskAttachment[]>([])
  const [comments, setComments] = useState<Record<string, TaskComment[]>>({})
  const [activity, setActivity] = useState<TaskActivity[]>([])
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  const [socket, setSocket] = useState<SocketState>('disconnected')
  const [queue, setQueue] = useState<QueuedOp[]>([])
  const [syncing, setSyncing] = useState(false)
  const [tempTasks, setTempTasks] = useState<TempTask[]>([])

  const tasksRef = useRef<Task[]>([])
  tasksRef.current = tasks
  const queueRef = useRef<QueuedOp[]>([])
  queueRef.current = queue
  const syncingRef = useRef(false)
  const subscribedOnceRef = useRef(false)
  const wsRef = useRef(currentWorkspaceId)
  wsRef.current = currentWorkspaceId
  const onlineRef = useRef(online)
  onlineRef.current = online

  // ------------------------------------------------------------------ local queue
  useEffect(() => {
    if (user) setQueue(loadQueue(user.id))
  }, [user])

  const persistQueue = useCallback(
    (next: QueuedOp[]) => {
      setQueue(next)
      queueRef.current = next
      if (user) saveQueue(user.id, next)
    },
    [user],
  )

  // ------------------------------------------------------------------ snapshot
  const refreshAll = useCallback(async () => {
    const wsId = currentWorkspaceId
    if (!configured || !user || !wsId) return
    setLoading(true)
    try {
      const [projRes, pmRes, taskRes, asgRes, attRes, actRes] = await Promise.all([
        supabase.from('projects').select('*').eq('workspace_id', wsId).order('created_at', { ascending: true }),
        supabase.from('project_members').select('*').eq('workspace_id', wsId),
        supabase.from('tasks').select('*').eq('workspace_id', wsId).order('updated_at', { ascending: false }).limit(2000),
        supabase.from('task_assignees').select('*').eq('workspace_id', wsId),
        supabase.from('task_attachments').select('*').eq('workspace_id', wsId).order('created_at', { ascending: false }),
        supabase.from('task_activity').select('*').eq('workspace_id', wsId).order('created_at', { ascending: false }).limit(400),
      ])
      const firstErr = projRes.error ?? pmRes.error ?? taskRes.error ?? asgRes.error ?? attRes.error ?? actRes.error
      if (firstErr) throw firstErr
      if (wsRef.current !== wsId) return
      setProjects((projRes.data as Project[]) ?? [])
      setProjectMembers(((pmRes.data as Omit<ProjectMember, 'id'>[]) ?? []).map((m) => ({ ...m, id: `${m.project_id}:${m.user_id}` })))
      const loadedTasks = (taskRes.data as Task[]) ?? []
      // Keep optimistic local status overrides for queued moves.
      setTasks((prev) => {
        const overrides = new Map<string, TaskStatus>()
        for (const op of queueRef.current) {
          if (op.kind === 'status') overrides.set(op.taskId, op.status)
        }
        if (overrides.size === 0) return loadedTasks
        const prevMap = new Map(prev.map((t) => [t.id, t]))
        return loadedTasks.map((t) => {
          const override = overrides.get(t.id)
          if (!override) return t
          const before = prevMap.get(t.id)
          return { ...t, status: override, updated_at: before?.updated_at ?? t.updated_at }
        })
      })
      setAssignees(((asgRes.data as Omit<TaskAssignee, 'id'>[]) ?? []).map((a) => ({ ...a, id: `${a.task_id}:${a.user_id}` })))
      setAttachments((attRes.data as TaskAttachment[]) ?? [])
      const act = (actRes.data as TaskActivity[]) ?? []
      setActivity((prev) => {
        // Merge with anything that arrived via realtime while the snapshot was in flight.
        const map = new Map<string, TaskActivity>()
        for (const a of act) map.set(a.id, a)
        for (const a of prev) if (!map.has(a.id)) map.set(a.id, a)
        return sortByCreated(Array.from(map.values()), 'desc').slice(0, 600)
      })
      setError(null)
      setLoaded(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [configured, currentWorkspaceId, user])

  // Load notifications for current user
  const refreshNotifications = useCallback(async () => {
    if (!configured || !user) return
    const { data, error: err } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(60)
    if (err) return
    setNotifications((data as AppNotification[]) ?? [])
  }, [configured, user])

  // Reset + reload when workspace changes
  useEffect(() => {
    subscribedOnceRef.current = false
    setSocket('disconnected')
    setProjects([])
    setProjectMembers([])
    setTasks([])
    setAssignees([])
    setAttachments([])
    setComments({})
    setActivity([])
    setTempTasks([])
    setLoaded(false)
    if (!currentWorkspaceId || !configured || !user) return
    // Remove queued ops referencing tasks that no longer belong to this workspace.
    const wsTaskIds = new Set<string>()
    setQueue((prev) => {
      const kept = prev // keep all; replay guards by workspace via RLS + existence checks
      void wsTaskIds
      return kept
    })
    void refreshAll()
  }, [currentWorkspaceId, configured, user, refreshAll])

  useEffect(() => {
    void refreshNotifications()
  }, [refreshNotifications])

  // ------------------------------------------------------------------ queue replay
  const replayQueue = useCallback(async () => {
    if (syncingRef.current || !configured || !user) return
    const pending = queueRef.current
    if (pending.length === 0) return
    // Don't replay moves for tasks outside the currently displayed workspace from here;
    // they are replayed anyway but only reflected when the workspace matches.
    syncingRef.current = true
    setSyncing(true)
    let remaining = pending.slice()
    let changed = false
    const conflicts: string[] = []
    try {
      for (let i = 0; i < pending.length; i++) {
        const op = pending[i]
        try {
          if (op.kind === 'create_task') {
            let created = await api.fetchTask(op.taskId)
            if (!created) {
              created = await api.rpcCreateTask({
                workspace_id: op.workspaceId,
                title: op.input.title,
                description: op.input.description ?? '',
                project_id: op.input.project_id ?? null,
                priority: op.input.priority ?? 'medium',
                start_date: op.input.start_date || null,
                due_date: op.input.due_date || null,
                labels: op.input.labels ?? [],
                assignee_ids: op.assigneeIds,
              })
            }
            const real = created
            setTempTasks((prev) => prev.filter((t) => t.id !== op.taskId))
            if (wsRef.current === real.workspace_id) {
              setTasks((prev) => (prev.some((t) => t.id === real.id) ? upsertById(prev, real) : [real, ...prev]))
            }
            // Re-point queued follow-ups (comments / status moves) at the real task id.
            for (let j = i + 1; j < pending.length; j++) {
              const later = pending[j]
              if (later.kind !== 'create_task' && later.taskId === op.taskId) {
                pending[j] = { ...later, taskId: real.id } as QueuedOp
                const idx = remaining.findIndex((x) => x.id === later.id)
                if (idx >= 0) remaining[idx] = pending[j]
              }
            }
            remaining = remaining.filter((x) => x.id !== op.id)
            changed = true
            continue
          }
          if (op.kind === 'status') {
            const server = await api.fetchTask(op.taskId)
            if (!server) {
              remaining = remaining.filter((x) => x.id !== op.id)
              changed = true
              continue
            }
            const decision = resolveQueuedStatus(server, op.status, op.baseVersion)
            if (decision.action === 'skip') {
              remaining = remaining.filter((x) => x.id !== op.id)
              changed = true
              continue
            }
            if (decision.action === 'conflict') {
              conflicts.push(server.title)
              remaining = remaining.filter((x) => x.id !== op.id)
              changed = true
              continue
            }
            const updated = await api.rpcUpdateTaskStatus(op.taskId, op.status, server.version)
            remaining = remaining.filter((x) => x.id !== op.id)
            changed = true
            if (wsRef.current === updated.workspace_id) {
              setTasks((prev) => (prev.some((t) => t.id === updated.id) ? upsertById(prev, updated) : prev))
            }
          } else if (op.kind === 'comment') {
            const exists = await api.fetchCommentById(op.clientId)
            if (!exists) {
              const task = await api.fetchTask(op.taskId)
              if (task) {
                const row = await api.addComment(op.taskId, op.body, op.clientId)
                if (wsRef.current === row.workspace_id) {
                  setComments((prev) => {
                    const list = prev[op.taskId] ?? []
                    if (list.some((c) => c.id === row.id || c.client_id === op.clientId)) return prev
                    return { ...prev, [op.taskId]: sortByCreated([...list, row]) }
                  })
                }
              }
            }
            remaining = remaining.filter((x) => x.id !== op.id)
            changed = true
          }
        } catch (err) {
          if (isVersionConflict(err)) {
            // Someone else changed the task in between: keep latest server state.
            const latest = await api.fetchTask(op.taskId).catch(() => null)
            conflicts.push(latest?.title ?? 'Task')
            remaining = remaining.filter((x) => x.id !== op.id)
            changed = true
            continue
          }
          if (isOnlineError(err)) {
            // Still offline: stop replaying, keep this and the rest queued.
            remaining = remaining.slice(remaining.findIndex((x) => x.id === op.id))
            changed = true
            break
          }
          // Non-retryable (permission/data error): drop the op and tell the user.
          remaining = remaining.filter((x) => x.id !== op.id)
          changed = true
          toast.error(`Could not sync a queued change: ${errorMessage(err)}`)
        }
      }
      if (changed) persistQueue(remaining)
      if (conflicts.length > 0) {
        toast.info(
          `“${conflicts[0]}” was updated by someone else while you were offline — your queued move was discarded and the latest version is shown.`,
        )
      }
    } finally {
      syncingRef.current = false
      setSyncing(false)
    }
  }, [configured, user, persistQueue, toast])

  // Replay on reconnect / mount when online
  useEffect(() => {
    if (online && configured && user && queueRef.current.length > 0) void replayQueue()
  }, [online, configured, user, replayQueue])

  // ------------------------------------------------------------------ online listeners
  useEffect(() => {
    const goOnline = () => {
      setOnline(true)
      void refreshAll()
      void refreshNotifications()
    }
    const goOffline = () => setOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [refreshAll, refreshNotifications])

  // ------------------------------------------------------------------ realtime: workspace data
  useEffect(() => {
    const wsId = currentWorkspaceId
    if (!configured || !user || !wsId) return

    const channel = supabase
      .channel(`fleetx-data:${wsId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `workspace_id=eq.${wsId}` }, (payload: RealtimePostgresChangesPayload<Task>) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<Task>
          setTasks((prev) => prev.filter((t) => t.id !== old.id))
          setAssignees((prev) => prev.filter((a) => a.task_id !== old.id))
          setComments((prev) => {
            if (!old.id || !(old.id in prev)) return prev
            const next = { ...prev }
            delete next[old.id]
            return next
          })
          return
        }
        const row = payload.new as Task
        setTasks((prev) => {
          const existing = prev.find((t) => t.id === row.id)
          if (existing && existing.version > row.version) return prev
          return existing ? prev.map((t) => (t.id === row.id ? row : t)) : [row, ...prev]
        })
        // A real server event supersedes any queued offline move for that task.
        if (payload.eventType === 'UPDATE' && queueRef.current.some((op) => op.kind === 'status' && op.taskId === row.id)) {
          const nextQueue = queueRef.current.filter((op) => !(op.kind === 'status' && op.taskId === row.id))
          persistQueue(nextQueue)
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_assignees', filter: `workspace_id=eq.${wsId}` }, (payload: RealtimePostgresChangesPayload<TaskAssignee>) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<TaskAssignee>
          setAssignees((prev) => prev.filter((a) => a.id !== old.id))
          return
        }
        const row = payload.new as Omit<TaskAssignee, 'id'>
        const withId = { ...row, id: `${row.task_id}:${row.user_id}` }
        setAssignees((prev) => (prev.some((a) => a.id === withId.id) ? prev.map((a) => (a.id === withId.id ? withId : a)) : [...prev, withId]))
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_comments', filter: `workspace_id=eq.${wsId}` }, (payload: RealtimePostgresChangesPayload<TaskComment>) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<TaskComment>
          if (!old.task_id) return
          setComments((prev) => {
            const list = prev[old.task_id as string]
            if (!list) return prev
            return { ...prev, [old.task_id as string]: list.filter((c) => c.id !== old.id) }
          })
          return
        }
        const row = payload.new as TaskComment
        setComments((prev) => {
          const list = prev[row.task_id]
          if (!list) return prev // task thread not opened yet; fetched on open
          if (list.some((c) => c.id === row.id)) return prev
          return { ...prev, [row.task_id]: sortByCreated([...list.filter((c) => c.client_id !== row.client_id || c.id === row.id), row]) }
        })
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_attachments', filter: `workspace_id=eq.${wsId}` }, (payload: RealtimePostgresChangesPayload<TaskAttachment>) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<TaskAttachment>
          setAttachments((prev) => prev.filter((a) => a.id !== old.id))
          return
        }
        const row = payload.new as TaskAttachment
        setAttachments((prev) => (prev.some((a) => a.id === row.id) ? prev.map((a) => (a.id === row.id ? row : a)) : [row, ...prev]))
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'task_activity', filter: `workspace_id=eq.${wsId}` }, (payload: RealtimePostgresChangesPayload<TaskActivity>) => {
        const row = payload.new as TaskActivity
        setActivity((prev) => (prev.some((a) => a.id === row.id) ? prev : [row, ...prev].slice(0, 600)))
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'projects', filter: `workspace_id=eq.${wsId}` }, (payload: RealtimePostgresChangesPayload<Project>) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<Project>
          setProjects((prev) => prev.filter((p) => p.id !== old.id))
          return
        }
        const row = payload.new as Project
        setProjects((prev) => (prev.some((p) => p.id === row.id) ? prev.map((p) => (p.id === row.id ? row : p)) : [...prev, row]))
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'project_members', filter: `workspace_id=eq.${wsId}` }, (payload: RealtimePostgresChangesPayload<ProjectMember>) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<ProjectMember>
          setProjectMembers((prev) => prev.filter((m) => m.id !== old.id))
          return
        }
        const row = payload.new as Omit<ProjectMember, 'id'>
        const withId = { ...row, id: `${row.project_id}:${row.user_id}` }
        setProjectMembers((prev) => (prev.some((m) => m.id === withId.id) ? prev.map((m) => (m.id === withId.id ? withId : m)) : [...prev, withId]))
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setSocket('connected')
          // After a reconnect we re-fetch the snapshot to catch anything missed.
          if (subscribedOnceRef.current) {
            void refreshAll()
          }
          subscribedOnceRef.current = true
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setSocket('error')
        } else if (status === 'CLOSED') {
          setSocket('disconnected')
        }
      })

    return () => {
      void supabase.removeChannel(channel)
      setSocket('disconnected')
    }
  }, [currentWorkspaceId, configured, user, refreshAll, persistQueue])

  // ------------------------------------------------------------------ realtime: notifications
  useEffect(() => {
    if (!configured || !user) return
    const channel = supabase
      .channel(`fleetx-notif:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, (payload: RealtimePostgresChangesPayload<AppNotification>) => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as Partial<AppNotification>
          setNotifications((prev) => prev.filter((n) => n.id !== old.id))
          return
        }
        const row = payload.new as AppNotification
        setNotifications((prev) => (prev.some((n) => n.id === row.id) ? prev.map((n) => (n.id === row.id ? row : n)) : [row, ...prev].slice(0, 80)))
      })
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [configured, user])

  // ------------------------------------------------------------------ task mutations
  const mergeTaskRow = useCallback((row: Task) => {
    if (wsRef.current !== row.workspace_id) return
    setTasks((prev) => (prev.some((t) => t.id === row.id) ? upsertById(prev, row) : [row, ...prev]))
  }, [])

  const showTask = useCallback(async (taskId: string) => {
    try {
      const t = await api.fetchTask(taskId)
      if (t) mergeTaskRow(t)
      return t
    } catch {
      return null
    }
  }, [mergeTaskRow])

  const createTask = useCallback(
    async (input: NewTaskInput, assigneeIds: string[]): Promise<Task> => {
      const wsId = currentWorkspaceId
      if (!wsId) throw new Error('No workspace selected')
      if (!onlineRef.current) {
        // Offline: optimistic temp task + queue entry for replay on reconnect.
        const id = newId()
        const clientId = id
        const now = new Date().toISOString()
        const temp: Task = {
          id,
          workspace_id: wsId,
          project_id: input.project_id ?? null,
          title: input.title.trim(),
          description: input.description ?? '',
          priority: input.priority ?? 'medium',
          status: 'todo',
          start_date: input.start_date || null,
          due_date: input.due_date || null,
          labels: input.labels ?? [],
          progress: 0,
          created_by: user!.id,
          completed_at: null,
          completed_by: null,
          updated_by: null,
          version: 0,
          created_at: now,
          updated_at: now,
        }
        setTempTasks((prev) => [...prev, { id, input, assigneeIds: assigneeIds.filter((x) => x !== '__temp__'), created_at: now, clientId }])
        persistQueue([
          ...queueRef.current,
          { id: clientId, kind: 'create_task', taskId: id, workspaceId: wsId, input, assigneeIds: assigneeIds.filter((x) => x !== '__temp__'), createdAt: now },
        ])
        toast.info('You are offline — the task is saved as a draft and will be created when you reconnect.')
        return temp
      }
      const row = await api.rpcCreateTask({
        workspace_id: wsId,
        title: input.title,
        description: input.description ?? '',
        project_id: input.project_id ?? null,
        priority: input.priority ?? 'medium',
        start_date: input.start_date || null,
        due_date: input.due_date || null,
        labels: input.labels ?? [],
        assignee_ids: assigneeIds,
      })
      mergeTaskRow(row)
      try {
        const rows = await api.fetchTaskAssignees(row.id)
        setAssignees((prev) => {
          const rest = prev.filter((a) => a.task_id !== row.id)
          return [...rest, ...rows]
        })
      } catch {
        /* realtime will deliver assignees */
      }
      return row
    },
    [currentWorkspaceId, user, persistQueue, mergeTaskRow, toast],
  )

  const updateTaskFields = useCallback(
    async (taskId: string, expectedVersion: number, input: UpdateTaskInput): Promise<Task> => {
      try {
        const row = await api.rpcUpdateTaskFields(taskId, expectedVersion, input)
        mergeTaskRow(row)
        return row
      } catch (err) {
        if (isVersionConflict(err)) {
          const latest = await api.fetchTask(taskId).catch(() => null)
          if (latest) mergeTaskRow(latest)
          throw new VersionConflictError(latest ? `“${latest.title}” was updated by someone else. Loaded the latest version.` : undefined)
        }
        throw err
      }
    },
    [mergeTaskRow],
  )

  const setTaskAssignees = useCallback(
    async (taskId: string, userIds: string[], expectedVersion?: number) => {
      const current = tasksRef.current.find((t) => t.id === taskId)
      const version = expectedVersion ?? current?.version
      if (version === undefined) throw new Error('Task not found')
      try {
        const row = await api.rpcSetTaskAssignees(taskId, userIds, version)
        mergeTaskRow(row)
        const rows = await api.fetchTaskAssignees(taskId)
        setAssignees((prev) => [...prev.filter((a) => a.task_id !== taskId), ...rows])
      } catch (err) {
        if (isVersionConflict(err)) {
          const latest = await api.fetchTask(taskId).catch(() => null)
          if (latest) mergeTaskRow(latest)
          throw new VersionConflictError(latest ? `“${latest.title}” was updated by someone else. Loaded the latest version.` : undefined)
        }
        throw err
      }
    },
    [mergeTaskRow],
  )

  const moveTask = useCallback(
    async (taskId: string, status: TaskStatus) => {
      const task = tasksRef.current.find((t) => t.id === taskId) ?? tempTasks.find((t) => t.id === taskId)?.input
      if (!task) throw new Error('Task not found')
      if (!onlineRef.current) {
        // Optimistic status + queued op, resolved against the server on reconnect.
        const current = tasksRef.current.find((t) => t.id === taskId)
        if (current) setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status, updated_at: new Date().toISOString() } : t)))
        const nextQueue = queueRef.current.filter((op) => !(op.kind === 'status' && op.taskId === taskId))
        nextQueue.push({
          id: newId(),
          kind: 'status',
          taskId,
          status,
          baseVersion: current?.version ?? 0,
          title: current?.title ?? 'Task',
          createdAt: new Date().toISOString(),
        })
        persistQueue(nextQueue)
        toast.info('You are offline — this status change will be synced when you reconnect.')
        return { status }
      }
      const current = tasksRef.current.find((t) => t.id === taskId)
      if (!current) throw new Error('Task not found')
      const prevTask = current
      // Optimistic local update for instant feedback.
      setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status, updated_at: new Date().toISOString() } : t)))
      try {
        const row = await api.rpcUpdateTaskStatus(taskId, status, current.version)
        mergeTaskRow(row)
        return { status: row.status, task: row }
      } catch (err) {
        if (isVersionConflict(err)) {
          const latest = await api.fetchTask(taskId).catch(() => null)
          if (latest) mergeTaskRow(latest)
          else setTasks((prev) => prev.map((t) => (t.id === taskId ? prevTask : t)))
          throw new VersionConflictError(latest ? `“${latest.title}” was updated by someone else. Loaded the latest version.` : undefined)
        }
        // Restore on other errors
        setTasks((prev) => prev.map((t) => (t.id === taskId ? prevTask : t)))
        throw err
      }
    },
    [mergeTaskRow, persistQueue, tempTasks, toast],
  )

  const deleteTask = useCallback(async (taskId: string) => {
    if (taskId.startsWith('local-')) {
      // Un-synced offline draft: remove from temp tasks + queue.
      setTempTasks((prev) => prev.filter((t) => t.id !== taskId))
      persistQueue(queueRef.current.filter((op) => op.taskId !== taskId))
      return
    }
    await api.deleteTask(taskId)
    setTasks((prev) => prev.filter((t) => t.id !== taskId))
    setAssignees((prev) => prev.filter((a) => a.task_id !== taskId))
    setAttachments((prev) => prev.filter((a) => a.task_id !== taskId))
  }, [persistQueue])

  // ------------------------------------------------------------------ comments & attachments
  const loadComments = useCallback(async (taskId: string) => {
    const rows = await api.fetchComments(taskId)
    setComments((prev) => ({ ...prev, [taskId]: sortByCreated(rows) }))
  }, [])

  const addComment = useCallback(
    async (taskId: string, body: string): Promise<TaskComment | null> => {
      const trimmed = body.trim()
      if (!trimmed) return null
      if (!onlineRef.current) {
        const clientId = newId()
        const now = new Date().toISOString()
        persistQueue([...queueRef.current, { id: clientId, kind: 'comment', taskId, body: trimmed, clientId, createdAt: now }])
        toast.info('You are offline — your comment is queued and will be posted when you reconnect.')
        return null
      }
      const row = await api.addComment(taskId, trimmed)
      setComments((prev) => {
        const list = prev[taskId] ?? []
        if (list.some((c) => c.id === row.id)) return prev
        return { ...prev, [taskId]: sortByCreated([...list, row]) }
      })
      return row
    },
    [persistQueue, toast],
  )

  const addAttachment = useCallback(
    async (taskId: string, file: File) => {
      const task = tasksRef.current.find((t) => t.id === taskId)
      const wsId = task?.workspace_id ?? currentWorkspaceId
      if (!wsId) throw new Error('Task not found')
      if (!onlineRef.current) throw new Error('Attachments need a connection — connect to the internet and try again.')
      const row = await api.uploadAttachment(wsId, taskId, file, user!.id)
      setAttachments((prev) => (prev.some((a) => a.id === row.id) ? prev : [row, ...prev]))
      return
    },
    [currentWorkspaceId, user],
  )

  const removeAttachment = useCallback(async (attachment: TaskAttachment) => {
    await api.deleteAttachment(attachment)
    setAttachments((prev) => prev.filter((a) => a.id !== attachment.id))
  }, [])

  // ------------------------------------------------------------------ projects
  const createProject = useCallback(
    async (input: { name: string; description?: string; due_date?: string | null; color?: string }) => {
      if (!currentWorkspaceId) throw new Error('No workspace selected')
      const row = await api.createProject({ workspace_id: currentWorkspaceId, ...input })
      setProjects((prev) => (prev.some((p) => p.id === row.id) ? prev : [...prev, row]))
      return row
    },
    [currentWorkspaceId],
  )

  const updateProject = useCallback(
    async (projectId: string, patch: { name?: string; description?: string | null; due_date?: string | null; status?: 'active' | 'archived'; color?: string }) => {
      const row = await api.updateProject(projectId, patch)
      setProjects((prev) => (prev.some((p) => p.id === row.id) ? prev.map((p) => (p.id === row.id ? row : p)) : [...prev, row]))
      return row
    },
    [],
  )

  const addProjectMembers = useCallback(async (projectId: string, userIds: string[]) => {
    if (!currentWorkspaceId || userIds.length === 0) return
    const rows = await api.addProjectMembers(currentWorkspaceId, projectId, userIds)
    setProjectMembers((prev) => {
      const existing = new Set(prev.map((m) => `${m.project_id}:${m.user_id}`))
      const extra = rows.filter((r) => !existing.has(`${r.project_id}:${r.user_id}`))
      return [...prev, ...extra]
    })
  }, [currentWorkspaceId])

  const toggleProjectMember = useCallback(async (projectId: string, userId: string, add: boolean) => {
    if (!currentWorkspaceId) throw new Error('No workspace selected')
    if (add) {
      await api.addProjectMembers(currentWorkspaceId, projectId, [userId])
      setProjectMembers((prev) =>
        prev.some((m) => m.project_id === projectId && m.user_id === userId)
          ? prev
          : [...prev, { id: `${projectId}:${userId}`, project_id: projectId, workspace_id: currentWorkspaceId, user_id: userId, added_by: user!.id, created_at: new Date().toISOString() } as ProjectMember],
      )
    } else {
      await api.removeProjectMember(projectId, userId)
      setProjectMembers((prev) => prev.filter((m) => !(m.project_id === projectId && m.user_id === userId)))
    }
  }, [currentWorkspaceId, user])

  // ------------------------------------------------------------------ notifications
  const markNotificationRead = useCallback(async (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read_at: n.read_at ?? new Date().toISOString() } : n)))
    await api.markNotificationRead(id)
  }, [])

  const markAllNotificationsRead = useCallback(async () => {
    if (!user) return
    const now = new Date().toISOString()
    setNotifications((prev) => prev.map((n) => (n.read_at ? n : { ...n, read_at: now })))
    await api.markAllNotificationsRead(user.id)
  }, [user])

  // ------------------------------------------------------------------ drafts
  const getDraft = useCallback(
    (key: string) => {
      if (!user) return null
      return loadDraft(user.id, key)
    },
    [user],
  )
  const setDraft = useCallback(
    (key: string, value: string | null) => {
      if (!user) return
      if (value === null) clearDraft(user.id, key)
      else saveDraft(user.id, key, value)
    },
    [user],
  )

  // Cleanup temp tasks when a matching real task arrives with same title (best effort after replay).
  useEffect(() => {
    if (tempTasks.length === 0 || !online) return
    // Replay happens first; temp tasks are removed when queue op completes. If queue no longer holds the op, drop temp.
    const ids = new Set(queueRef.current.map((op) => op.taskId))
    setTempTasks((prev) => prev.filter((t) => ids.has(t.id)))
  }, [queue, tempTasks.length, online])

  // Visible tasks = server tasks (with optimistic overlay already applied) + offline-created temp tasks.
  const visibleTasks = useMemo<Task[]>(() => {
    if (tempTasks.length === 0) return tasks
    const temps: Task[] = tempTasks.map((tt) => {
      const now = new Date().toISOString()
      return {
        id: tt.id,
        workspace_id: currentWorkspaceId ?? '',
        project_id: tt.input.project_id ?? null,
        title: tt.input.title.trim(),
        description: tt.input.description ?? '',
        priority: tt.input.priority ?? 'medium',
        status: 'todo',
        start_date: tt.input.start_date || null,
        due_date: tt.input.due_date || null,
        labels: tt.input.labels ?? [],
        progress: 0,
        created_by: user?.id ?? '',
        completed_at: null,
        completed_by: null,
        updated_by: null,
        version: 0,
        created_at: now,
        updated_at: now,
      }
    })
    return [...temps, ...tasks.filter((t) => !tempTasks.some((tt) => tt.id === t.id))]
  }, [tasks, tempTasks, currentWorkspaceId, user?.id])

  // Visible assignees include temp assignments for offline tasks.
  const visibleAssignees = useMemo<TaskAssignee[]>(() => {
    if (tempTasks.length === 0) return assignees
    const extras: TaskAssignee[] = []
    for (const tt of tempTasks) {
      for (const uid of tt.assigneeIds) {
        extras.push({
          id: `${tt.id}:${uid}`,
          workspace_id: currentWorkspaceId ?? '',
          task_id: tt.id,
          user_id: uid,
          assigned_by: user?.id ?? '',
          created_at: tt.created_at,
        })
      }
    }
    return [...assignees, ...extras]
  }, [assignees, tempTasks, currentWorkspaceId, user?.id])

  // Keep workspace title fresh in tabs
  useEffect(() => {
    document.title = workspace ? `${workspace.name} · FLEETX` : 'FLEETX — Team task management'
  }, [workspace])

  // Avoid unused-var warnings while keeping members referenced for future use
  void members

  const value = useMemo<DataApi>(
    () => ({
      projects,
      projectMembers,
      tasks: visibleTasks,
      assignees: visibleAssignees,
      attachments,
      comments,
      activity,
      notifications,
      loading,
      loaded,
      error,
      online,
      socket,
      queue,
      syncing,
      refreshAll,
      createTask,
      updateTaskFields,
      setTaskAssignees,
      moveTask,
      deleteTask,
      showTask,
      loadComments,
      addComment,
      addAttachment,
      removeAttachment,
      createProject,
      updateProject,
      addProjectMembers,
      toggleProjectMember,
      markNotificationRead,
      markAllNotificationsRead,
      getDraft,
      setDraft,
    }),
    [
      projects,
      projectMembers,
      visibleTasks,
      visibleAssignees,
      attachments,
      comments,
      activity,
      notifications,
      loading,
      loaded,
      error,
      online,
      socket,
      queue,
      syncing,
      refreshAll,
      createTask,
      updateTaskFields,
      setTaskAssignees,
      moveTask,
      deleteTask,
      showTask,
      loadComments,
      addComment,
      addAttachment,
      removeAttachment,
      createProject,
      updateProject,
      addProjectMembers,
      toggleProjectMember,
      markNotificationRead,
      markAllNotificationsRead,
      getDraft,
      setDraft,
    ],
  )

  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>
}
