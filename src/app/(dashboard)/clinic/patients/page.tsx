'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  CalendarPlus,
  Download,
  FileText,
  Loader2,
  MessageCircle,
  Search,
  Send,
  Trash2,
  Upload,
  UsersRound,
} from 'lucide-react'

import { Button, buttonVariants } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import { APPOINTMENT_SELECT, useClinicData, type AppointmentRow, type ClinicData } from '@/lib/clinic/client'
import { formatDayLabel, formatTime } from '@/lib/clinic/time'
import type { ClinicReport } from '@/lib/clinic/types'
import { AppointmentDialog } from '@/components/clinic/appointment-dialog'
import { EmptyState, Initials, PageHeader, Skeleton, StatusBadge, inputClass } from '@/components/clinic/ui'

interface Patient {
  key: string
  contactId: string | null
  name: string
  phone: string | null
  visits: number
  noShows: number
  lastVisit: AppointmentRow | null
  next: AppointmentRow | null
  viaWhatsApp: boolean
  appointments: AppointmentRow[]
}

const PALETTE = ['#8b5cf6', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#6366f1', '#14b8a6']
const colorFor = (s: string) => PALETTE[[...s].reduce((h, c) => h + c.charCodeAt(0), 0) % PALETTE.length]

export default function ClinicPatientsPage() {
  const { accountId } = useAuth()
  const clinic = useClinicData()
  const tz = clinic.settings.timezone
  const [rows, setRows] = useState<AppointmentRow[] | null>(null)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<'all' | 'upcoming' | 'lapsed'>('all')
  const [open, setOpen] = useState<Patient | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback((): void => {
    if (!accountId) return
    void createClient()
      .from('clinic_appointments')
      .select(APPOINTMENT_SELECT)
      .eq('account_id', accountId)
      .order('starts_at', { ascending: false })
      .limit(3000)
      .then(({ data }) => {
        setRows((data as AppointmentRow[]) ?? [])
        setNow(Date.now())
      })
  }, [accountId])

  useEffect(() => {
    load()
  }, [load])

  const patients = useMemo(() => {
    const map = new Map<string, Patient>()
    for (const a of rows ?? []) {
      const key = a.contact_id ?? `${a.patient_name}|${a.patient_phone ?? ''}`
      let p = map.get(key)
      if (!p) {
        p = {
          key,
          contactId: a.contact_id,
          name: a.patient_name,
          phone: a.patient_phone,
          visits: 0,
          noShows: 0,
          lastVisit: null,
          next: null,
          viaWhatsApp: false,
          appointments: [],
        }
        map.set(key, p)
      }
      p.appointments.push(a)
      if (a.source === 'whatsapp') p.viaWhatsApp = true
      if (a.status === 'completed') {
        p.visits++
        if (!p.lastVisit) p.lastVisit = a
      }
      if (a.status === 'no_show') p.noShows++
      if (['pending', 'confirmed', 'checked_in'].includes(a.status) && new Date(a.starts_at).getTime() > now) p.next = a // rows are desc → ends on the soonest
    }
    return [...map.values()]
  }, [rows, now])

  const visible = patients
    .filter((p) => {
      const t = q.trim().toLowerCase()
      return !t || p.name.toLowerCase().includes(t) || (p.phone ?? '').includes(t.replace(/[^\d]/g, '') || '§')
    })
    .filter((p) => {
      if (filter === 'upcoming') return !!p.next
      if (filter === 'lapsed') {
        const last = p.lastVisit ? new Date(p.lastVisit.starts_at).getTime() : 0
        return !p.next && last > 0 && now - last > 180 * 86_400_000
      }
      return true
    })
    .sort((a, b) => (b.next ? 1 : 0) - (a.next ? 1 : 0) || a.name.localeCompare(b.name))

  const counts = {
    all: patients.length,
    upcoming: patients.filter((p) => p.next).length,
    lapsed: patients.filter((p) => !p.next && p.lastVisit && now - new Date(p.lastVisit.starts_at).getTime() > 180 * 86_400_000).length,
  }

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-5 p-4 sm:p-6">
      <PageHeader
        icon={<UsersRound className="size-5" />}
        eyebrow="Clinic"
        title="Patients"
        description="Visit history, upcoming bookings and shared reports."
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 rounded-lg border border-border bg-card p-0.5">
          {(
            [
              ['all', 'All patients'],
              ['upcoming', 'Upcoming'],
              ['lapsed', 'Due for recall'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={cn(
                'flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors',
                filter === k ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
              <span className="rounded bg-background/70 px-1 text-[10px] tabular-nums">{counts[k]}</span>
            </button>
          ))}
        </div>
        <div className="relative sm:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input className={cn(inputClass, 'pl-9')} placeholder="Search name or phone…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        {rows === null ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<UsersRound className="size-5" />}
            title={patients.length ? 'No patients match' : 'No patients yet'}
            description={patients.length ? 'Try a different search.' : 'Patients appear here after their first booking.'}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                  <th className="px-4 py-3 font-medium">Patient</th>
                  <th className="px-4 py-3 font-medium">Next appointment</th>
                  <th className="px-4 py-3 font-medium">Last visit</th>
                  <th className="px-4 py-3 text-right font-medium">Visits</th>
                  <th className="px-4 py-3 text-right font-medium">No-shows</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {visible.map((p) => (
                  <tr key={p.key} onClick={() => setOpen(p)} className="cursor-pointer transition-colors hover:bg-muted/40">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Initials name={p.name} color={colorFor(p.name)} />
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 truncate font-medium text-foreground">
                            {p.name}
                            {p.viaWhatsApp ? <MessageCircle className="size-3.5 text-emerald-500" aria-label="Books on WhatsApp" /> : null}
                          </p>
                          <p className="text-xs text-muted-foreground tabular-nums">{p.phone ? `+${p.phone}` : 'No phone'}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {p.next ? (
                        <div className="flex items-center gap-2">
                          <span className="size-2 rounded-full" style={{ background: p.next.service?.color ?? '#888' }} />
                          <span className="text-foreground">
                            {formatDayLabel(new Date(p.next.starts_at), tz)} · {formatTime(new Date(p.next.starts_at), tz)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {p.lastVisit ? `${formatDayLabel(new Date(p.lastVisit.starts_at), tz)} · ${p.lastVisit.service?.name ?? ''}` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-foreground tabular-nums">{p.visits}</td>
                    <td className={cn('px-4 py-3 text-right tabular-nums', p.noShows ? 'text-rose-500' : 'text-muted-foreground')}>{p.noShows}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <PatientSheet patient={open} clinic={clinic} onClose={() => setOpen(null)} onChanged={load} />
    </div>
  )
}

function PatientSheet({
  patient,
  clinic,
  onClose,
  onChanged,
}: {
  patient: Patient | null
  clinic: ClinicData
  onClose: () => void
  onChanged: () => void
}) {
  const tz = clinic.settings.timezone
  const contactId = patient?.contactId ?? null
  const [reportState, setReportState] = useState<{ contactId: string | null; list: ClinicReport[] }>({ contactId: null, list: [] })
  const reports = contactId && reportState.contactId === contactId ? reportState.list : []
  const [booking, setBooking] = useState(false)
  const [title, setTitle] = useState('')
  const [uploading, setUploading] = useState(false)
  const [sending, setSending] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const loadReports = useCallback((): void => {
    if (!contactId) return
    void createClient()
      .from('clinic_reports')
      .select('*')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false })
      .then(({ data }) => setReportState({ contactId, list: (data as ClinicReport[]) ?? [] }))
  }, [contactId])

  useEffect(() => {
    loadReports()
  }, [loadReports])

  async function upload(file: File) {
    if (!patient?.contactId) return
    if (!title.trim()) {
      toast.error('Give the report a title first, e.g. “Panoramic X-ray”.')
      return
    }
    setUploading(true)
    const form = new FormData()
    form.set('file', file)
    form.set('contact_id', patient.contactId)
    form.set('title', title.trim())
    const res = await fetch('/api/clinic/reports', { method: 'POST', body: form })
    setUploading(false)
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      toast.error(body.error ?? 'Upload failed')
      return
    }
    setTitle('')
    toast.success('Report saved — the patient can now get it from the WhatsApp menu')
    loadReports()
  }

  async function send(id: string) {
    setSending(id)
    const res = await fetch(`/api/clinic/reports/${id}`, { method: 'POST' })
    setSending(null)
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    if (res.ok) toast.success('Sent on WhatsApp')
    else toast.error(body.error ?? 'Could not send')
    loadReports()
  }

  async function remove(id: string) {
    const res = await fetch(`/api/clinic/reports/${id}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success('Report deleted')
      loadReports()
    }
  }

  const p = patient
  return (
    <Sheet open={!!p} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-lg">
        {p ? (
          <>
            <SheetHeader className="border-b border-border p-6">
              <div className="flex items-center gap-4">
                <Initials name={p.name} color={colorFor(p.name)} size="lg" />
                <div className="min-w-0">
                  <SheetTitle className="text-lg">{p.name}</SheetTitle>
                  <SheetDescription className="tabular-nums">{p.phone ? `+${p.phone}` : 'No phone on file'}</SheetDescription>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2">
                <MiniStat label="Visits" value={p.visits} />
                <MiniStat label="Booked" value={p.appointments.length} />
                <MiniStat label="No-shows" value={p.noShows} danger={p.noShows > 0} />
              </div>
              <div className="mt-3 flex gap-2">
                <Button size="sm" onClick={() => setBooking(true)}>
                  <CalendarPlus /> Book again
                </Button>
                {p.appointments.find((a) => a.conversation_id) ? (
                  <Link
                    href={`/inbox?c=${p.appointments.find((a) => a.conversation_id)!.conversation_id}`}
                    className={buttonVariants({ variant: 'outline', size: 'sm' })}
                  >
                    <MessageCircle /> WhatsApp chat
                  </Link>
                ) : null}
              </div>
            </SheetHeader>

            <section className="border-b border-border p-6">
              <h3 className="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Appointments</h3>
              <ol className="relative space-y-3 border-l border-border pl-5">
                {p.appointments.slice(0, 20).map((a) => (
                  <li key={a.id} className="relative">
                    <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full ring-4 ring-popover" style={{ background: a.service?.color ?? '#888' }} />
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">{a.service?.name ?? 'Appointment'}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatDayLabel(new Date(a.starts_at), tz)} · {formatTime(new Date(a.starts_at), tz)} · {a.practitioner?.name}
                        </p>
                      </div>
                      <StatusBadge status={a.status} />
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            <section className="p-6">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Reports & documents</h3>
                <span className="text-[11px] text-muted-foreground">Patients can fetch these from WhatsApp</span>
              </div>
              {p.contactId ? (
                <>
                  <div className="mb-4 flex gap-2">
                    <input className={inputClass} placeholder="Title, e.g. Panoramic X-ray" maxLength={72} value={title} onChange={(e) => setTitle(e.target.value)} />
                    <input
                      ref={fileRef}
                      type="file"
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) void upload(f)
                        e.target.value = ''
                      }}
                    />
                    <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={uploading}>
                      {uploading ? <Loader2 className="animate-spin" /> : <Upload />} Upload
                    </Button>
                  </div>
                  {reports.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                      No reports yet. Upload x-rays, prescriptions or treatment plans (PDF or image).
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {reports.map((r) => (
                        <li key={r.id} className="flex items-center gap-3 rounded-xl border border-border bg-card-2 px-3 py-2.5">
                          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <FileText className="size-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-foreground">{r.title}</p>
                            <p className="truncate text-[11px] text-muted-foreground">
                              {formatDayLabel(new Date(r.created_at), tz)} · {(r.size_bytes / 1024).toFixed(0)} KB
                              {r.last_sent_at ? ' · sent' : ''}
                            </p>
                          </div>
                          <a href={`/api/clinic/reports/${r.id}`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} aria-label="Open">
                            <Download />
                          </a>
                          <Button variant="ghost" size="icon-sm" onClick={() => send(r.id)} disabled={sending === r.id} aria-label="Send on WhatsApp">
                            {sending === r.id ? <Loader2 className="animate-spin" /> : <Send />}
                          </Button>
                          <Button variant="ghost" size="icon-sm" onClick={() => remove(r.id)} aria-label="Delete">
                            <Trash2 />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <p className="text-xs text-muted-foreground">Link this patient to a WhatsApp contact to share reports.</p>
              )}
            </section>

            <AppointmentDialog
              open={booking}
              onOpenChange={setBooking}
              clinic={clinic}
              initialContact={p.contactId ? { id: p.contactId, name: p.name, phone: p.phone ?? '' } : null}
              onSaved={onChanged}
            />
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function MiniStat({ label, value, danger }: { label: string; value: number; danger?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-card-2 px-3 py-2">
      <p className="text-[10px] tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className={cn('text-lg font-semibold tabular-nums', danger ? 'text-rose-500' : 'text-foreground')}>{value}</p>
    </div>
  )
}
