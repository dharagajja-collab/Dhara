// Shared domain types and display metadata for FLEETX.

export const TASK_STATUSES = ['todo', 'in_progress', 'in_review', 'completed', 'on_hold'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
export type TaskPriority = (typeof TASK_PRIORITIES)[number]

export const WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number]

export type NotificationType =
  | 'task_assigned'
  | 'task_reassigned'
  | 'task_comment'
  | 'task_completed'
  | 'deadline_soon'
  | 'workspace_invite'
  | 'invitation_accepted'
  | 'added_to_project'

export type ActivityAction =
  | 'created'
  | 'updated'
  | 'status_changed'
  | 'priority_changed'
  | 'due_date_changed'
  | 'assigned'
  | 'unassigned'
  | 'commented'
  | 'attachment_added'
  | 'attachment_removed'

export interface Profile {
  id: string
  email: string
  full_name: string
  avatar_url: string | null
  theme: 'light' | 'dark' | 'system'
  notification_prefs: Record<string, boolean>
  created_at: string
  updated_at: string
}

export interface Workspace {
  id: string
  name: string
  slug: string
  description: string | null
  created_by: string
  version: number
  created_at: string
  updated_at: string
}

export interface WorkspaceMember {
  id: string
  workspace_id: string
  user_id: string
  role: WorkspaceRole
  status: 'active' | 'removed'
  joined_at: string
}

export interface Invitation {
  id: string
  workspace_id: string
  email: string
  role: 'admin' | 'member'
  token: string
  invited_by: string
  status: 'pending' | 'accepted' | 'revoked' | 'expired'
  expires_at: string
  accepted_by: string | null
  accepted_at: string | null
  created_at: string
}

export interface InvitationInfo {
  id: string
  workspace_id: string
  workspace_name: string
  workspace_description: string | null
  role: 'admin' | 'member'
  email: string
  status: 'pending' | 'accepted' | 'revoked' | 'expired'
  expires_at: string
  invited_by_name: string
  member_count: number
}

export interface Project {
  id: string
  workspace_id: string
  name: string
  description: string
  color: string
  status: 'active' | 'archived'
  start_date: string | null
  due_date: string | null
  created_by: string
  version: number
  created_at: string
  updated_at: string
}

export interface ProjectMember {
  id: string
  project_id: string
  workspace_id: string
  user_id: string
  added_by: string | null
  created_at: string
}

export interface Task {
  id: string
  workspace_id: string
  project_id: string | null
  title: string
  description: string
  status: TaskStatus
  priority: TaskPriority
  progress: number
  start_date: string | null
  due_date: string | null
  completed_at: string | null
  completed_by?: string | null
  labels: string[]
  created_by: string
  updated_by: string | null
  version: number
  created_at: string
  updated_at: string
}

export interface TaskAssignee {
  id: string
  task_id: string
  workspace_id: string
  user_id: string
  assigned_by: string | null
  created_at: string
}

export interface TaskComment {
  id: string
  task_id: string
  workspace_id: string
  author_id: string
  body: string
  client_id?: string | null
  edited: boolean
  created_at: string
  updated_at: string
}

export interface NewTaskInput {
  title: string
  description?: string
  project_id?: string | null
  priority?: TaskPriority
  start_date?: string | null
  due_date?: string | null
  labels?: string[]
  progress?: number
}

export interface UpdateTaskInput {
  title?: string
  description?: string
  project_id?: string | null
  priority?: TaskPriority
  start_date?: string | null
  due_date?: string | null
  labels?: string[]
  progress?: number
}

export interface TaskAttachment {
  id: string
  task_id: string
  workspace_id: string
  storage_path: string
  file_name: string
  file_size: number
  mime_type: string
  uploaded_by: string
  created_at: string
}

export interface TaskActivity {
  id: string
  task_id: string
  workspace_id: string
  actor_id: string | null
  action: ActivityAction
  details: Record<string, unknown>
  created_at: string
}

export interface AppNotification {
  id: string
  user_id: string
  workspace_id: string | null
  task_id: string | null
  type: NotificationType
  title: string
  body: string
  data: Record<string, unknown>
  read_at: string | null
  created_at: string
}

export type Notification = AppNotification

export interface StatusMeta {
  label: string
  dot: string
  chip: string
  columnTop: string
  columnBg: string
  bar: string
  chart: string
}

export const STATUS_META: Record<TaskStatus, StatusMeta> = {
  todo: {
    label: 'To Do',
    dot: 'bg-slate-400',
    chip: 'bg-slate-100 text-slate-700 dark:bg-slate-700/50 dark:text-slate-200',
    columnTop: 'border-t-slate-400',
    columnBg: 'bg-slate-400/10',
    bar: 'bg-slate-400',
    chart: '#94a3b8',
  },
  in_progress: {
    label: 'In Progress',
    dot: 'bg-blue-500',
    chip: 'bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300',
    columnTop: 'border-t-blue-500',
    columnBg: 'bg-blue-500/10',
    bar: 'bg-blue-500',
    chart: '#3b82f6',
  },
  in_review: {
    label: 'In Review',
    dot: 'bg-violet-500',
    chip: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
    columnTop: 'border-t-violet-500',
    columnBg: 'bg-violet-500/10',
    bar: 'bg-violet-500',
    chart: '#8b5cf6',
  },
  completed: {
    label: 'Completed',
    dot: 'bg-emerald-500',
    chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
    columnTop: 'border-t-emerald-500',
    columnBg: 'bg-emerald-500/10',
    bar: 'bg-emerald-500',
    chart: '#10b981',
  },
  on_hold: {
    label: 'On Hold',
    dot: 'bg-amber-500',
    chip: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
    columnTop: 'border-t-amber-500',
    columnBg: 'bg-amber-500/10',
    bar: 'bg-amber-500',
    chart: '#f59e0b',
  },
}

export const PRIORITY_META: Record<TaskPriority, { label: string; rank: number; chip: string; dot: string; chart: string }> = {
  low: {
    label: 'Low',
    rank: 1,
    chip: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300',
    dot: 'bg-slate-400',
    chart: '#94a3b8',
  },
  medium: {
    label: 'Medium',
    rank: 2,
    chip: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
    dot: 'bg-sky-500',
    chart: '#0ea5e9',
  },
  high: {
    label: 'High',
    rank: 3,
    chip: 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300',
    dot: 'bg-orange-500',
    chart: '#f97316',
  },
  urgent: {
    label: 'Urgent',
    rank: 4,
    chip: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
    dot: 'bg-rose-500',
    chart: '#f43f5e',
  },
}

export const ROLE_META: Record<WorkspaceRole, { label: string; description: string; chip: string }> = {
  owner: {
    label: 'Owner',
    description: 'Full control: workspace settings, billing, roles, members and everything admins can do.',
    chip: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  },
  admin: {
    label: 'Admin',
    description: 'Can invite and remove members, manage workspace settings and all tasks and projects.',
    chip: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  },
  member: {
    label: 'Member',
    description: 'Can create projects and tasks, and assign tasks to any active workspace member.',
    chip: 'bg-slate-100 text-slate-700 dark:bg-slate-700/50 dark:text-slate-200',
  },
}

export const PROJECT_COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#f43f5e', '#8b5cf6', '#14b8a6', '#ec4899']

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024

export const ALLOWED_ATTACHMENT_MIME = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/json',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]
