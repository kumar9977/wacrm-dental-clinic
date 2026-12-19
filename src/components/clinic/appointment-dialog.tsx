'use client'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { CalendarPlus, Loader2, MessageCircle, Search, UserPlus, X } from 'lucide-react'

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import { practitionersForService, slotsForDay, type BusyInterval } from '@/lib/clinic/slots'
import { addDaysToKey, dateKeyIn, formatTime, toMinutes, weekdayOfKey, zonedParts, zonedToUtc } from '@/lib/clinic/time'
import { formatPrice } from '@/lib/clinic/format'
import { LIVE_STATUSES, type AppointmentSource, type ClinicSettings } from '@/lib/clinic/types'
import {
  kickClinicEvents,
  appointmentErrorMessage,
  notifyPatient,
  type AppointmentRow,
  type ClinicData,
} from '@/lib/clinic/client'
import { Field, NativeSelect, inputClass } from './ui'

interface ContactHit {
  id: string
  name: string | null
  phone: string
}

export interface AppointmentDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  clinic: ClinicData
  /** Edit this appointment; omit to create. */
  appointment?: AppointmentRow | null
  /** Prefill for create (e.g. clicked calendar cell). */
  initialStart?: Date | null
  initialPractitionerId?: string | null
  initialContact?: ContactHit | null
  onSaved: () => void
}

