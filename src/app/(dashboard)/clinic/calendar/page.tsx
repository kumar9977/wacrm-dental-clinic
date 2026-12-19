'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, List, Plus, Search, Users } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import {
  fetchAppointments,
  useAppointmentsRealtime,
  useClinicData,
  type AppointmentRow,
} from '@/lib/clinic/client'
import { addDaysToKey, dateKeyIn, formatTime, weekdayOfKey, zonedToUtc } from '@/lib/clinic/time'
import { ScheduleGrid, type GridColumn } from '@/components/clinic/schedule-grid'
import { AppointmentDialog } from '@/components/clinic/appointment-dialog'
import { AppointmentSheet } from '@/components/clinic/appointment-sheet'
import { PageHeader, SourceBadge, StatusBadge, inputClass, NativeSelect, EmptyState, Skeleton } from '@/components/clinic/ui'
import { SetupBanner } from '@/components/clinic/setup-banner'

type View = 'week' | 'day' | 'list'

export default function ClinicCalendarPage() {
  const { accountId } = useAuth()
  const clinic = useClinicData()
  const tz = clinic.settings.timezone
  const [view, setView] = useState<View>('week')
  // null = "today in the clinic's zone" (derived, so it follows the
  // timezone once settings load); a string once the user navigates.
  const [anchorPick, setAnchorPick] = useState<string | null>(null)
  const [doctor, setDoctor] = useState<string>('all')
  const [appts, setAppts] = useState<AppointmentRow[] | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editing, setEditing] = useState<AppointmentRow | null>(null)
  const [creating, setCreating] = useState<{ start: Date | null; practitionerId?: string } | null>(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('live')

  const [nowMs] = useState(() => Date.now())
  const today = dateKeyIn(new Date(nowMs), tz)
  const anchor = anchorPick ?? today
  const setAnchor = (next: string | ((a: string) => string)) =>
    setAnchorPick(typeof next === 'function' ? next(anchor) : next)
  const weekStart = useMemo(() => {
    const wd = weekdayOfKey(anchor)
    return addDaysToKey(anchor, wd === 0 ? -6 : 1 - wd) // Monday
  }, [anchor])

  const range = useMemo(() => {
    if (view === 'day') return { from: anchor, days: 1 }
    if (view === 'week') return { from: weekStart, days: 7 }
    return { from: anchor, days: 30 }
  }, [view, anchor, weekStart])

  const load = useCallback((): void => {
    if (!accountId) return
    const from = zonedToUtc(range.from, '00:00', tz)
    const to = zonedToUtc(addDaysToKey(range.from, range.days), '00:00', tz)
    fetchAppointments(accountId, from, to)
      .then(setAppts)
      .catch((err) => {
        console.error('[clinic] load appointments failed', err)
        setAppts([])
      })
  }, [accountId, range, tz])

  useEffect(() => {
    load()
  }, [load])
  useAppointmentsRealtime(accountId, load)

  // Derived, so the open sheet always shows the freshest row.
  const selected = (appts ?? []).find((a) => a.id === selectedId) ?? null

  const active = clinic.practitioners.filter((p) => p.active)
  const visible = (appts ?? []).filter((a) => doctor === 'all' || a.practitioner_id === doctor)

  const columns: GridColumn[] = useMemo(() => {
    if (view === 'day') {
      const docs = doctor === 'all' ? active : active.filter((p) => p.id === doctor)
      const hours = clinic.settings.opening_hours[String(weekdayOfKey(anchor))]
      return (docs.length ? docs : [{ id: 'none', name: 'No dentists yet', color: '#888', title: null }]).map((p) => ({
        key: p.id,
        label: p.name,
        sublabel: p.title ?? undefined,
        dateKey: anchor,
        practitionerId: p.id === 'none' ? undefined : p.id,
        color: p.color,
        hours,
        isToday: anchor === today,
      }))
    }
    return Array.from({ length: 7 }, (_, i) => {
      const key = addDaysToKey(weekStart, i)
      const d = zonedToUtc(key, '12:00', tz)
      const count = visible.filter((a) => dateKeyIn(new Date(a.starts_at), tz) === key && a.status !== 'cancelled').length
      const dayHours = clinic.settings.opening_hours[String(weekdayOfKey(key))]
      const isClosed = !dayHours || dayHours.closed || !dayHours.open || !dayHours.close
      return {
        key,
        label: new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric' }).format(d),
        sublabel: count ? `${count} booked` : isClosed ? 'Closed' : 'Nothing booked',
        dateKey: key,
        hours: dayHours,
        isToday: key === today,
      }
    })
  }, [view, doctor, active, anchor, weekStart, tz, today, visible, clinic.settings.opening_hours])

  const title = useMemo(() => {
    const fmt = (k: string, opts: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts }).format(zonedToUtc(k, '12:00', tz))
    if (view === 'day') return fmt(anchor, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    if (view === 'week') {
      const end = addDaysToKey(weekStart, 6)
      return `${fmt(weekStart, { day: 'numeric', month: 'short' })} – ${fmt(end, { day: 'numeric', month: 'short', year: 'numeric' })}`
    }
    return `Next 30 days from ${fmt(anchor, { day: 'numeric', month: 'short' })}`
  }, [view, anchor, weekStart, tz])

  const step = (dir: number) => setAnchor((a) => addDaysToKey(a, dir * (view === 'week' ? 7 : view === 'day' ? 1 : 30)))

  const listRows = visible
    .filter((a) =>
      statusFilter === 'all'
        ? true
        : statusFilter === 'live'
          ? ['pending', 'confirmed', 'checked_in'].includes(a.status)
          : a.status === statusFilter,
    )
    .filter((a) => {
      const q = query.trim().toLowerCase()
      return !q || a.patient_name.toLowerCase().includes(q) || (a.patient_phone ?? '').includes(q)
    })

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-5 p-4 sm:p-6">
      <PageHeader
        icon={<CalendarDays className="size-5" />}
        eyebrow="Clinic"
        title="Appointments"
        description="Every booking from WhatsApp and the front desk, live."
        actions={
          <Button onClick={() => setCreating({ start: null })}>
            <Plus /> New appointment
          </Button>
        }
      />

      {clinic.needsSetup && !clinic.loading ? <SetupBanner /> : null}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg border border-border bg-card p-0.5">
            <Button variant="ghost" size="icon-sm" onClick={() => step(-1)} aria-label="Previous">
              <ChevronLeft />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setAnchor(today)}>
              Today
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => step(1)} aria-label="Next">
              <ChevronRight />
            </Button>
          </div>
          <h2 className="text-sm font-semibold text-foreground sm:text-base">{title}</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 overflow-x-auto rounded-lg border border-border bg-card p-0.5">
            <DoctorChip active={doctor === 'all'} onClick={() => setDoctor('all')}>
              <Users className="size-3.5" /> All
            </DoctorChip>
            {active.map((p) => (
              <DoctorChip key={p.id} active={doctor === p.id} onClick={() => setDoctor(p.id)}>
                <span className="size-2 rounded-full" style={{ background: p.color }} />
                {p.name.replace(/^Dr\.?\s+/i, 'Dr. ').split(' ').slice(0, 2).join(' ')}
              </DoctorChip>
            ))}
          </div>
          <div className="flex items-center rounded-lg border border-border bg-card p-0.5">
            {(['day', 'week', 'list'] as View[]).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={cn(
                  'flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium capitalize transition-colors',
                  view === v ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {v === 'list' ? <List className="size-3.5" /> : null}
                {v}
              </button>
            ))}
          </div>
        </div>
      </div>

      {appts === null || clinic.loading ? (
        <Skeleton className="h-[640px] w-full rounded-2xl" />
      ) : view === 'list' ? (
        <div className="rounded-2xl border border-border bg-card">
          <div className="flex flex-col gap-2 border-b border-border p-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <input className={cn(inputClass, 'pl-9')} placeholder="Search patient or phone…" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <NativeSelect className="sm:w-48" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="live">Upcoming & active</option>
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="confirmed">Confirmed</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
              <option value="no_show">No-show</option>
            </NativeSelect>
          </div>
          {listRows.length === 0 ? (
            <EmptyState icon={<CalendarDays className="size-5" />} title="No appointments here" description="Try another filter or date range." />
          ) : (
            <ul className="divide-y divide-border">
              {listRows.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setSelectedId(a.id)} className="flex w-full items-center gap-4 px-4 py-3 text-left transition-colors hover:bg-muted/50">
                    <div className="w-20 shrink-0">
                      <p className="text-xs font-semibold text-foreground">
                        {new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(a.starts_at))}
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums">{formatTime(new Date(a.starts_at), tz)}</p>
                    </div>
                    <span className="h-9 w-1 shrink-0 rounded-full" style={{ background: a.service?.color ?? '#888' }} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{a.patient_name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {a.service?.name ?? 'Appointment'} · {a.practitioner?.name}
                      </p>
                    </div>
                    <div className="hidden sm:block">
                      <SourceBadge source={a.source} />
                    </div>
                    <StatusBadge status={a.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <ScheduleGrid
          columns={columns}
          appointments={visible}
          timezone={tz}
          slotMinutes={clinic.settings.slot_interval_minutes}
          showPractitioner={view === 'week'}
          onSelect={(a) => setSelectedId(a.id)}
          onCreate={(start, practitionerId) => setCreating({ start, practitionerId })}
        />
      )}

      {view !== 'list' ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-muted-foreground">
          {clinic.services.filter((s) => s.active).map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: s.color }} />
              {s.name}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-emerald-500" /> Booked on WhatsApp
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-amber-500" /> Awaiting confirmation
          </span>
          <span className="ml-auto">Click an empty slot to book · times in {tz}</span>
        </div>
      ) : null}

      <AppointmentSheet
        appointment={selected}
        clinic={clinic}
        onClose={() => setSelectedId(null)}
        onEdit={(a) => {
          setSelectedId(null)
          setEditing(a)
        }}
        onChanged={load}
      />
      <AppointmentDialog
        open={!!creating || !!editing}
        onOpenChange={(o) => {
          if (!o) {
            setCreating(null)
            setEditing(null)
          }
        }}
        clinic={clinic}
        appointment={editing}
        initialStart={creating?.start ?? null}
        initialPractitionerId={creating?.practitionerId ?? (doctor !== 'all' ? doctor : null)}
        onSaved={load}
      />
    </div>
  )
}

function DoctorChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
        active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}
