'use client'

/**
 * "Today at the clinic" panel for the main dashboard. Renders nothing
 * unless the account has set up the clinic module, so non-clinic CRMs
 * keep their dashboard unchanged.
 */

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, CalendarCheck2, Stethoscope } from 'lucide-react'

import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import {
  fetchAppointments,
  useAppointmentsRealtime,
  useClinicData,
  type AppointmentRow,
} from '@/lib/clinic/client'
import { addDaysToKey, dateKeyIn, formatTime, zonedToUtc } from '@/lib/clinic/time'
import { summarizeToday } from '@/lib/clinic/summary'
import { StatusBadge } from '@/components/clinic/ui'

export function ClinicTodayCard() {
  const { accountId } = useAuth()
  const clinic = useClinicData()
  const tz = clinic.settings.timezone
  const [rows, setRows] = useState<AppointmentRow[] | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback((): void => {
    if (!accountId || clinic.loading || clinic.needsSetup) return
    const todayKey = dateKeyIn(new Date(), tz)
    fetchAppointments(accountId, zonedToUtc(addDaysToKey(todayKey, -7), '00:00', tz), zonedToUtc(addDaysToKey(todayKey, 30), '00:00', tz))
      .then((r) => {
        setRows(r)
        setNow(Date.now())
      })
      .catch((err) => console.error('[dashboard] clinic load failed:', err))
  }, [accountId, clinic.loading, clinic.needsSetup, tz])

  useEffect(() => {
    load()
  }, [load])
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(t)
  }, [])
  useAppointmentsRealtime(clinic.needsSetup ? null : accountId, load)

  const s = useMemo(() => (rows ? summarizeToday(rows, tz, now) : null), [rows, tz, now])

  if (clinic.loading || clinic.needsSetup || !s) return null

  const nextUp = s.remaining.slice(0, 4)

  return (
    <section className="rounded-xl border border-border bg-card">
      <header className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Stethoscope className="size-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-foreground">Today at {clinic.settings.clinic_name}</h2>
            <p className="text-[11px] text-muted-foreground">
              {s.today.length === 0
                ? 'Nothing booked today'
                : `${s.today.length} appointment${s.today.length === 1 ? '' : 's'} · ${s.remaining.length} still to come`}
            </p>
          </div>
        </div>
        <Link
          href="/clinic"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          Open clinic <ArrowRight className="size-3.5" />
        </Link>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <div className="grid grid-cols-2 gap-2">
          <Metric label="Completed" value={s.done} />
          <Metric label="Still to come" value={s.remaining.length} />
          <Metric label="Awaiting confirmation" value={s.pending} tone={s.pending > 0 ? 'warn' : undefined} />
          <Metric label="WhatsApp bookings (7 days)" value={s.viaWhatsAppWeek} tone="good" />
        </div>

        <div>
          <div className="mb-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Next up</div>
          {nextUp.length === 0 ? (
            <div className="flex h-24 flex-col items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">
              <CalendarCheck2 className="mb-1 size-4" />
              {s.today.length ? 'All done for today' : 'No appointments today'}
            </div>
          ) : (
            <ul className="divide-y divide-border/60 rounded-lg border border-border/70">
              {nextUp.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="w-[4.75rem] shrink-0 text-xs font-semibold whitespace-nowrap text-foreground tabular-nums">
                    {formatTime(new Date(a.starts_at), tz)}
                  </span>
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: a.service?.color ?? '#94a3b8' }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-foreground">{a.patient_name}</div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {a.service?.name ?? 'Appointment'}
                      {a.practitioner ? ` · ${a.practitioner.name}` : ''}
                    </div>
                  </div>
                  <StatusBadge status={a.status} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}

function Metric({ label, value, tone }: { label: string; value: number; tone?: 'warn' | 'good' }) {
  return (
    <div className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5">
      <div
        className={cn(
          'text-xl font-semibold tabular-nums',
          tone === 'warn' ? 'text-amber-500' : tone === 'good' ? 'text-emerald-500' : 'text-foreground',
        )}
      >
        {value}
      </div>
      <div className="mt-0.5 text-[11px] leading-tight text-muted-foreground">{label}</div>
    </div>
  )
}
