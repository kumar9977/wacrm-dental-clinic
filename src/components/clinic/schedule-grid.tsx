'use client'

import { useEffect, useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { formatTime, toMinutes, zonedParts, zonedToUtc } from '@/lib/clinic/time'
import type { AppointmentRow } from '@/lib/clinic/client'
import type { DayHours } from '@/lib/clinic/types'

export interface GridColumn {
  key: string
  label: string
  sublabel?: string
  /** Clinic-local date of this column. */
  dateKey: string
  /** Day view: only this practitioner's appointments. */
  practitionerId?: string
  color?: string
  hours: DayHours | undefined
  isToday?: boolean
}

const HOUR_PX = 72

function minutesOfDay(d: Date, tz: string): number {
  const p = zonedParts(d, tz)
  return p.hour * 60 + p.minute
}

/** Side-by-side lanes for overlapping appointments in one column. */
function layout(items: { id: string; s: number; e: number }[]) {
  const sorted = [...items].sort((a, b) => a.s - b.s || b.e - a.e)
  const out = new Map<string, { lane: number; lanes: number }>()
  let cluster: typeof sorted = []
  let clusterEnd = -1
  const flush = () => {
    const laneEnds: number[] = []
    const lanesOf = new Map<string, number>()
    for (const it of cluster) {
      let lane = laneEnds.findIndex((end) => end <= it.s)
      if (lane === -1) {
        lane = laneEnds.length
        laneEnds.push(it.e)
      } else laneEnds[lane] = it.e
      lanesOf.set(it.id, lane)
    }
    for (const it of cluster) out.set(it.id, { lane: lanesOf.get(it.id)!, lanes: laneEnds.length })
    cluster = []
  }
  for (const it of sorted) {
    if (cluster.length && it.s >= clusterEnd) flush()
    cluster.push(it)
    clusterEnd = Math.max(clusterEnd, it.e)
  }
  if (cluster.length) flush()
  return out
}

export function ScheduleGrid({
  columns,
  appointments,
  timezone,
  slotMinutes,
  onSelect,
  onCreate,
  showPractitioner,
}: {
  columns: GridColumn[]
  appointments: AppointmentRow[]
  timezone: string
  slotMinutes: number
  onSelect: (a: AppointmentRow) => void
  onCreate: (start: Date, practitionerId?: string) => void
  showPractitioner: boolean
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(t)
  }, [])

  // Visible hours: span every column's opening hours and every appointment.
  const [startHour, endHour] = useMemo(() => {
    let lo = 9 * 60
    let hi = 18 * 60
    for (const c of columns) {
      if (c.hours && !c.hours.closed && c.hours.open && c.hours.close) {
        lo = Math.min(lo, toMinutes(c.hours.open))
        hi = Math.max(hi, toMinutes(c.hours.close))
      }
    }
    for (const a of appointments) {
      lo = Math.min(lo, minutesOfDay(new Date(a.starts_at), timezone))
      hi = Math.max(hi, minutesOfDay(new Date(a.ends_at), timezone) || 24 * 60)
    }
    return [Math.max(0, Math.floor(lo / 60) - 1), Math.min(24, Math.ceil(hi / 60) + 1)]
  }, [columns, appointments, timezone])

  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i)
  const top = (mins: number) => ((mins - startHour * 60) / 60) * HOUR_PX
  const height = hours.length * HOUR_PX
  const nowParts = zonedParts(new Date(now), timezone)
  const nowMins = nowParts.hour * 60 + nowParts.minute

  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card">
      <div className="min-w-[720px]">
        {/* Column headers */}
        <div
          className="sticky top-0 z-20 grid border-b border-border bg-card/95 backdrop-blur"
          style={{ gridTemplateColumns: `64px repeat(${columns.length}, minmax(0, 1fr))` }}
        >
          <div />
          {columns.map((c) => (
            <div key={c.key} className="flex items-center gap-2 border-l border-border/60 px-3 py-3">
              {c.color ? <span className="size-2.5 rounded-full" style={{ background: c.color }} /> : null}
              <div className="min-w-0">
                <p className={cn('truncate text-xs font-semibold', c.isToday ? 'text-primary' : 'text-foreground')}>
                  {c.label}
                </p>
                {c.sublabel ? <p className="truncate text-[11px] text-muted-foreground">{c.sublabel}</p> : null}
              </div>
              {c.isToday ? <span className="ml-auto rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">Today</span> : null}
            </div>
          ))}
        </div>

        <div className="grid" style={{ gridTemplateColumns: `64px repeat(${columns.length}, minmax(0, 1fr))` }}>
          {/* Time axis */}
          <div className="relative" style={{ height }}>
            {hours.map((h) => (
              <div key={h} className="absolute right-2 -translate-y-1/2 text-[10px] text-muted-foreground tabular-nums" style={{ top: top(h * 60) }}>
                {h === startHour ? '' : `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`}
              </div>
            ))}
          </div>

          {columns.map((c) => {
            const colAppts = appointments.filter((a) => {
              const s = new Date(a.starts_at)
              const p = zonedParts(s, timezone)
              const key = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
              return (
                a.status !== 'cancelled' && key === c.dateKey && (!c.practitionerId || a.practitioner_id === c.practitionerId)
              )
            })
            const placed = colAppts.map((a) => ({
              a,
              s: minutesOfDay(new Date(a.starts_at), timezone),
              e: Math.max(
                minutesOfDay(new Date(a.starts_at), timezone) + 15,
                minutesOfDay(new Date(a.ends_at), timezone) || 24 * 60,
              ),
            }))
            const lanes = layout(placed.map((p) => ({ id: p.a.id, s: p.s, e: p.e })))
            const h = c.hours
            const closed = !h || h.closed || !h.open || !h.close

            return (
              <div
                key={c.key}
                className={cn('relative border-l border-border/60', c.isToday && 'bg-primary/[0.03]')}
                style={{ height }}
                onClick={(e) => {
                  if (e.target !== e.currentTarget) return
                  const y = e.nativeEvent.offsetY
                  const mins = startHour * 60 + Math.floor(((y / HOUR_PX) * 60) / slotMinutes) * slotMinutes
                  const hh = String(Math.floor(mins / 60)).padStart(2, '0')
                  const mm = String(mins % 60).padStart(2, '0')
                  onCreate(zonedToUtc(c.dateKey, `${hh}:${mm}`, timezone), c.practitionerId)
                }}
              >
                {/* Hour lines */}
                {hours.map((hr) => (
                  <div key={hr} className="pointer-events-none absolute inset-x-0 border-t border-border/50" style={{ top: top(hr * 60) }}>
                    <div className="absolute inset-x-0 border-t border-dashed border-border/25" style={{ top: HOUR_PX / 2 }} />
                  </div>
                ))}

                {/* Closed / break shading */}
                {closed ? (
                  <div className="hatch pointer-events-none absolute inset-0 bg-muted/40" />
                ) : (
                  <>
                    <div className="hatch pointer-events-none absolute inset-x-0 top-0 bg-muted/40" style={{ height: Math.max(0, top(toMinutes(h!.open!))) }} />
                    <div className="hatch pointer-events-none absolute inset-x-0 bottom-0 bg-muted/40" style={{ top: top(toMinutes(h!.close!)) }} />
                    {h!.break_start && h!.break_end ? (
                      <div
                        className="hatch pointer-events-none absolute inset-x-0 flex items-center justify-center bg-muted/30"
                        style={{ top: top(toMinutes(h!.break_start)), height: top(toMinutes(h!.break_end)) - top(toMinutes(h!.break_start)) }}
                      >
                        <span className="text-[10px] font-medium tracking-wide text-muted-foreground/70 uppercase">Lunch</span>
                      </div>
                    ) : null}
                  </>
                )}

                {/* Now line */}
                {c.isToday && nowMins >= startHour * 60 && nowMins <= endHour * 60 ? (
                  <div className="pointer-events-none absolute inset-x-0 z-10 flex items-center" style={{ top: top(nowMins) }}>
                    <span className="-ml-1 size-2 rounded-full bg-rose-500" />
                    <span className="h-px flex-1 bg-rose-500" />
                  </div>
                ) : null}

                {/* Appointments */}
                {placed.map(({ a, s, e }) => {
                  const lane = lanes.get(a.id) ?? { lane: 0, lanes: 1 }
                  const color = a.service?.color ?? '#8b5cf6'
                  const cancelled = a.status === 'cancelled'
                  const compact = e - s < 40
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => onSelect(a)}
                      className={cn(
                        'group absolute z-[5] overflow-hidden rounded-lg border-l-[3px] px-2 py-1 text-left shadow-sm ring-1 ring-black/5 transition-all hover:z-10 hover:shadow-lg hover:brightness-110',
                        cancelled && 'opacity-45',
                      )}
                      style={{
                        top: top(s) + 1,
                        height: Math.max(22, top(e) - top(s) - 2),
                        left: `calc(${(lane.lane / lane.lanes) * 100}% + 3px)`,
                        width: `calc(${100 / lane.lanes}% - 6px)`,
                        borderLeftColor: color,
                        background: `color-mix(in oklab, ${color} 18%, var(--card))`,
                      }}
                    >
                      <div className="flex items-center gap-1">
                        <p className={cn('truncate text-xs font-semibold text-foreground', cancelled && 'line-through')}>
                          {a.patient_name}
                        </p>
                        {a.source === 'whatsapp' ? <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" title="Booked on WhatsApp" /> : null}
                        {a.status === 'pending' ? <span className="size-1.5 shrink-0 rounded-full bg-amber-500" title="Pending" /> : null}
                      </div>
                      {!compact ? (
                        <p className="truncate text-[11px] text-muted-foreground">
                          {formatTime(new Date(a.starts_at), timezone)} · {a.service?.name ?? 'Appointment'}
                        </p>
                      ) : null}
                      {!compact && showPractitioner && e - s >= 55 ? (
                        <p className="truncate text-[11px] text-muted-foreground">{a.practitioner?.name}</p>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
