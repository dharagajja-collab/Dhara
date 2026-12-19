// Local persistence helpers for the offline queue and safe draft edits.
// Everything degrades silently when localStorage is unavailable.

import type { QueuedOp } from './logic'

const QUEUE_PREFIX = 'fleetx:queue:'
const DRAFT_PREFIX = 'fleetx:draft:'

function safeGet(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSet(key: string, value: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* quota exceeded or storage disabled — ignore */
  }
}

export function newOpId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function loadQueue(userId: string): QueuedOp[] {
  const raw = safeGet(QUEUE_PREFIX + userId)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as QueuedOp[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveQueue(userId: string, ops: QueuedOp[]): void {
  safeSet(QUEUE_PREFIX + userId, ops.length ? JSON.stringify(ops) : null)
}

// --- Drafts (preserve safe local edits) -------------------------------------
export function loadDraft(userId: string, key: string): string | null {
  return safeGet(`${DRAFT_PREFIX}${userId}:${key}`)
}

export function saveDraft(userId: string, key: string, value: string): void {
  safeSet(`${DRAFT_PREFIX}${userId}:${key}`, value)
}

export function clearDraft(userId: string, key: string): void {
  safeSet(`${DRAFT_PREFIX}${userId}:${key}`, null)
}
