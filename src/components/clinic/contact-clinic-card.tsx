'use client'

/**
 * Clinic summary for one contact: next appointment, visit history and
 * a Book button. Shown on the contact detail sheet and in the inbox
 * sidebar. Renders nothing for accounts that haven't set up the clinic
 * module, so CRMs that aren't clinics never see it.
 */

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { CalendarClock, CalendarPlus, Stethoscope } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import {
  APPOINTMENT_SELECT,
  useClinicData,
  type AppointmentRow,
} from '@/lib/clinic/client'
import { formatDayLabel, formatTime } from '@/lib/clinic/time'
import { summarizeAppointments } from '@/lib/clinic/summary'
import { AppointmentDialog } from './appointment-dialog'
import { StatusBadge } from './ui'

export interface ClinicCardContact {
  id: string
  name: string | null
  phone: string
}

export function ContactClinicCard({
  contact,
  compact = false,
  className,
}: {
  contact: ClinicCardContact
  /** Tighter layout for the inbox sidebar. */
  compact?: boolean
  className?: string
}) {
  const { accountId } = useAuth()
  const clinic = useClinicData()
  const tz = clinic.settings.timezone
  const [rows, setRows] = useState<AppointmentRow[] | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [booking, setBooking] = useState(false)

  const load = useCallback((): void => {
    if (!accountId) return
    void createClient()
      .from('clinic_appointments')
      .select(APPOINTMENT_SELECT)
      .eq('account_id', accountId)
      .eq('contact_id', contact.id)
      .order('starts_at', { ascending: false })
      .limit(100)
      .then(({ data }) => {
        setRows((data as AppointmentRow[] | null) ?? [])
        setNow(Date.now())
      })
  }, [accountId, contact.id])

  useEffect(() => {
    load()
  }, [load])

  if (clinic.loading || clinic.needsSetup || rows === null) return null

  const s = summarizeAppointments(rows, now)
  const when = (a: AppointmentRow) => {
    const d = new Date(a.starts_at)
    return `${formatDayLabel(d, tz)} · ${formatTime(d, tz)}`
  }

  return (
    <div className={cn('rounded-xl border border-border bg-card/60', compact ? 'p-3' : 'p-4', className)}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          <Stethoscope className="size-3.5 text-primary" />
          Clinic
        </div>
        <Button size="xs" variant="outline" onClick={() => setBooking(true)}>
          <CalendarPlus className="size-3.5" />
          Book
        </Button>
      </div>

      {s.next ? (
        <div className="mt-3 rounded-lg border border-primary/20 bg-primary/5 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-primary">Next appointment</span>
            <StatusBadge status={s.next.status} />
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-medium text-foreground">
            <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" />
            {when(s.next)}
          </div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground">
            {s.next.service?.name ?? 'Appointment'}
            {s.next.practitioner ? ` · ${s.next.practitioner.name}` : ''}
          </div>
        </div>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">No upcoming appointment.</p>
      )}

      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <Stat label="Visits" value={String(s.visits)} />
        <Stat label="No-shows" value={String(s.noShows)} tone={s.noShows > 0 ? 'warn' : undefined} />
        <Stat label="Last visit" value={s.lastVisit ? formatDayLabel(new Date(s.lastVisit.starts_at), tz) : '—'} />
      </div>

      {!compact && s.recent.length > 0 && (
        <ul className="mt-3 space-y-1.5 border-t border-border/60 pt-3">
          {s.recent.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate text-muted-foreground">
                {formatDayLabel(new Date(a.starts_at), tz)} · {a.service?.name ?? 'Appointment'}
              </span>
              <StatusBadge status={a.status} />
            </li>
          ))}
        </ul>
      )}

      <Link
        href="/clinic/patients"
        className="mt-3 inline-block text-[11px] font-medium text-primary hover:underline"
      >
        Open patient records →
      </Link>

      <AppointmentDialog
        open={booking}
        onOpenChange={setBooking}
        clinic={clinic}
        initialContact={contact}
        onSaved={load}
      />
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'warn' }) {
  return (
    <div className="rounded-md bg-muted/50 px-1 py-1.5">
      <div className={cn('truncate text-sm font-semibold', tone === 'warn' ? 'text-amber-500' : 'text-foreground')}>
        {value}
      </div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
    </div>
  )
}
