'use client'

import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import {
  BellRing,
  CalendarClock,
  Check,
  CheckCheck,
  Clock,
  LogIn,
  MessageCircle,
  NotebookPen,
  Pencil,
  Phone,
  Stethoscope,
  UserX,
  XCircle,
} from 'lucide-react'

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button, buttonVariants } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { formatDateTime, formatTime } from '@/lib/clinic/time'
import { formatPrice } from '@/lib/clinic/format'
import type { AppointmentStatus } from '@/lib/clinic/types'
import { appointmentErrorMessage, kickClinicEvents, notifyPatient, type AppointmentRow, type ClinicData } from '@/lib/clinic/client'
import { Initials, SourceBadge, StatusBadge, inputClass } from './ui'

export function AppointmentSheet({
  appointment,
  clinic,
  onClose,
  onEdit,
  onChanged,
}: {
  appointment: AppointmentRow | null
  clinic: ClinicData
  onClose: () => void
  onEdit: (a: AppointmentRow) => void
  onChanged: () => void
}) {
  return (
    <Sheet open={!!appointment} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
        {appointment ? (
          <SheetBody
            key={appointment.id + appointment.updated_at}
            appointment={appointment}
            clinic={clinic}
            onEdit={onEdit}
            onChanged={onChanged}
            onClose={onClose}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function SheetBody({
  appointment: a,
  clinic,
  onEdit,
  onChanged,
  onClose,
}: {
  appointment: AppointmentRow
  clinic: ClinicData
  onEdit: (a: AppointmentRow) => void
  onChanged: () => void
  onClose: () => void
}) {
  const tz = clinic.settings.timezone
  const [busy, setBusy] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [reason, setReason] = useState('')
  const [now] = useState(() => Date.now())
  const start = new Date(a.starts_at)
  const end = new Date(a.ends_at)
  const past = end.getTime() < now
  const live = ['pending', 'confirmed', 'checked_in'].includes(a.status)

  async function setStatus(status: AppointmentStatus, extra: Record<string, unknown> = {}, notice?: 'confirmed' | 'cancelled') {
    setBusy(status)
    const { error } = await createClient()
      .from('clinic_appointments')
      .update({ status, ...extra })
      .eq('id', a.id)
    setBusy(null)
    if (error) return toast.error(appointmentErrorMessage(error))
    toast.success(`Marked as ${status.replace('_', ' ')}`)
    kickClinicEvents()
    if (notice && a.contact_id) {
      const r = await notifyPatient(a.id, notice)
      if (r.ok) toast.success('Patient notified on WhatsApp')
      else toast.message('WhatsApp not sent', { description: r.error })
    }
    onChanged()
    if (status === 'cancelled') onClose()
  }

  async function remind() {
    setBusy('remind')
    const r = await notifyPatient(a.id, 'reminder')
    setBusy(null)
    if (r.ok) toast.success('Reminder sent on WhatsApp')
    else toast.error(r.error)
  }

  const color = a.service?.color ?? '#8b5cf6'

  return (
    <div className="flex h-full flex-col">
      <div className="relative overflow-hidden border-b border-border px-6 pt-6 pb-5">
        <div className="pointer-events-none absolute inset-0 opacity-25" style={{ background: `radial-gradient(120% 90% at 100% 0%, ${color}, transparent 60%)` }} />
        <SheetHeader className="relative gap-3 p-0">
          <div className="flex items-center gap-2">
            <StatusBadge status={a.status} />
            <SourceBadge source={a.source} />
          </div>
          <SheetTitle className="text-lg">{a.patient_name}</SheetTitle>
          <SheetDescription className="flex items-center gap-1.5">
            <CalendarClock className="size-3.5" />
            {formatDateTime(start, tz)} – {formatTime(end, tz)}
          </SheetDescription>
        </SheetHeader>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
        <dl className="grid gap-3 text-sm">
          <Row icon={<Stethoscope className="size-4" />} label="Service">
            <span className="inline-flex items-center gap-2">
              <span className="size-2.5 rounded-full" style={{ background: color }} />
              {a.service?.name ?? 'Service removed'}
              {a.service?.price != null ? (
                <span className="text-muted-foreground">· {formatPrice(a.service.price, clinic.settings.currency)}</span>
              ) : null}
            </span>
          </Row>
          <Row icon={<Clock className="size-4" />} label="Duration">
            {Math.round((end.getTime() - start.getTime()) / 60_000)} min
          </Row>
          <Row icon={<Initials name={a.practitioner?.name ?? '?'} color={a.practitioner?.color} size="sm" />} label="Dentist">
            {a.practitioner?.name ?? '—'}
          </Row>
          {a.patient_phone ? (
            <Row icon={<Phone className="size-4" />} label="WhatsApp">
              <span className="tabular-nums">+{a.patient_phone}</span>
            </Row>
          ) : null}
          {a.notes ? (
            <Row icon={<NotebookPen className="size-4" />} label="Notes">
              <span className="whitespace-pre-wrap">{a.notes}</span>
            </Row>
          ) : null}
          {a.cancel_reason ? (
            <Row icon={<XCircle className="size-4" />} label="Cancel reason">
              {a.cancel_reason}
            </Row>
          ) : null}
          {a.reminder_sent_at ? (
            <Row icon={<BellRing className="size-4" />} label="Reminder">
              Sent {formatDateTime(new Date(a.reminder_sent_at), tz)}
            </Row>
          ) : null}
        </dl>

        {live ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Update status</p>
            <div className="grid grid-cols-2 gap-2">
              {a.status === 'pending' ? (
                <ActionButton icon={<Check />} onClick={() => setStatus('confirmed', {}, 'confirmed')} loading={busy === 'confirmed'} tone="sky">
                  Confirm
                </ActionButton>
              ) : null}
              {a.status !== 'checked_in' ? (
                <ActionButton icon={<LogIn />} onClick={() => setStatus('checked_in')} loading={busy === 'checked_in'} tone="violet">
                  Check in
                </ActionButton>
              ) : null}
              <ActionButton icon={<CheckCheck />} onClick={() => setStatus('completed')} loading={busy === 'completed'} tone="emerald">
                Complete
              </ActionButton>
              {past || a.status !== 'checked_in' ? (
                <ActionButton icon={<UserX />} onClick={() => setStatus('no_show')} loading={busy === 'no_show'} tone="rose">
                  No-show
                </ActionButton>
              ) : null}
            </div>
          </div>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setStatus('confirmed')} disabled={!!busy || past}>
            Restore as confirmed
          </Button>
        )}

        {cancelling ? (
          <div className="space-y-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
            <p className="text-xs font-medium text-foreground">Cancel this appointment?</p>
            <input
              className={inputClass}
              placeholder="Reason (optional)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setCancelling(false)}>
                Keep
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setStatus('cancelled', { cancel_reason: reason.trim() || 'Cancelled by clinic' }, 'cancelled')}
                disabled={busy === 'cancelled'}
              >
                Cancel & notify patient
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-2 border-t border-border p-4">
        <Button variant="outline" onClick={() => onEdit(a)}>
          <Pencil /> Edit / move
        </Button>
        {a.conversation_id ? (
          <Link href={`/inbox?c=${a.conversation_id}`} className={buttonVariants({ variant: 'outline' })}>
            <MessageCircle /> Open chat
          </Link>
        ) : (
          <Button variant="outline" onClick={remind} disabled={!a.contact_id || !live || busy === 'remind'}>
            <BellRing /> Send reminder
          </Button>
        )}
        {a.conversation_id && live ? (
          <Button variant="outline" onClick={remind} disabled={busy === 'remind'}>
            <BellRing /> Send reminder
          </Button>
        ) : null}
        {live && !cancelling ? (
          <Button variant="destructive" onClick={() => setCancelling(true)}>
            <XCircle /> Cancel
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function Row({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        {icon}
      </div>
      <div className="min-w-0">
        <dt className="text-[11px] text-muted-foreground">{label}</dt>
        <dd className="text-foreground">{children}</dd>
      </div>
    </div>
  )
}

const TONES = {
  sky: 'hover:border-sky-500/50 hover:bg-sky-500/10 [&_svg]:text-sky-500',
  violet: 'hover:border-violet-500/50 hover:bg-violet-500/10 [&_svg]:text-violet-500',
  emerald: 'hover:border-emerald-500/50 hover:bg-emerald-500/10 [&_svg]:text-emerald-500',
  rose: 'hover:border-rose-500/50 hover:bg-rose-500/10 [&_svg]:text-rose-500',
}

function ActionButton({
  icon,
  children,
  onClick,
  loading,
  tone,
}: {
  icon: React.ReactNode
  children: React.ReactNode
  onClick: () => void
  loading?: boolean
  tone: keyof typeof TONES
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className={`flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card-2 text-sm font-medium text-foreground transition-colors disabled:opacity-50 [&_svg]:size-4 ${TONES[tone]}`}
    >
      {icon}
      {children}
    </button>
  )
}
