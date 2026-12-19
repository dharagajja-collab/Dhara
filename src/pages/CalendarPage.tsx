// Calendar page: month / week / day views driven by real task deadlines and
// project events. Clicking a task opens its details drawer.

import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Flag } from 'lucide-react'
import { useData } from '../contexts/DataContext'
import { useOpenTask } from '../components/TaskDrawer'
import {
  addDays,
  buildMonthGrid,
  buildWeek,
  formatDate,
  monthTitle,
  parseISODate,
  projectEventsOnDate,
  tasksOnDate,
  todayISO,
  weekdayLabels,
} from '../lib/logic'
import { STATUS_META } from '../lib/types'
import { btnGhost, Card, PageHeader, PriorityPill } from '../components/ui'

type View = 'month' | 'week' | 'day'

export default function CalendarPage() {
  const data = useData()
  const openTask = useOpenTask()
  const today = todayISO()
  const [view, setView] = useState<View>('month')
  const [anchor, setAnchor] = useState<string>(today)

  const anchorDate = parseISODate(anchor)

  const shift = (dir: -1 | 1) => {
    if (view === 'month') {
      const d = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + dir, 1)
      setAnchor(addDays(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`, 0))
    } else if (view === 'week') {
      setAnchor(addDays(anchor, dir * 7))
    } else {
      setAnchor(addDays(anchor, dir))
    }
  }

  const cells = useMemo(() => buildMonthGrid(anchorDate.getFullYear(), anchorDate.getMonth()), [anchor])
  const week = useMemo(() => buildWeek(anchor), [anchor])
  const activeProjects = useMemo(() => data.projects.filter((p) => p.status === 'active'), [data.projects])

  const heading =
    view === 'month'
      ? monthTitle(anchorDate.getFullYear(), anchorDate.getMonth())
      : view === 'week'
        ? `${formatDate(week[0], 'medium')} – ${formatDate(week[6], 'medium')}`
        : formatDate(anchor, 'long')

  const renderDayContent = (iso: string, compact: boolean) => {
    const dayTasks = tasksOnDate(data.tasks, iso)
    const events = projectEventsOnDate(activeProjects, iso)
    return (
      <>
        {events.map((ev) => (
          <div
            key={`${ev.project.id}-${ev.kind}`}
            className="flex items-center gap-1 truncate rounded-md bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
            title={`Project ${ev.project.name} ${ev.kind === 'starts' ? 'starts' : 'ends'} ${formatDate(iso, 'medium')}`}
          >
            <Flag className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">{ev.kind === 'starts' ? 'Starts' : 'Ends'}: {ev.project.name}</span>
          </div>
        ))}
        {dayTasks.slice(0, compact ? 3 : 50).map((t) => {
          const overdue = t.status !== 'completed' && t.due_date! < today
          return (
            <button
              key={t.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                openTask(t.id)
              }}
              className={`flex w-full items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-left text-[10px] font-medium transition hover:brightness-95 ${
                t.status === 'completed'
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : overdue
                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                    : 'bg-accent/10 text-accent'
              }`}
              title={`${t.title} · ${STATUS_META[t.status].label}`}
            >
              <span className="truncate">{t.title}</span>
            </button>
          )
        })}
        {compact && dayTasks.length > 3 && <span className="px-1 text-[10px] text-muted">+{dayTasks.length - 3} more</span>}
      </>
    )
  }

  return (
    <div>
      <PageHeader
        title="Calendar"
        subtitle="Task deadlines, upcoming and overdue work and project milestones."
        actions={
          <div className="flex items-center gap-1 rounded-xl border border-line bg-surface p-1">
            {(['month', 'week', 'day'] as View[]).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${view === v ? 'bg-accent text-white' : 'text-muted hover:text-ink'}`}
              >
                {v}
              </button>
            ))}
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button type="button" className={btnGhost} aria-label="Previous" onClick={() => shift(-1)}><ChevronLeft className="h-4 w-4" /></button>
          <button type="button" className={btnGhost} onClick={() => setAnchor(today)}>Today</button>
          <button type="button" className={btnGhost} aria-label="Next" onClick={() => shift(1)}><ChevronRight className="h-4 w-4" /></button>
        </div>
        <h2 className="text-base font-bold text-ink">{heading}</h2>
      </div>

      <Card className="p-3 sm:p-4">
        {view === 'month' && (
          <div className="grid grid-cols-7 gap-1">
            {weekdayLabels().map((d) => (
              <div key={d} className="pb-1 text-center text-[11px] font-semibold uppercase tracking-wide text-muted">{d}</div>
            ))}
            {cells.map((c) => {
              const isToday = c.date === today
              const count = tasksOnDate(data.tasks, c.date).length + projectEventsOnDate(activeProjects, c.date).length
              return (
                <div
                  key={c.date}
                  className={`min-h-[92px] rounded-xl border p-1.5 sm:min-h-[112px] ${
                    isToday ? 'border-accent bg-accent/5' : 'border-line bg-surface'
                  } ${c.inMonth ? '' : 'opacity-50'}`}
                >
                  <div className={`mb-1 flex items-center justify-between text-[11px] font-semibold ${isToday ? 'text-accent' : 'text-ink'}`}>
                    <span>{c.day}</span>
                    {count > 0 && <span className="rounded-full bg-surface2 px-1.5 text-[10px] text-muted">{count}</span>}
                  </div>
                  <div className="space-y-1">{c.inMonth ? renderDayContent(c.date, true) : null}</div>
                </div>
              )
            })}
          </div>
        )}

        {view === 'week' && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-7">
            {week.map((iso) => {
              const isToday = iso === today
              return (
                <div key={iso} className={`rounded-xl border p-2 ${isToday ? 'border-accent bg-accent/5' : 'border-line bg-surface'}`}>
                  <div className={`mb-2 text-xs font-bold ${isToday ? 'text-accent' : 'text-ink'}`}>
                    {formatDate(iso, 'weekday')} {parseISODate(iso).getDate()}
                  </div>
                  <div className="space-y-1.5">{renderDayContent(iso, false)}</div>
                </div>
              )
            })}
          </div>
        )}

        {view === 'day' && (
          <div>
            <div className="mb-3 text-sm font-semibold text-ink">{formatDate(anchor, 'long')}</div>
            {tasksOnDate(data.tasks, anchor).length === 0 && projectEventsOnDate(activeProjects, anchor).length === 0 ? (
              <p className="py-8 text-center text-sm text-muted">No tasks or project events on this day.</p>
            ) : (
              <div className="space-y-2">
                {projectEventsOnDate(activeProjects, anchor).map((ev) => (
                  <div key={`${ev.project.id}-${ev.kind}`} className="flex items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-300">
                    <Flag className="h-4 w-4" />
                    Project “{ev.project.name}” {ev.kind === 'starts' ? 'starts' : 'ends'} on this day.
                  </div>
                ))}
                {tasksOnDate(data.tasks, anchor).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => openTask(t.id)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 text-left transition hover:border-accent/50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-ink">{t.title}</span>
                      <span className="text-xs text-muted">Status: {STATUS_META[t.status].label}</span>
                    </span>
                    <PriorityPill priority={t.priority} />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      <div className="mt-4 flex flex-wrap gap-4 text-[11px] text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-accent/30" /> Open task</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-rose-300" /> Overdue</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-300" /> Completed</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-violet-300" /> Project event</span>
      </div>
    </div>
  )
}
