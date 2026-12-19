// Typed data-access layer. All mutations that involve multiple rows or
// privilege checks go through SECURITY DEFINER RPCs in Postgres; everything
// else relies on Row Level Security. Errors are thrown raw and normalized by
// callers through `errorMessage` / `authErrorMessage`.

import { supabase } from './supabase'
import { VersionConflictError, errorMessage } from './errors'
import type {
  Invitation,
  InvitationInfo,
  Notification,
  Profile,
  Project,
  Task,
  TaskActivity,
  TaskAttachment,
  TaskComment,
  TaskPriority,
  TaskStatus,
  Workspace,
  WorkspaceRole,
} from './types'

interface PostgrestResult<T> {
  data: T | null
  error: unknown
}

function unwrap<T>(res: PostgrestResult<T>): T {
  if (res.error) throw res.error
  return res.data as T
}

function unwrapVoid(res: { error: unknown }): void {
  if (res.error) throw res.error
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = args ? await supabase.rpc(fn, args) : await supabase.rpc(fn)
  if (error) throw error
  return data as T
}

function isConflict(err: unknown): boolean {
  const e = err as { code?: string; message?: string }
  return e?.code === '40001' || /VERSION_CONFLICT/i.test(e?.message ?? '')
}

// ---------------------------------------------------------------------------
// Profiles
// ---------------------------------------------------------------------------
export async function fetchProfile(userId: string): Promise<Profile | null> {
  const res = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
  return unwrap<Profile | null>(res)
}

export async function ensureProfile(userId: string, email: string): Promise<Profile> {
  try {
    await rpc<void>('ensure_profile', { p_uid: userId, p_email: email })
  } catch {
    /* RPC may be missing before migration; fall through to read */
  }
  const profile = await fetchProfile(userId)
  if (!profile) throw new Error('Could not load your profile. Make sure the FLEETX migration has been applied.')
  return profile
}

export interface ProfilePatch {
  full_name?: string
  avatar_url?: string | null
  theme?: 'light' | 'dark' | 'system'
  notification_prefs?: Record<string, boolean>
}

export async function updateProfile(userId: string, patch: ProfilePatch): Promise<Profile> {
  const res = await supabase.from('profiles').update(patch).eq('id', userId).select('*').single()
  return unwrap<Profile>(res)
}

export async function uploadAvatar(userId: string, file: File): Promise<string> {
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-60)
  const path = `${userId}/avatar-${Date.now()}-${safe}`
  const { error } = await supabase.storage.from('avatars').upload(path, file, {
    cacheControl: '3600',
    upsert: true,
    contentType: file.type || 'image/png',
  })
  if (error) throw error
  return supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl
}

// ---------------------------------------------------------------------------
// Workspaces & membership
// ---------------------------------------------------------------------------
export async function rpcCreateWorkspace(name: string, description: string | null): Promise<Workspace> {
  return rpc<Workspace>('create_workspace', { p_name: name, p_description: description })
}

export async function updateWorkspace(
  id: string,
  patch: { name?: string; description?: string | null },
): Promise<Workspace> {
  const res = await supabase.from('workspaces').update(patch).eq('id', id).select('*').single()
  return unwrap<Workspace>(res)
}

export async function rpcInviteMember(workspaceId: string, email: string, role: 'admin' | 'member'): Promise<Invitation> {
  return rpc<Invitation>('invite_member', { p_workspace_id: workspaceId, p_email: email, p_role: role })
}

export async function rpcRevokeInvitation(id: string): Promise<void> {
  await rpc<void>('revoke_invitation', { p_id: id })
}

