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
import { supabase } from '../lib/supabase'
import { useAuth } from './AuthContext'
import { errorMessage } from '../lib/errors'
import * as api from '../lib/api'
import { canManageMembers, isOwner } from '../lib/constants'
import type { Invitation, Profile, Workspace, WorkspaceMember, WorkspaceRole } from '../lib/types'
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'

interface WorkspaceApi {
  memberships: WorkspaceMember[]
  workspaces: Workspace[]
  currentWorkspaceId: string | null
  workspace: Workspace | null
  role: WorkspaceRole | null
  members: WorkspaceMember[]
  profiles: Record<string, Profile>
  invitations: Invitation[]
  loading: boolean
  error: string | null
  selectWorkspace: (id: string) => void
  refresh: () => Promise<void>
  updateWorkspaceInfo: (patch: { name?: string; description?: string | null }) => Promise<Workspace>
  inviteMember: (email: string, role: 'admin' | 'member') => Promise<Invitation>
  revokeInvitation: (id: string) => Promise<void>
  changeMemberRole: (userId: string, role: WorkspaceRole) => Promise<void>
  removeMember: (userId: string) => Promise<void>
}

const WorkspaceCtx = createContext<WorkspaceApi | null>(null)

export function useWorkspace(): WorkspaceApi {
  const ctx = useContext(WorkspaceCtx)
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider')
  return ctx
}

const ROLE_ORDER: Record<WorkspaceRole, number> = { owner: 0, admin: 1, member: 2 }

