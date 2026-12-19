'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  ArrowRight,
  CalendarCheck2,
  CalendarDays,
  Check,
  CheckCheck,
  Copy,
  Globe,
  HeartPulse,
  LogIn,
  MessageCircle,
  Plus,
  TrendingUp,
  UserX,
  Wallet,
} from 'lucide-react'

import { Button, buttonVariants } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import {
  kickClinicEvents,
  appointmentErrorMessage,
  fetchAppointments,
  useAppointmentsRealtime,
  useClinicData,
  type AppointmentRow,
} from '@/lib/clinic/client'
import { addDaysToKey, dateKeyIn, formatTime, zonedToUtc } from '@/lib/clinic/time'
import { firstName, formatPrice } from '@/lib/clinic/format'
import type { AppointmentStatus } from '@/lib/clinic/types'
import { BookingsChart, ServiceDonut, type DayBucket } from '@/components/clinic/charts'
import { AppointmentSheet } from '@/components/clinic/appointment-sheet'
import { AppointmentDialog } from '@/components/clinic/appointment-dialog'
import { SetupBanner } from '@/components/clinic/setup-banner'
import { EmptyState, Initials, Panel, Skeleton, StatTile, StatusBadge } from '@/components/clinic/ui'

const LIVE: AppointmentStatus[] = ['pending', 'confirmed', 'checked_in']