export async function rpcUpdateMemberRole(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void> {
  await rpc<void>('update_member_role', { p_workspace_id: workspaceId, p_user_id: userId, p_role: role })
}

export async function rpcRemoveMember(workspaceId: string, userId: string): Promise<void> {
  await rpc<void>('remove_member', { p_workspace_id: workspaceId, p_user_id: userId })
}

export async function rpcGetInvitation(token: string): Promise<InvitationInfo | null> {
  return rpc<InvitationInfo | null>('get_invitation', { p_token: token })
}

export async function rpcAcceptInvitation(token: string): Promise<string> {
  return rpc<string>('accept_invitation', { p_token: token })
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------
export interface ProjectInput {
  name: string
  description?: string
  color?: string
  status?: 'active' | 'archived'
  start_date?: string | null
  due_date?: string | null
}

export async function createProject(workspaceId: string, userId: string, input: ProjectInput): Promise<Project> {
  const res = await supabase
    .from('projects')
    .insert({
      workspace_id: workspaceId,
      name: input.name.trim(),
      description: input.description?.trim() ?? '',
      color: input.color ?? '#6366f1',
      status: input.status ?? 'active',
      start_date: input.start_date || null,
      due_date: input.due_date || null,
      created_by: userId,
    })
    .select('*')
    .single()
  return unwrap<Project>(res)
}

export async function updateProject(id: string, patch: Partial<ProjectInput>): Promise<Project> {
  const res = await supabase.from('projects').update(patch).eq('id', id).select('*').single()
  return unwrap<Project>(res)
}

export async function deleteProject(id: string): Promise<void> {
  const res = await supabase.from('projects').delete().eq('id', id)
  unwrapVoid(res)
}

export async function addProjectMembers(
  projectId: string,
  workspaceId: string,
  userIds: string[],
  addedBy: string,
): Promise<void> {
  if (userIds.length === 0) return
  const res = await supabase
    .from('project_members')
    .upsert(
      userIds.map((user_id) => ({ project_id: projectId, workspace_id: workspaceId, user_id, added_by: addedBy })),
      { onConflict: 'project_id,user_id', ignoreDuplicates: true },
    )
  unwrapVoid(res)
}

export async function removeProjectMember(projectId: string, userId: string): Promise<void> {
  const res = await supabase.from('project_members').delete().eq('project_id', projectId).eq('user_id', userId)
  unwrapVoid(res)
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------
export interface TaskInput {
  title: string
  description?: string
  project_id?: string | null
  priority?: TaskPriority
  start_date?: string | null
  due_date?: string | null
  labels?: string[]
  progress?: number
}

export async function rpcCreateTask(
  workspaceId: string,
  input: TaskInput,
  assigneeIds: string[],
): Promise<Task> {
  return rpc<Task>('create_task', {
    p_workspace_id: workspaceId,
    p_title: input.title,
    p_description: input.description ?? '',
    p_project_id: input.project_id || null,
    p_priority: input.priority ?? 'medium',
    p_start_date: input.start_date || null,
    p_due_date: input.due_date || null,
    p_labels: input.labels ?? [],
    p_assignee_ids: assigneeIds,
  })
}

export async function rpcUpdateTaskFields(taskId: string, expectedVersion: number, input: TaskInput): Promise<Task> {
  try {
    return await rpc<Task>('update_task_fields', {
      p_task_id: taskId,
      p_expected_version: expectedVersion,
      p_title: input.title,
      p_description: input.description ?? '',
      p_project_id: input.project_id || null,
      p_priority: input.priority ?? 'medium',
      p_start_date: input.start_date || null,
      p_due_date: input.due_date || null,
      p_labels: input.labels ?? [],
      p_progress: typeof input.progress === 'number' ? input.progress : null,
    })
  } catch (err) {
    if (isConflict(err)) throw new VersionConflictError(errorMessage(err))
    throw err
  }
}

export async function rpcSetTaskAssignees(taskId: string, userIds: string[], expectedVersion?: number): Promise<Task> {
  try {
    return await rpc<Task>('set_task_assignees', {
      p_task_id: taskId,
      p_user_ids: userIds,
      p_expected_version: expectedVersion ?? null,
    })
  } catch (err) {
    if (isConflict(err)) throw new VersionConflictError(errorMessage(err))
    throw err
  }
}

export async function rpcUpdateTaskStatus(taskId: string, status: TaskStatus, expectedVersion?: number): Promise<Task> {
  try {
    return await rpc<Task>('update_task_status', {
      p_task_id: taskId,
      p_status: status,
      p_expected_version: expectedVersion ?? null,
    })
  } catch (err) {
    if (isConflict(err)) throw new VersionConflictError(errorMessage(err))
    throw err
  }
}

export async function rpcNotifyUpcomingDeadlines(): Promise<number> {
  try {
    return (await rpc<number>('notify_upcoming_deadlines')) ?? 0
  } catch {
    return 0
  }
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------
export async function addComment(taskId: string, workspaceId: string, authorId: string, body: string): Promise<TaskComment> {
  const res = await supabase
    .from('task_comments')
    .insert({ task_id: taskId, workspace_id: workspaceId, author_id: authorId, body: body.trim() })
    .select('*')
    .single()
  return unwrap<TaskComment>(res)
}

export async function updateComment(id: string, body: string): Promise<TaskComment> {
  const res = await supabase.from('task_comments').update({ body: body.trim() }).eq('id', id).select('*').single()
  return unwrap<TaskComment>(res)
}

export async function deleteComment(id: string): Promise<void> {
  const res = await supabase.from('task_comments').delete().eq('id', id)
  unwrapVoid(res)
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------
function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(-100) || 'file'
}

export async function uploadAttachment(
  task: Pick<Task, 'id' | 'workspace_id'>,
  file: File,
  uploaderId: string,
): Promise<TaskAttachment> {
  const path = `${task.workspace_id}/${task.id}/${crypto.randomUUID()}-${sanitizeFileName(file.name)}`
  const mime = file.type || 'application/octet-stream'
  const up = await supabase.storage.from('task-attachments').upload(path, file, {
    cacheControl: '3600',
    upsert: false,
    contentType: mime,
  })
  if (up.error) throw up.error

  const res = await supabase
    .from('task_attachments')
    .insert({
      task_id: task.id,
      workspace_id: task.workspace_id,
      storage_path: path,
      file_name: file.name.slice(0, 200),
      file_size: file.size,
      mime_type: mime,
      uploaded_by: uploaderId,
    })
    .select('*')
    .single()
  if (res.error) {
    // Roll back the orphaned object; ignore cleanup failure.
    await supabase.storage.from('task-attachments').remove([path]).catch(() => undefined)
    throw res.error
  }
  return res.data as TaskAttachment
}

export async function deleteAttachment(att: TaskAttachment): Promise<void> {
  const res = await supabase.from('task_attachments').delete().eq('id', att.id)
  unwrapVoid(res)
  try {
    await supabase.storage.from('task-attachments').remove([att.storage_path])
  } catch {
    /* row is gone; orphaned object is harmless */
  }
}

export async function signedAttachmentUrl(att: TaskAttachment): Promise<string> {
  const { data, error } = await supabase.storage.from('task-attachments').createSignedUrl(att.storage_path, 3600)
  if (error) throw error
  return data.signedUrl
}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------
export async function fetchTaskActivity(taskId: string): Promise<TaskActivity[]> {
  const res = await supabase.from('task_activity').select('*').eq('task_id', taskId).order('created_at', { ascending: false }).limit(100)
  return unwrap<TaskActivity[]>(res) ?? []
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
export async function fetchNotifications(userId: string): Promise<Notification[]> {
  const res = await supabase.from('notifications').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(100)
  return unwrap<Notification[]>(res) ?? []
}

export async function markNotificationRead(id: string): Promise<void> {
  const res = await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id)
  unwrapVoid(res)
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  const res = await supabase
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('user_id', userId)
    .is('read_at', null)
  unwrapVoid(res)
}

export async function deleteNotification(id: string): Promise<void> {
  const res = await supabase.from('notifications').delete().eq('id', id)
  unwrapVoid(res)
}