function storageKey(userId: string): string {
  return `fleetx:ws:${userId}`
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { user, configured } = useAuth()
  const [memberships, setMemberships] = useState<WorkspaceMember[]>([])
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [currentWorkspaceId, setCurrentWorkspaceId] = useState<string | null>(null)
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [profiles, setProfiles] = useState<Record<string, Profile>>({})
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const profilesRef = useRef<Record<string, Profile>>({})
  profilesRef.current = profiles

  const hydrateProfile = useCallback(async (uid: string) => {
    try {
      const { data } = await supabase.from('profiles').select('*').eq('id', uid).maybeSingle()
      if (data) setProfiles((prev) => ({ ...prev, [(data as Profile).id]: data as Profile }))
    } catch {
      /* RLS hides profiles of non-members; ignore */
    }
  }, [])

  const refresh = useCallback(async () => {
    if (!configured || !user) {
      setMemberships([])
      setWorkspaces([])
      setMembers([])
      setInvitations([])
      setProfiles({})
      setCurrentWorkspaceId(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [wsRes, memRes] = await Promise.all([
        supabase.from('workspaces').select('*').order('created_at', { ascending: true }),
        supabase.from('workspace_members').select('*').eq('user_id', user.id).eq('status', 'active'),
      ])
      if (wsRes.error) throw wsRes.error
      if (memRes.error) throw memRes.error
      const mems = (memRes.data as WorkspaceMember[]) ?? []
      const accessible = new Set(mems.map((m) => m.workspace_id))
      const list = ((wsRes.data as Workspace[]) ?? []).filter((w) => accessible.has(w.id))
      setMemberships(mems)
      setWorkspaces(list)
      setCurrentWorkspaceId((prev) => {
        if (prev && accessible.has(prev)) return prev
        let saved: string | null = null
        try {
          saved = localStorage.getItem(storageKey(user.id))
        } catch {
          saved = null
        }
        const next = saved && accessible.has(saved) ? saved : (list[0]?.id ?? null)
        if (next) {
          try {
            localStorage.setItem(storageKey(user.id), next)
          } catch {
            /* ignore */
          }
        }
        return next
      })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [configured, user])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Reset when the signed-in user changes.
  useEffect(() => {
    setMembers([])
    setInvitations([])
    setProfiles({})
    setCurrentWorkspaceId(null)
  }, [user?.id])

  // Workspace details (members, profiles, pending invitations)
  useEffect(() => {
    const wsId = currentWorkspaceId
    if (!configured || !user || !wsId) return
    let cancelled = false
    ;(async () => {
      try {
        const access = memberships.find((m) => m.workspace_id === wsId)
        if (!access) {
          // Access was just revoked or the workspace changed: clear stale details.
          setMembers([])
          setInvitations([])
          return
        }
        const [memRes, invRes, profRes] = await Promise.all([
          supabase.from('workspace_members').select('*').eq('workspace_id', wsId).eq('status', 'active'),
          canManageMembers(access.role)
            ? supabase.from('workspace_invitations').select('*').eq('workspace_id', wsId).eq('status', 'pending').order('created_at', { ascending: false })
            : Promise.resolve({ data: [] as Invitation[], error: null }),
          supabase.from('profiles').select('*'),
        ])
        if (cancelled) return
        if (memRes.error) throw memRes.error
        if (invRes.error && canManageMembers(access.role)) throw invRes.error
        const memData = ((memRes.data as WorkspaceMember[]) ?? []).filter((m) => m.status === 'active')
        setMembers([...memData].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.joined_at.localeCompare(b.joined_at)))
        setInvitations((invRes.data as Invitation[]) ?? [])
        const map: Record<string, Profile> = {}
        for (const p of (profRes.data as Profile[]) ?? []) map[p.id] = p
        profilesRef.current = map
        if (!cancelled) setProfiles(map)
        const missing = memData.map((m) => m.user_id).filter((id) => !map[id])
        for (const id of missing) void hydrateProfile(id)
      } catch (err) {
        if (!cancelled) setError(errorMessage(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [currentWorkspaceId, memberships, configured, user, hydrateProfile])

  // Realtime: workspace metadata, membership, invitations and visible profiles
  useEffect(() => {
    const wsId = currentWorkspaceId
    if (!configured || !user || !wsId) return
    const channel = supabase
      .channel(`fleetx-meta:${wsId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'workspace_members', filter: `workspace_id=eq.${wsId}` },
        (payload: RealtimePostgresChangesPayload<WorkspaceMember>) => {
          if (payload.eventType === 'DELETE') {
            const old = payload.old as Partial<WorkspaceMember>
            setMembers((prev) => prev.filter((m) => m.id !== old.id))
            return
          }
          const row = payload.new as WorkspaceMember
          if (row.status !== 'active') {
            setMembers((prev) => prev.filter((m) => m.id !== row.id))
          } else {
            setMembers((prev) =>
              prev.some((m) => m.id === row.id) ? prev.map((m) => (m.id === row.id ? row : m)) : [...prev, row],
            )
          }
          if (row.user_id === user.id) void refresh()
          else if (!profilesRef.current[row.user_id]) void hydrateProfile(row.user_id)
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'workspaces', filter: `id=eq.${wsId}` },
        (payload: RealtimePostgresChangesPayload<Workspace>) => {
          if (payload.eventType === 'DELETE') {
            void refresh()
            return
          }
          const row = payload.new as Workspace
          setWorkspaces((prev) => prev.map((w) => (w.id === row.id ? row : w)))
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'workspace_invitations', filter: `workspace_id=eq.${wsId}` },
        (payload: RealtimePostgresChangesPayload<Invitation>) => {
          if (payload.eventType === 'DELETE') {
            const old = payload.old as Partial<Invitation>
            setInvitations((prev) => prev.filter((i) => i.id !== old.id))
            return
          }
          const row = payload.new as Invitation
          setInvitations((prev) => {
            const without = prev.filter((i) => i.id !== row.id)
            return row.status === 'pending' ? [row, ...without] : without
          })
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        (payload: RealtimePostgresChangesPayload<Profile>) => {
          if (payload.eventType === 'DELETE') return
          const row = payload.new as Profile
          setProfiles((prev) => ({ ...prev, [row.id]: row }))
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [currentWorkspaceId, configured, user, refresh, hydrateProfile])

  const selectWorkspace = useCallback(
    (id: string) => {
      setCurrentWorkspaceId(id)
      if (user) {
        try {
          localStorage.setItem(storageKey(user.id), id)
        } catch {
          /* ignore */
        }
      }
    },
    [user],
  )

  const workspace = useMemo(
    () => workspaces.find((w) => w.id === currentWorkspaceId) ?? null,
    [workspaces, currentWorkspaceId],
  )

  const role = useMemo<WorkspaceRole | null>(
    () => memberships.find((m) => m.workspace_id === currentWorkspaceId)?.role ?? null,
    [memberships, currentWorkspaceId],
  )

  const updateWorkspaceInfo = useCallback(
    async (patch: { name?: string; description?: string | null }) => {
      if (!workspace) throw new Error('No workspace selected')
      const updated = await api.updateWorkspace(workspace.id, patch)
      setWorkspaces((prev) => prev.map((w) => (w.id === updated.id ? updated : w)))
      return updated
    },
    [workspace],
  )

  const inviteMember = useCallback(
    async (email: string, inviteRole: 'admin' | 'member') => {
      if (!currentWorkspaceId) throw new Error('No workspace selected')
      const inv = await api.rpcInviteMember(currentWorkspaceId, email, inviteRole)
      setInvitations((prev) => [inv, ...prev.filter((i) => i.id !== inv.id)])
      return inv
    },
    [currentWorkspaceId],
  )

  const revokeInvitation = useCallback(async (id: string) => {
    await api.rpcRevokeInvitation(id)
    setInvitations((prev) => prev.filter((i) => i.id !== id))
  }, [])

  const changeMemberRole = useCallback(
    async (userId: string, newRole: WorkspaceRole) => {
      if (!currentWorkspaceId) throw new Error('No workspace selected')
      const prevMembers = members
      // Optimistic: if transferring ownership, both rows change.
      setMembers((prev) =>
        prev.map((m) => {
          if (m.user_id === userId) return { ...m, role: newRole }
          if (newRole === 'owner' && m.role === 'owner') return { ...m, role: 'admin' }
          return m
        }),
      )
      try {
        await api.rpcUpdateMemberRole(currentWorkspaceId, userId, newRole)
        await refresh()
      } catch (err) {
        setMembers(prevMembers)
        throw err
      }
    },
    [currentWorkspaceId, members, refresh],
  )

  const removeMember = useCallback(
    async (userId: string) => {
      if (!currentWorkspaceId) throw new Error('No workspace selected')
      const prevMembers = members
      setMembers((prev) => prev.filter((m) => m.user_id !== userId))
      try {
        await api.rpcRemoveMember(currentWorkspaceId, userId)
        if (userId === user?.id) await refresh()
      } catch (err) {
        setMembers(prevMembers)
        throw err
      }
    },
    [currentWorkspaceId, members, refresh, user?.id],
  )

  const value = useMemo<WorkspaceApi>(
    () => ({
      memberships,
      workspaces,
      currentWorkspaceId,
      workspace,
      role,
      members,
      profiles,
      invitations,
      loading,
      error,
      selectWorkspace,
      refresh,
      updateWorkspaceInfo,
      inviteMember,
      revokeInvitation,
      changeMemberRole,
      removeMember,
    }),
    [
      memberships,
      workspaces,
      currentWorkspaceId,
      workspace,
      role,
      members,
      profiles,
      invitations,
      loading,
      error,
      selectWorkspace,
      refresh,
      updateWorkspaceInfo,
      inviteMember,
      revokeInvitation,
      changeMemberRole,
      removeMember,
    ],
  )

  return <WorkspaceCtx.Provider value={value}>{children}</WorkspaceCtx.Provider>
}

export { isOwner }
