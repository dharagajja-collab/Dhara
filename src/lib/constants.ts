// Small shared constants used across the UI.

import type { WorkspaceRole } from './types'

export const SEVEN_DAYS = 7

export function canManageMembers(role: WorkspaceRole | null | undefined): boolean {
  return role === 'owner' || role === 'admin'
}

export function isOwner(role: WorkspaceRole | null | undefined): boolean {
  return role === 'owner'
}

/** Everyone with an active membership may create/edit projects and tasks. */
export function canCollaborate(role: WorkspaceRole | null | undefined): boolean {
  return role === 'owner' || role === 'admin' || role === 'member'
}

export const DEFAULT_NOTIFICATION_PREFS: Record<string, boolean> = {
  assignments: true,
  comments: true,
  deadlines: true,
  completions: true,
  invites: true,
}

export const PREF_META: { key: string; label: string; description: string }[] = [
  { key: 'assignments', label: 'Assignments & reassignments', description: 'When a task is assigned to you or taken off you.' },
  { key: 'comments', label: 'Comments', description: 'When someone comments on a task you created or are assigned to.' },
  { key: 'deadlines', label: 'Deadlines', description: 'When one of your tasks is due today or tomorrow.' },
  { key: 'completions', label: 'Completions', description: 'When a task you created or are assigned to is completed.' },
  { key: 'invites', label: 'Workspace invitations', description: 'When you are invited to a workspace or someone accepts your invite.' },
]