export default function ClinicOverviewPage() {
  const { accountId, profile } = useAuth()
  const clinic = useClinicData()
  const tz = clinic.settings.timezone
  const [appts, setAppts] = useState<AppointmentRow[] | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [editing, setEditing] = useState<AppointmentRow | null>(null)
  const [creating, setCreating] = useState(false)

  const today = dateKeyIn(new Date(now), tz)

  const load = useCallback((): void => {
    if (!accountId || clinic.loading) return
    const from = zonedToUtc(addDaysToKey(today, -29), '00:00', tz)
    const to = zonedToUtc(addDaysToKey(today, 15), '00:00', tz)
    fetchAppointments(accountId, from, to)
      .then((rows) => {
        setAppts(rows)
        setNow(Date.now())
      })
      .catch((e) => {
        console.error(e)
        setAppts([])
      })
  }, [accountId, clinic.loading, today, tz])

  useEffect(() => {
    load()
  }, [load])
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(t)
  }, [])
  useAppointmentsRealtime(accountId, load)
  const selected = (appts ?? []).find((a) => a.id === selectedId) ?? null

  const stats = useMemo(() => {
    const all = appts ?? []
    const keyOf = (a: AppointmentRow) => dateKeyIn(new Date(a.starts_at), tz)
    const todays = all.filter((a) => keyOf(a) === today && a.status !== 'cancelled')
    const weekEnd = addDaysToKey(today, 7)
    const upcoming7 = all.filter((a) => LIVE.includes(a.status) && keyOf(a) >= today && keyOf(a) < weekEnd)
    const past30 = all.filter((a) => new Date(a.starts_at).getTime() < now && keyOf(a) >= addDaysToKey(today, -29))
    const created30 = all.filter((a) => new Date(a.created_at).getTime() > now - 30 * 86_400_000)
    const viaWa = created30.filter((a) => a.source === 'whatsapp').length
    const attendedOrNoShow = past30.filter((a) => ['completed', 'no_show', 'checked_in'].includes(a.status))
    const noShows = past30.filter((a) => a.status === 'no_show').length
    const revenueWeek = upcoming7.reduce((sum, a) => sum + (a.service?.price ?? 0), 0)
    const pending = all.filter((a) => a.status === 'pending' && new Date(a.starts_at).getTime() > now)

    const days: DayBucket[] = []
    for (let i = -13; i <= 7; i++) {
      const key = addDaysToKey(today, i)
      const inDay = all.filter((a) => keyOf(a) === key && a.status !== 'cancelled')
      days.push({
        label: new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short' }).format(zonedToUtc(key, '12:00', tz)),
        whatsapp: inDay.filter((a) => a.source === 'whatsapp').length,
        desk: inDay.filter((a) => a.source !== 'whatsapp').length,
        isToday: i === 0,
        future: i > 0,
      })
    }

    const mix = new Map<string, { name: string; value: number; color: string }>()
    for (const a of past30.filter((x) => x.status !== 'cancelled')) {
      const k = a.service?.id ?? 'other'
      const cur = mix.get(k) ?? { name: a.service?.name ?? 'Other', value: 0, color: a.service?.color ?? '#94a3b8' }
      cur.value++
      mix.set(k, cur)
    }

    const load = clinic.practitioners
      .filter((p) => p.active)
      .map((p) => {
        const mine = upcoming7.filter((a) => a.practitioner_id === p.id)
        const minutes = mine.reduce((s, a) => s + (new Date(a.ends_at).getTime() - new Date(a.starts_at).getTime()) / 60_000, 0)
        return { p, count: mine.length, hours: minutes / 60 }
      })
    const maxHours = Math.max(1, ...load.map((l) => l.hours))

    return {
      todays: todays.sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
      todayDone: todays.filter((a) => a.status === 'completed').length,
      upcoming7: upcoming7.length,
      viaWa,
      waShare: created30.length ? Math.round((viaWa / created30.length) * 100) : 0,
      noShowRate: attendedOrNoShow.length ? Math.round((noShows / attendedOrNoShow.length) * 100) : 0,
      noShows,
      revenueWeek,
      pending,
      days,
      mix: [...mix.values()].sort((a, b) => b.value - a.value),
      mixTotal: [...mix.values()].reduce((s, m) => s + m.value, 0),
      load,
      maxHours,
    }
  }, [appts, tz, today, now, clinic.practitioners])

  async function quickStatus(a: AppointmentRow, status: AppointmentStatus) {
    const { error } = await createClient().from('clinic_appointments').update({ status }).eq('id', a.id)
    if (error) return toast.error(appointmentErrorMessage(error))
    toast.success(`${a.patient_name}: ${status.replace('_', ' ')}`)
    kickClinicEvents()
    load()
  }

  const waNumber = (clinic.settings.whatsapp_number ?? '').replace(/[^\d]/g, '')
  const waLink = waNumber ? `https://wa.me/${waNumber}?text=${encodeURIComponent('hi')}` : null
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date(now)))
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const first = firstName(profile?.full_name)
  const loading = appts === null || clinic.loading

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-6 p-4 sm:p-6">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-3xl border border-border bg-card px-6 py-6 sm:px-8">
        <div className="pointer-events-none absolute -top-24 -right-20 size-80 rounded-full bg-primary/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-1/3 size-72 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <HeartPulse className="size-3.5 text-primary" />
              {clinic.settings.clinic_name} ·{' '}
              {new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(now))}
            </p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {greeting}
              {first ? `, ${first}` : ''} 👋
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {loading ? 'Loading today’s schedule…' : stats.todays.length === 0
                ? 'No appointments today yet.'
                : `${stats.todays.length} ${stats.todays.length === 1 ? 'patient' : 'patients'} today · ${stats.todayDone} seen so far${stats.pending.length ? ` · ${stats.pending.length} awaiting confirmation` : ''}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" onClick={() => setCreating(true)}>
              <Plus /> New appointment
            </Button>
            <Link href="/clinic/calendar" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
              <CalendarDays /> Open calendar
            </Link>
          </div>
        </div>
      </div>

      {clinic.needsSetup && !clinic.loading ? <SetupBanner /> : null}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {loading ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[118px] rounded-2xl" />)
        ) : (
          <>
            <StatTile label="Today" value={stats.todays.length} hint={`${stats.todayDone} completed`} icon={<CalendarCheck2 className="size-4" />}>
              <Progress value={stats.todays.length ? (stats.todayDone / stats.todays.length) * 100 : 0} />
            </StatTile>
            <StatTile
              label="Next 7 days"
              value={stats.upcoming7}
              hint={stats.revenueWeek ? `${formatPrice(stats.revenueWeek, clinic.settings.currency)} expected` : 'booked appointments'}
              icon={<Wallet className="size-4" />}
              tone="sky"
            />
            <StatTile
              label="Booked on WhatsApp"
              value={`${stats.waShare}%`}
              hint={`${stats.viaWa} self-bookings in 30 days`}
              icon={<MessageCircle className="size-4" />}
              tone="emerald"
            />
            <StatTile
              label="No-show rate"
              value={`${stats.noShowRate}%`}
              hint={`${stats.noShows} missed in 30 days`}
              icon={<UserX className="size-4" />}
              tone={stats.noShowRate > 10 ? 'rose' : 'amber'}
            />
          </>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        {/* Today */}
        <Panel
          title="Today’s schedule"
          description="Check patients in and out as they arrive."
          action={
            <Link href="/clinic/calendar" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
              Calendar <ArrowRight className="size-3" />
            </Link>
          }
          bodyClassName="p-0"
        >
          {loading ? (
            <div className="space-y-2 p-5">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-14" />
              ))}
            </div>
          ) : stats.todays.length === 0 ? (
            <EmptyState
              icon={<CalendarDays className="size-5" />}
              title="A quiet day"
              description="New WhatsApp bookings will appear here instantly."
              action={
                <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
                  <Plus /> Add appointment
                </Button>
              }
            />
          ) : (
            <ol className="relative divide-y divide-border/70">
              {stats.todays.map((a) => {
                const start = new Date(a.starts_at)
                const nowish = start.getTime() <= now && new Date(a.ends_at).getTime() > now
                return (
                  <li key={a.id} className={cn('group flex items-center gap-4 px-5 py-3 transition-colors hover:bg-muted/40', nowish && 'bg-primary/5')}>
                    <div className="w-[4.75rem] shrink-0 text-right">
                      <p className="text-sm font-semibold whitespace-nowrap text-foreground tabular-nums">{formatTime(start, tz)}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {Math.round((new Date(a.ends_at).getTime() - start.getTime()) / 60_000)} min
                      </p>
                    </div>
                    <span className="h-10 w-1 shrink-0 rounded-full" style={{ background: a.service?.color ?? '#94a3b8' }} />
                    <button type="button" onClick={() => setSelectedId(a.id)} className="min-w-0 flex-1 text-left">
                      <p className="flex items-center gap-2 truncate text-sm font-medium text-foreground">
                        {a.patient_name}
                        {a.source === 'whatsapp' ? <MessageCircle className="size-3.5 text-emerald-500" /> : null}
                        {nowish ? <span className="rounded-full bg-primary/15 px-1.5 text-[10px] font-semibold text-primary">Now</span> : null}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {a.service?.name ?? 'Appointment'} · {a.practitioner?.name}
                      </p>
                    </button>
                    <div className="hidden items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 md:flex">
                      {a.status === 'pending' ? (
                        <QuickBtn label="Confirm" onClick={() => quickStatus(a, 'confirmed')}>
                          <Check />
                        </QuickBtn>
                      ) : null}
                      {['pending', 'confirmed'].includes(a.status) ? (
                        <QuickBtn label="Check in" onClick={() => quickStatus(a, 'checked_in')}>
                          <LogIn />
                        </QuickBtn>
                      ) : null}
                      {LIVE.includes(a.status) ? (
                        <QuickBtn label="Complete" onClick={() => quickStatus(a, 'completed')}>
                          <CheckCheck />
                        </QuickBtn>
                      ) : null}
                    </div>
                    <StatusBadge status={a.status} />
                  </li>
                )
              })}
            </ol>
          )}
        </Panel>

        <div className="flex flex-col gap-6">
          {/* Booking link */}
          <div className="relative overflow-hidden rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-500/15 via-emerald-500/5 to-transparent p-5">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-white shadow-lg shadow-emerald-500/30">
                <MessageCircle className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground">WhatsApp booking link</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Patients tap it, “hi” is pre-typed, and the bot takes over.
                </p>
                {waLink ? (
                  <div className="mt-3 flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-background/60 px-2.5 py-1.5 text-xs text-foreground">
                      {waLink}
                    </code>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label="Copy link"
                      onClick={() => {
                        void navigator.clipboard.writeText(waLink)
                        toast.success('Booking link copied')
                      }}
                    >
                      <Copy />
                    </Button>
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-amber-600 dark:text-amber-300">Add your WhatsApp number in Clinic setup.</p>
                )}
                <Link href="/clinic/setup?tab=website" className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400">
                  <Globe className="size-3.5" /> Get the website button
                </Link>
              </div>
            </div>
          </div>

          {/* Dentist load */}
          <Panel title="Team workload" description="Booked hours over the next 7 days">
            {stats.load.length === 0 ? (
              <p className="text-xs text-muted-foreground">Add dentists in Clinic setup.</p>
            ) : (
              <ul className="space-y-3.5">
                {stats.load.map(({ p, count, hours }) => (
                  <li key={p.id} className="flex items-center gap-3">
                    <Initials name={p.name} color={p.color} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-xs font-medium text-foreground">{p.name}</p>
                        <p className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                          {count} appts · {hours.toFixed(1)} h
                        </p>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full transition-all" style={{ width: `${(hours / stats.maxHours) * 100}%`, background: p.color }} />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <Panel
          title="Bookings per day"
          description="Last 2 weeks and the week ahead"
          action={
            <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-sm bg-emerald-500" /> WhatsApp
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-sm bg-primary" /> Front desk
              </span>
            </div>
          }
        >
          {loading ? <Skeleton className="h-56" /> : <BookingsChart data={stats.days} />}
        </Panel>

        <Panel title="Treatment mix" description="Visits in the last 30 days">
          {loading ? (
            <Skeleton className="h-44" />
          ) : stats.mixTotal === 0 ? (
            <EmptyState icon={<TrendingUp className="size-5" />} title="No visits yet" />
          ) : (
            <div className="flex flex-col items-center gap-5 sm:flex-row">
              <ServiceDonut data={stats.mix} total={stats.mixTotal} />
              <ul className="w-full space-y-2">
                {stats.mix.slice(0, 6).map((m) => (
                  <li key={m.name} className="flex items-center gap-2 text-xs">
                    <span className="size-2.5 rounded-sm" style={{ background: m.color }} />
                    <span className="truncate text-foreground">{m.name}</span>
                    <span className="ml-auto text-muted-foreground tabular-nums">
                      {Math.round((m.value / stats.mixTotal) * 100)}%
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>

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
        open={creating || !!editing}
        onOpenChange={(o) => {
          if (!o) {
            setCreating(false)
            setEditing(null)
          }
        }}
        clinic={clinic}
        appointment={editing}
        onSaved={load}
      />
    </div>
  )
}

function Progress({ value }: { value: number }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.min(100, value)}%` }} />
    </div>
  )
}

function QuickBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="flex size-7 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary [&_svg]:size-3.5"
    >
      {children}
    </button>
  )
}
