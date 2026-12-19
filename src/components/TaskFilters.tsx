// Shared task filter bar used on Board and Tasks pages.

import { RotateCcw, SlidersHorizontal } from 'lucide-react'
import { activeFilterCount, collectLabels, type TaskFilters } from '../lib/logic'
import { PRIORITY_META, STATUS_META, TASK_PRIORITIES, TASK_STATUSES } from '../lib/types'
import { useData } from '../contexts/DataContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { btnGhost } from './ui'

export function TaskFilterBar({
  filters,
  onChange,
  showStatus = true,
}: {
  filters: TaskFilters
  onChange: (next: TaskFilters) => void
  showStatus?: boolean
}) {
  const { projects, tasks } = useData()
  const { members, profiles } = useWorkspace()
  const active = activeFilterCount(filters)
  const labels = collectLabels(tasks)
  const set = <K extends keyof TaskFilters>(key: K, value: TaskFilters[K]) => onChange({ ...filters, [key]: value })

  const selCls =
    'rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink outline-none focus:border-accent'

  return (
    <div className="mb-4 rounded-2xl border border-line bg-surface p-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Filters
          {active > 0 ? <span className="rounded-full bg-accent/15 px-1.5 text-accent">{active}</span> : null}
        </span>

        <input
          value={filters.search ?? ''}
          onChange={(e) => set('search', e.target.value)}
          placeholder="Filter by title or description…"
          aria-label="Filter tasks by text"
          className="min-w-40 flex-1 rounded-lg border border-line bg-surface2 px-3 py-1.5 text-xs text-ink outline-none focus:border-accent sm:max-w-xs"
        />

        {showStatus ? (
          <select aria-label="Filter by status" className={selCls} value={filters.status ?? 'all'} onChange={(e) => set('status', e.target.value as TaskFilters['status'])}>
            <option value="all">All statuses</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </select>
        ) : null}

        <select aria-label="Filter by project" className={selCls} value={filters.projectId ?? 'all'} onChange={(e) => set('projectId', e.target.value)}>
          <option value="all">All projects</option>
          <option value="none">No project</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <select aria-label="Filter by assignee" className={selCls} value={filters.assigneeId ?? 'all'} onChange={(e) => set('assigneeId', e.target.value)}>
          <option value="all">All assignees</option>
          <option value="unassigned">Unassigned</option>
          {members
            .filter((m) => m.status === 'active')
            .map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {profiles[m.user_id]?.full_name || profiles[m.user_id]?.email || 'Member'}
              </option>
            ))}
        </select>

        <select aria-label="Filter by priority" className={selCls} value={filters.priority ?? 'all'} onChange={(e) => set('priority', e.target.value as TaskFilters['priority'])}>
          <option value="all">Any priority</option>
          {TASK_PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_META[p].label}
            </option>
          ))}
        </select>

        <select aria-label="Filter by due date" className={selCls} value={filters.due ?? 'all'} onChange={(e) => set('due', e.target.value as TaskFilters['due'])}>
          <option value="all">Any due date</option>
          <option value="overdue">Overdue</option>
          <option value="today">Due today</option>
          <option value="week">Due this week</option>
          <option value="soon">Due in 7 days</option>
          <option value="none">No due date</option>
        </select>

        {labels.length > 0 ? (
          <select aria-label="Filter by label" className={selCls} value={filters.label ?? 'all'} onChange={(e) => set('label', e.target.value)}>
            <option value="all">Any label</option>
            {labels.map((l) => (
              <option key={l} value={l}>
                #{l}
              </option>
            ))}
          </select>
        ) : null}

        {active > 0 ? (
          <button type="button" className={btnGhost + ' !px-2.5 !py-1.5 text-xs'} onClick={() => onChange({})}>
            <RotateCcw className="h-3.5 w-3.5" />
            Clear
          </button>
        ) : null}
      </div>
    </div>
  )
}