export function AppointmentDialog(props: AppointmentDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto border-border bg-popover p-0 sm:max-w-2xl">
        {props.open ? <AppointmentForm {...props} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function AppointmentForm({
  onOpenChange,
  clinic,
  appointment,
  initialStart,
  initialPractitionerId,
  initialContact,
  onSaved,
}: AppointmentDialogProps) {
  const { accountId, user } = useAuth()
  const tz = clinic.settings.timezone
  const isEdit = !!appointment
  const activeServices = clinic.services.filter((s) => s.active || s.id === appointment?.service_id)

  const [contact, setContact] = useState<ContactHit | null>(
    appointment?.contact_id
      ? { id: appointment.contact_id, name: appointment.patient_name, phone: appointment.patient_phone ?? '' }
      : (initialContact ?? null),
  )
  const [newPatient, setNewPatient] = useState(isEdit && !appointment?.contact_id)
  const [patientName, setPatientName] = useState(appointment?.patient_name ?? initialContact?.name ?? '')
  const [patientPhone, setPatientPhone] = useState(appointment?.patient_phone ?? '')
  const [serviceId, setServiceId] = useState(appointment?.service_id ?? activeServices[0]?.id ?? '')
  const [practitionerId, setPractitionerId] = useState(
    appointment?.practitioner_id ?? initialPractitionerId ?? 'any',
  )
  const start0 = appointment ? new Date(appointment.starts_at) : (initialStart ?? null)
  const [dateKey, setDateKey] = useState(() => (start0 ? dateKeyIn(start0, tz) : nextOpenDateKey(clinic.settings)))
  const [time, setTime] = useState(
    start0
      ? new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(start0)
      : '',
  )
  const [source, setSource] = useState<AppointmentSource>(appointment?.source ?? 'dashboard')
  const [notes, setNotes] = useState(appointment?.notes ?? '')
  const [notify, setNotify] = useState(true)
  const [busy, setBusy] = useState<BusyInterval[]>([])
  const [saving, setSaving] = useState(false)

  const service = clinic.services.find((s) => s.id === serviceId)
  const duration = service?.duration_minutes ?? 30
  const eligible = useMemo(
    () => practitionersForService(clinic.practitioners, serviceId || null),
    [clinic.practitioners, serviceId],
  )

  // Busy intervals for the chosen day, excluding this appointment.
  useEffect(() => {
    if (!accountId || !dateKey) return
    const from = zonedToUtc(dateKey, '00:00', tz)
    const to = new Date(from.getTime() + 36 * 3_600_000)
    const db = createClient()
    let cancelled = false
    void Promise.all([
      db
        .from('clinic_appointments')
        .select('id, practitioner_id, starts_at, ends_at')
        .eq('account_id', accountId)
        .in('status', LIVE_STATUSES)
        .lt('starts_at', to.toISOString())
        .gt('ends_at', from.toISOString()),
      db
        .from('clinic_blocked_times')
        .select('practitioner_id, starts_at, ends_at')
        .eq('account_id', accountId)
        .lt('starts_at', to.toISOString())
        .gt('ends_at', from.toISOString()),
    ]).then(([a, b]) => {
      if (cancelled) return
      const rows = [...(a.data ?? []).filter((r) => r.id !== appointment?.id), ...(b.data ?? [])]
      setBusy(
        rows.map((r) => ({ practitioner_id: r.practitioner_id, start: new Date(r.starts_at), end: new Date(r.ends_at) })),
      )
    })
    return () => {
      cancelled = true
    }
  }, [accountId, dateKey, tz, appointment?.id])

  const candidates = practitionerId === 'any' ? eligible : eligible.filter((p) => p.id === practitionerId)
  const slots = useMemo(
    () =>
      slotsForDay({
        rules: { ...clinic.settings, min_notice_minutes: 0 },
        dateKey,
        durationMinutes: duration,
        practitioners: candidates,
        busy,
        now: new Date(),
      }),
    [clinic.settings, dateKey, duration, candidates, busy],
  )

  const selectedSlot = slots.find(
    (s) =>
      new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
        s.start,
      ) === time,
  )

  async function save() {
    if (!accountId || !user) return
    const name = (contact && !newPatient ? (patientName || contact.name) : patientName)?.trim() ?? ''
    if (!name) return toast.error('Add the patient’s name.')
    if (!serviceId) return toast.error('Choose a service.')
    if (!/^\d{2}:\d{2}$/.test(time)) return toast.error('Pick a time.')
    const resolvedPractitioner =
      practitionerId === 'any' ? (selectedSlot?.practitioner_ids[0] ?? eligible[0]?.id) : practitionerId
    if (!resolvedPractitioner) return toast.error('Add a dentist in Clinic setup first.')

    setSaving(true)
    const db = createClient()
    try {
      let contactId = newPatient ? null : (contact?.id ?? null)
      if (newPatient && patientPhone.trim()) {
        const digits = patientPhone.replace(/[^\d]/g, '')
        if (digits.length < 8) {
          toast.error('Enter the phone with country code, e.g. 919876543210.')
          return
        }
        const existing = await db
          .from('contacts')
          .select('id')
          .eq('account_id', accountId)
          .eq('phone', digits)
          .maybeSingle()
        if (existing.data) contactId = existing.data.id
        else {
          const created = await db
            .from('contacts')
            .insert({ account_id: accountId, user_id: user.id, name, phone: digits })
            .select('id')
            .single()
          if (created.error) throw created.error
          contactId = created.data.id
        }
      }

      const starts = zonedToUtc(dateKey, time, tz)
      const ends = new Date(starts.getTime() + duration * 60_000)
      const row = {
        account_id: accountId,
        contact_id: contactId,
        service_id: serviceId,
        practitioner_id: resolvedPractitioner,
        patient_name: name,
        patient_phone: newPatient ? patientPhone.replace(/[^\d]/g, '') || null : (contact?.phone ?? null),
        starts_at: starts.toISOString(),
        ends_at: ends.toISOString(),
        source,
        notes: notes.trim() || null,
      }

      let id = appointment?.id
      const moved = isEdit && appointment!.starts_at !== row.starts_at
      if (isEdit) {
        const { error } = await db
          .from('clinic_appointments')
          .update({
            ...row,
            ...(moved ? { reminder_sent_at: null, reschedule_count: (appointment!.reschedule_count ?? 0) + 1 } : {}),
          })
          .eq('id', appointment!.id)
        if (error) {
          toast.error(appointmentErrorMessage(error))
          return
        }
      } else {
        const { data, error } = await db
          .from('clinic_appointments')
          .insert({ ...row, status: 'confirmed', created_by: user.id })
          .select('id')
          .single()
        if (error) {
          toast.error(appointmentErrorMessage(error))
          return
        }
        id = data.id
      }

      toast.success(isEdit ? 'Appointment updated' : 'Appointment booked')
      kickClinicEvents()
      if (notify && contactId && id && (!isEdit || moved)) {
        const r = await notifyPatient(id, isEdit ? 'rescheduled' : 'created')
        if (r.ok) toast.success('Patient notified on WhatsApp')
        else toast.message('Saved, but WhatsApp wasn’t sent', { description: r.error })
      }
      onSaved()
      onOpenChange(false)
    } catch (err) {
      toast.error(appointmentErrorMessage(err as { code?: string; message?: string }))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col">
      <DialogHeader className="border-b border-border px-6 pt-6 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <CalendarPlus className="size-5" />
          </div>
          <div>
            <DialogTitle>{isEdit ? 'Edit appointment' : 'New appointment'}</DialogTitle>
            <DialogDescription>
              {isEdit ? 'Move, reassign or update the booking.' : 'Book a patient in from the front desk.'}
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <div className="grid gap-5 px-6 py-5">
        {/* Patient */}
        <div className="grid gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">Patient</span>
            {!isEdit ? (
              <button
                type="button"
                onClick={() => {
                  setNewPatient((v) => !v)
                  setContact(null)
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                {newPatient ? (
                  <>
                    <Search className="size-3" /> Find existing patient
                  </>
                ) : (
                  <>
                    <UserPlus className="size-3" /> New patient
                  </>
                )}
              </button>
            ) : null}
          </div>
          {newPatient ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                className={inputClass}
                placeholder="Full name"
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
              />
              <input
                className={inputClass}
                placeholder="WhatsApp number with country code"
                inputMode="tel"
                value={patientPhone}
                onChange={(e) => setPatientPhone(e.target.value)}
              />
            </div>
          ) : contact ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card-2 px-3 py-2">
              <div className="min-w-0">
                <input
                  className="w-full bg-transparent text-sm font-medium text-foreground outline-none"
                  value={patientName || contact.name || ''}
                  onChange={(e) => setPatientName(e.target.value)}
                  aria-label="Patient name"
                />
                <p className="text-xs text-muted-foreground">+{contact.phone}</p>
              </div>
              {!isEdit ? (
                <Button variant="ghost" size="icon-sm" onClick={() => setContact(null)} aria-label="Change patient">
                  <X />
                </Button>
              ) : null}
            </div>
          ) : (
            <ContactSearch
              accountId={accountId}
              onPick={(c) => {
                setContact(c)
                setPatientName(c.name ?? '')
              }}
            />
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Service">
            <NativeSelect value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
              {activeServices.length === 0 ? <option value="">No services yet</option> : null}
              {activeServices.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.duration_minutes} min
                  {s.price != null ? ` · ${formatPrice(s.price, clinic.settings.currency)}` : ''}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Dentist">
            <NativeSelect value={practitionerId} onChange={(e) => setPractitionerId(e.target.value)}>
              <option value="any">First available</option>
              {eligible.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Date">
            <input type="date" className={inputClass} value={dateKey} onChange={(e) => setDateKey(e.target.value)} />
          </Field>
          <Field label="Time" hint="Pick a suggested slot below or type any time.">
            <input type="time" className={inputClass} value={time} step={300} onChange={(e) => setTime(e.target.value)} />
          </Field>
        </div>

        <div className="grid gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">Free slots</span>
            <span className="text-[11px] text-muted-foreground">
              {slots.length} available · {duration} min
            </span>
          </div>
          {slots.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
              No free slots this day for the chosen dentist. You can still type a time manually.
            </p>
          ) : (
            <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto pr-1">
              {slots.map((s) => {
                const hhmm = new Intl.DateTimeFormat('en-GB', {
                  timeZone: tz,
                  hour: '2-digit',
                  minute: '2-digit',
                  hourCycle: 'h23',
                }).format(s.start)
                const active = hhmm === time
                return (
                  <button
                    key={s.start.toISOString()}
                    type="button"
                    onClick={() => setTime(hhmm)}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors',
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-card-2 text-foreground hover:border-primary/50',
                    )}
                  >
                    {formatTime(s.start, tz)}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
          <Field label="Booked via">
            <NativeSelect value={source} onChange={(e) => setSource(e.target.value as AppointmentSource)}>
              <option value="dashboard">Front desk</option>
              <option value="phone">Phone call</option>
              <option value="walk_in">Walk-in</option>
              <option value="whatsapp">WhatsApp</option>
            </NativeSelect>
          </Field>
          <Field label="Notes">
            <input
              className={inputClass}
              placeholder="Allergies, treatment notes…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </div>
      </div>

      <div className="flex flex-col-reverse gap-3 border-t border-border bg-card/40 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="size-4 accent-[var(--primary)]"
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
          />
          <MessageCircle className="size-3.5 text-emerald-500" />
          Notify patient on WhatsApp
        </label>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : null}
            {isEdit ? 'Save changes' : 'Book appointment'}
          </Button>
        </div>
      </div>
    </div>
  )
}

function ContactSearch({ accountId, onPick }: { accountId: string | null; onPick: (c: ContactHit) => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<ContactHit[]>([])

  useEffect(() => {
    if (!accountId) return
    const term = q.trim()
    const handle = window.setTimeout(async () => {
      let query = createClient().from('contacts').select('id, name, phone').eq('account_id', accountId).limit(6)
      if (term) {
        const safe = term.replace(/[%,()]/g, '')
        query = query.or(`name.ilike.%${safe}%,phone.ilike.%${safe.replace(/[^\d]/g, '') || safe}%`)
      } else {
        query = query.order('updated_at', { ascending: false })
      }
      const { data } = await query
      setHits((data as ContactHit[]) ?? [])
    }, 200)
    return () => window.clearTimeout(handle)
  }, [q, accountId])

  return (
    <div className="rounded-xl border border-border bg-card-2">
      <div className="flex items-center gap-2 border-b border-border px-3">
        <Search className="size-4 text-muted-foreground" />
        <input
          autoFocus
          className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          placeholder="Search patients by name or phone…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <ul className="max-h-44 overflow-y-auto p-1">
        {hits.length === 0 ? (
          <li className="px-3 py-3 text-xs text-muted-foreground">No matches — use “New patient”.</li>
        ) : (
          hits.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                onClick={() => onPick(h)}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
              >
                <span className="font-medium text-foreground">{h.name || 'Unnamed'}</span>
                <span className="text-xs text-muted-foreground tabular-nums">+{h.phone}</span>
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  )
}

/** Today if the clinic is still taking bookings today, otherwise the next open day. */
function nextOpenDateKey(settings: ClinicSettings): string {
  const now = new Date()
  const tz = settings.timezone
  const today = dateKeyIn(now, tz)
  const p = zonedParts(now, tz)
  const nowMins = p.hour * 60 + p.minute
  for (let i = 0; i < 14; i++) {
    const key = addDaysToKey(today, i)
    const h = settings.opening_hours[String(weekdayOfKey(key))]
    if (!h || h.closed || !h.open || !h.close) continue
    if (i === 0 && nowMins + 30 > toMinutes(h.close)) continue
    return key
  }
  return today
}
