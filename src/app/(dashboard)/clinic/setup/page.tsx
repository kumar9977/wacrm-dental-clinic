'use client'

import { Suspense, useMemo, useState, useSyncExternalStore } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import {
  Bot,
  Building2,
  CalendarOff,
  Check,
  Clock,
  Code2,
  Copy,
  Globe,
  Loader2,
  Plus,
  Save,
  Settings2,
  Stethoscope,
  Trash2,
  UsersRound,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { useCan } from '@/hooks/use-can'
import { cn } from '@/lib/utils'
import { useClinicData, type ClinicData } from '@/lib/clinic/client'
import { dateKeyIn, formatDayLabel, isValidTimeZone, zonedToUtc } from '@/lib/clinic/time'
import type { ClinicPractitioner, ClinicService, ClinicSettings, DayHours } from '@/lib/clinic/types'
import { Field, Initials, NativeSelect, PageHeader, Panel, Skeleton, inputClass } from '@/components/clinic/ui'
import { WhatsAppPreview } from '@/components/clinic/whatsapp-preview'

const TABS = [
  { key: 'profile', label: 'Clinic profile', icon: Building2 },
  { key: 'hours', label: 'Hours & booking rules', icon: Clock },
  { key: 'services', label: 'Services & prices', icon: Stethoscope },
  { key: 'team', label: 'Dentists', icon: UsersRound },
  { key: 'timeoff', label: 'Holidays & leave', icon: CalendarOff },
  { key: 'bot', label: 'WhatsApp bot', icon: Bot },
  { key: 'website', label: 'Website button', icon: Globe },
] as const
type TabKey = (typeof TABS)[number]['key']

const DAYS = [1, 2, 3, 4, 5, 6, 0]
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SWATCHES = ['#8b5cf6', '#6366f1', '#0ea5e9', '#14b8a6', '#10b981', '#84cc16', '#f59e0b', '#f97316', '#ef4444', '#ec4899']

export default function ClinicSetupPage() {
  return (
    <Suspense fallback={null}>
      <SetupInner />
    </Suspense>
  )
}

function SetupInner() {
  const router = useRouter()
  const params = useSearchParams()
  const tab = (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'profile') as TabKey
  const clinic = useClinicData()
  const canEdit = useCan('edit-settings')
  const settingsKey = JSON.stringify(clinic.settings)

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 sm:p-6">
      <PageHeader
        icon={<Settings2 className="size-5" />}
        eyebrow="Clinic"
        title="Clinic setup"
        description="Everything the WhatsApp bot needs to book patients on its own."
      />
      {!canEdit && !clinic.loading ? (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-300">
          Only admins and owners can change clinic settings. You can view them.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[230px_minmax(0,1fr)]">
        <nav className="flex gap-1 overflow-x-auto lg:flex-col">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => router.replace(`/clinic/setup?tab=${t.key}`, { scroll: false })}
              className={cn(
                'flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium whitespace-nowrap transition-colors',
                tab === t.key ? 'bg-primary-soft text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <t.icon className="size-4" />
              {t.label}
            </button>
          ))}
        </nav>

        <div className="min-w-0">
          {clinic.loading ? (
            <Skeleton className="h-[480px] rounded-2xl" />
          ) : tab === 'profile' ? (
            <SettingsForm key={settingsKey} clinic={clinic} canEdit={canEdit} section="profile" />
          ) : tab === 'hours' ? (
            <SettingsForm key={settingsKey} clinic={clinic} canEdit={canEdit} section="hours" />
          ) : tab === 'bot' ? (
            <SettingsForm key={settingsKey} clinic={clinic} canEdit={canEdit} section="bot" />
          ) : tab === 'services' ? (
            <ServicesEditor key={JSON.stringify(clinic.services)} clinic={clinic} canEdit={canEdit} />
          ) : tab === 'team' ? (
            <TeamEditor key={JSON.stringify(clinic.practitioners)} clinic={clinic} canEdit={canEdit} />
          ) : tab === 'timeoff' ? (
            <TimeOffEditor clinic={clinic} canEdit={canEdit} />
          ) : (
            <WebsiteButton settings={clinic.settings} />
          )}
        </div>
      </div>
    </div>
  )
}

// ============================================================
// Settings (profile / hours / bot share one row)
// ============================================================

function SettingsForm({ clinic, canEdit, section }: { clinic: ClinicData; canEdit: boolean; section: 'profile' | 'hours' | 'bot' }) {
  const { accountId } = useAuth()
  const [s, setS] = useState<ClinicSettings>(clinic.settings)
  const [saving, setSaving] = useState(false)
  const dirty = JSON.stringify(s) !== JSON.stringify(clinic.settings) || clinic.needsSetup
  const set = <K extends keyof ClinicSettings>(k: K, v: ClinicSettings[K]) => setS((p) => ({ ...p, [k]: v }))
  const timezones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone')
    } catch {
      return ['UTC']
    }
  }, [])

  async function save() {
    if (!accountId) return
    if (!s.clinic_name.trim()) return toast.error('Add your clinic’s name.')
    if (!isValidTimeZone(s.timezone)) return toast.error('Pick a valid time zone.')
    setSaving(true)
    const { created_at: _c, updated_at: _u, ...row } = s
    void _c
    void _u
    const { error } = await createClient()
      .from('clinic_settings')
      .upsert({ ...row, account_id: accountId, whatsapp_number: (row.whatsapp_number ?? '').replace(/[^\d]/g, '') || null })
    setSaving(false)
    if (error) return toast.error(error.message)
    toast.success('Clinic settings saved')
    await clinic.reload()
  }

  const setDay = (d: number, patch: Partial<DayHours>) =>
    set('opening_hours', { ...s.opening_hours, [String(d)]: { ...s.opening_hours[String(d)], ...patch } })

  const footer = (
    <div className="sticky bottom-4 z-10 mt-6 flex items-center justify-between gap-3 rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-lg backdrop-blur">
      <p className="text-xs text-muted-foreground">{dirty ? 'You have unsaved changes.' : 'All changes saved.'}</p>
      <Button onClick={save} disabled={!canEdit || saving || !dirty}>
        {saving ? <Loader2 className="animate-spin" /> : <Save />} Save
      </Button>
    </div>
  )

  if (section === 'profile') {
    return (
      <>
        <Panel title="Clinic profile" description="Shown to patients in WhatsApp messages and reminders.">
          <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-2">
            <Field label="Clinic name">
              <input className={inputClass} value={s.clinic_name} onChange={(e) => set('clinic_name', e.target.value)} />
            </Field>
            <Field label="WhatsApp business number" hint="With country code, digits only — used for your booking link.">
              <input className={inputClass} inputMode="tel" placeholder="919876543210" value={s.whatsapp_number ?? ''} onChange={(e) => set('whatsapp_number', e.target.value)} />
            </Field>
            <Field label="Phone for calls" hint="Shown for emergencies.">
              <input className={inputClass} value={s.phone ?? ''} onChange={(e) => set('phone', e.target.value || null)} />
            </Field>
            <Field label="Website">
              <input className={inputClass} placeholder="https://" value={s.website_url ?? ''} onChange={(e) => set('website_url', e.target.value || null)} />
            </Field>
            <Field label="Address" className="sm:col-span-2">
              <input className={inputClass} value={s.address ?? ''} onChange={(e) => set('address', e.target.value || null)} />
            </Field>
            <Field label="Google Maps link" className="sm:col-span-2">
              <input className={inputClass} placeholder="https://maps.google.com/…" value={s.maps_url ?? ''} onChange={(e) => set('maps_url', e.target.value || null)} />
            </Field>
            <Field label="Time zone" hint="All appointment times use the clinic’s local time.">
              <NativeSelect value={s.timezone} onChange={(e) => set('timezone', e.target.value)}>
                {timezones.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Currency">
              <NativeSelect value={s.currency} onChange={(e) => set('currency', e.target.value)}>
                {['INR', 'USD', 'EUR', 'GBP', 'AED', 'SAR', 'BRL', 'MXN', 'KRW', 'AUD', 'CAD', 'SGD', 'ZAR', 'NGN', 'PKR', 'IDR'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </NativeSelect>
            </Field>
          </fieldset>
        </Panel>
        {footer}
      </>
    )
  }

  if (section === 'hours') {
    return (
      <>
        <div className="grid gap-6">
          <Panel title="Opening hours" description="The bot only offers times inside these hours, skipping the break.">
            <fieldset disabled={!canEdit} className="divide-y divide-border/70">
              {DAYS.map((d) => {
                const h = s.opening_hours[String(d)] ?? { closed: true }
                const open = !h.closed
                return (
                  <div key={d} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
                    <div className="flex w-36 items-center gap-3">
                      <Switch checked={open} onCheckedChange={(v) => setDay(d, v ? { closed: false, open: h.open ?? '09:00', close: h.close ?? '18:00' } : { closed: true })} />
                      <span className={cn('text-sm font-medium', open ? 'text-foreground' : 'text-muted-foreground')}>{DAY_NAMES[d]}</span>
                    </div>
                    {open ? (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <input type="time" className={cn(inputClass, 'w-28')} value={h.open ?? ''} onChange={(e) => setDay(d, { open: e.target.value })} />
                        to
                        <input type="time" className={cn(inputClass, 'w-28')} value={h.close ?? ''} onChange={(e) => setDay(d, { close: e.target.value })} />
                        <span className="ml-2">Break</span>
                        <input type="time" className={cn(inputClass, 'w-28')} value={h.break_start ?? ''} onChange={(e) => setDay(d, { break_start: e.target.value || undefined })} />
                        –
                        <input type="time" className={cn(inputClass, 'w-28')} value={h.break_end ?? ''} onChange={(e) => setDay(d, { break_end: e.target.value || undefined })} />
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">Closed</span>
                    )}
                  </div>
                )
              })}
            </fieldset>
          </Panel>

          <Panel title="Booking rules" description="How patients can book themselves on WhatsApp.">
            <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-3">
              <Field label="Slot interval" hint="Start times offered every…">
                <NativeSelect value={s.slot_interval_minutes} onChange={(e) => set('slot_interval_minutes', Number(e.target.value))}>
                  {[10, 15, 20, 30, 45, 60].map((m) => (
                    <option key={m} value={m}>
                      {m} minutes
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Minimum notice" hint="No bookings sooner than…">
                <NativeSelect value={s.min_notice_minutes} onChange={(e) => set('min_notice_minutes', Number(e.target.value))}>
                  {[0, 30, 60, 120, 240, 720, 1440].map((m) => (
                    <option key={m} value={m}>
                      {m === 0 ? 'No minimum' : m < 60 ? `${m} minutes` : m === 1440 ? '1 day' : `${m / 60} hours`}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Book ahead up to">
                <NativeSelect value={s.booking_horizon_days} onChange={(e) => set('booking_horizon_days', Number(e.target.value))}>
                  {[7, 14, 21, 30, 60, 90].map((d) => (
                    <option key={d} value={d}>
                      {d} days
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </fieldset>
            <div className="mt-5 grid gap-3">
              <ToggleRow
                title="Confirm WhatsApp bookings automatically"
                description="Off: bookings arrive as “pending” and the front desk confirms them (the patient is told on WhatsApp)."
                checked={s.auto_confirm}
                onChange={(v) => set('auto_confirm', v)}
                disabled={!canEdit}
              />
              <ToggleRow
                title="Send appointment reminders"
                description="Patients can confirm, reschedule or cancel straight from the reminder."
                checked={s.reminders_enabled}
                onChange={(v) => set('reminders_enabled', v)}
                disabled={!canEdit}
              >
                {s.reminders_enabled ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <Field label="Send reminder">
                      <NativeSelect value={s.reminder_hours_before} onChange={(e) => set('reminder_hours_before', Number(e.target.value))} disabled={!canEdit}>
                        {[2, 4, 12, 24, 48].map((h) => (
                          <option key={h} value={h}>
                            {h} hours before
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                    <Field label="Template name (optional)" hint="Approved Meta template for patients outside the 24h window.">
                      <input className={inputClass} placeholder="appointment_reminder" value={s.reminder_template_name ?? ''} onChange={(e) => set('reminder_template_name', e.target.value || null)} disabled={!canEdit} />
                    </Field>
                    <Field label="Template language">
                      <input className={inputClass} value={s.reminder_template_language} onChange={(e) => set('reminder_template_language', e.target.value)} disabled={!canEdit} />
                    </Field>
                  </div>
                ) : null}
              </ToggleRow>
            </div>
          </Panel>
        </div>
        {footer}
      </>
    )
  }

  // bot
  return (
    <>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid gap-6">
          <Panel title="WhatsApp booking bot" description="Answers “hi” with a menu and books patients 24/7.">
            <ToggleRow
              title="Bot is on"
              description="When off, messages go straight to your inbox (Flows and AI replies still work)."
              checked={s.bot_enabled}
              onChange={(v) => set('bot_enabled', v)}
              disabled={!canEdit}
            />
            <fieldset disabled={!canEdit} className="mt-5 grid gap-4">
              <Field label="Welcome message" hint="Use {clinic} for your clinic’s name. The patient’s first name is added automatically.">
                <textarea className={cn(inputClass, 'h-20 py-2')} value={s.welcome_message} onChange={(e) => set('welcome_message', e.target.value)} maxLength={600} />
              </Field>
              <Field label="Emergency message" hint="Sent when a patient taps “Dental emergency”; the chat is also flagged for your team.">
                <textarea className={cn(inputClass, 'h-20 py-2')} value={s.emergency_message} onChange={(e) => set('emergency_message', e.target.value)} maxLength={600} />
              </Field>
              <Field label="Words that open the menu" hint="Comma separated. “book” and “appointment” jump straight into booking.">
                <input
                  className={inputClass}
                  value={s.bot_keywords.join(', ')}
                  onChange={(e) =>
                    set(
                      'bot_keywords',
                      e.target.value.split(',').map((k) => k.trim()).filter(Boolean),
                    )
                  }
                />
              </Field>
            </fieldset>
          </Panel>

          <Panel title="What patients can do">
            <ul className="grid gap-3 sm:grid-cols-2">
              {[
                ['📅', 'Book', 'Service → dentist → day → time → confirm, with live availability.'],
                ['🗓️', 'Manage', 'See upcoming visits, reschedule or cancel in a couple of taps.'],
                ['📄', 'Reports', 'Get x-rays and prescriptions you upload as WhatsApp documents.'],
                ['⏰', 'Reminders', 'One-tap “I’ll be there”, reschedule or cancel from the reminder.'],
                ['🕘', 'Info', 'Hours, address, map link and price list, always up to date.'],
                ['🚨', 'Hand-off', 'Emergencies and “talk to us” flag the chat for your team.'],
              ].map(([emoji, title, desc]) => (
                <li key={title} className="flex gap-3 rounded-xl border border-border bg-card-2 p-3">
                  <span className="text-xl">{emoji}</span>
                  <div>
                    <p className="text-sm font-medium text-foreground">{title}</p>
                    <p className="text-xs text-muted-foreground">{desc}</p>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
        <div className="xl:sticky xl:top-6 xl:self-start">
          <p className="mb-3 text-center text-xs font-medium text-muted-foreground">Live preview</p>
          <WhatsAppPreview settings={s} />
        </div>
      </div>
      {footer}
    </>
  )
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
  disabled,
  children,
}: {
  title: string
  description: string
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  children?: React.ReactNode
}) {
  return (
    <div className="rounded-xl border border-border bg-card-2 p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-foreground">{title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        </div>
        <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
      </div>
      {children}
    </div>
  )
}

// ============================================================
// Services
// ============================================================

function ServicesEditor({ clinic, canEdit }: { clinic: ClinicData; canEdit: boolean }) {
  const { accountId } = useAuth()
  const [drafts, setDrafts] = useState<ClinicService[]>(clinic.services)
  const [saving, setSaving] = useState<string | null>(null)

  const update = (id: string, patch: Partial<ClinicService>) => setDrafts((d) => d.map((s) => (s.id === id ? { ...s, ...patch } : s)))

  async function add() {
    if (!accountId) return
    const { error } = await createClient()
      .from('clinic_services')
      .insert({
        account_id: accountId,
        name: 'New service',
        duration_minutes: 30,
        color: SWATCHES[drafts.length % SWATCHES.length],
        sort_order: drafts.length,
      })
    if (error) return toast.error(error.message)
    await clinic.reload()
  }

  async function save(s: ClinicService) {
    setSaving(s.id)
    const { error } = await createClient()
      .from('clinic_services')
      .update({
        name: s.name.trim().slice(0, 60),
        description: s.description,
        duration_minutes: s.duration_minutes,
        price: s.price,
        color: s.color,
        active: s.active,
        sort_order: s.sort_order,
      })
      .eq('id', s.id)
    setSaving(null)
    if (error) return toast.error(error.message)
    toast.success(`${s.name} saved`)
    await clinic.reload()
  }

  async function remove(s: ClinicService) {
    if (!window.confirm(`Delete “${s.name}”? Past appointments keep their history.`)) return
    const { error } = await createClient().from('clinic_services').delete().eq('id', s.id)
    if (error) return toast.error(error.message)
    await clinic.reload()
  }

  return (
    <Panel
      title="Services & prices"
      description="What patients can book. The first 10 active services appear in the WhatsApp list."
      action={
        <Button size="sm" onClick={add} disabled={!canEdit}>
          <Plus /> Add service
        </Button>
      }
      bodyClassName="p-0"
    >
      {drafts.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">
          No services yet. Add your first one — e.g. “Check-up & cleaning”, 30 min.
          <div className="mt-4">
            <Button variant="outline" size="sm" onClick={() => void seedServices(accountId, clinic)} disabled={!canEdit}>
              Add typical dental services
            </Button>
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-border/70">
          {drafts.map((s) => {
            const orig = clinic.services.find((o) => o.id === s.id)
            const dirty = JSON.stringify(orig) !== JSON.stringify(s)
            return (
              <li key={s.id} className={cn('grid gap-3 px-5 py-4 md:grid-cols-[auto_minmax(0,2fr)_110px_120px_auto_auto]', !s.active && 'opacity-60')}>
                <ColorPicker value={s.color} onChange={(c) => update(s.id, { color: c })} disabled={!canEdit} />
                <div className="grid gap-1.5">
                  <input className={inputClass} value={s.name} maxLength={60} onChange={(e) => update(s.id, { name: e.target.value })} disabled={!canEdit} aria-label="Service name" />
                  <input className={cn(inputClass, 'h-8 text-xs')} placeholder="Short description (optional)" value={s.description ?? ''} onChange={(e) => update(s.id, { description: e.target.value || null })} disabled={!canEdit} />
                </div>
                <label className="grid gap-1">
                  <span className="text-[11px] text-muted-foreground">Duration</span>
                  <NativeSelect value={s.duration_minutes} onChange={(e) => update(s.id, { duration_minutes: Number(e.target.value) })} disabled={!canEdit}>
                    {[10, 15, 20, 30, 45, 60, 75, 90, 120, 150, 180].map((m) => (
                      <option key={m} value={m}>
                        {m} min
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <label className="grid gap-1">
                  <span className="text-[11px] text-muted-foreground">Price ({clinic.settings.currency})</span>
                  <input
                    className={inputClass}
                    type="number"
                    min={0}
                    step="any"
                    value={s.price ?? ''}
                    onChange={(e) => update(s.id, { price: e.target.value === '' ? null : Number(e.target.value) })}
                    disabled={!canEdit}
                  />
                </label>
                <label className="flex items-center gap-2 self-center text-xs text-muted-foreground">
                  <Switch checked={s.active} onCheckedChange={(v) => update(s.id, { active: v })} disabled={!canEdit} />
                  Bookable
                </label>
                <div className="flex items-center gap-1 self-center">
                  <Button size="sm" variant={dirty ? 'default' : 'ghost'} onClick={() => save(s)} disabled={!canEdit || !dirty || saving === s.id}>
                    {saving === s.id ? <Loader2 className="animate-spin" /> : <Check />}
                    {dirty ? 'Save' : 'Saved'}
                  </Button>
                  <Button size="icon-sm" variant="ghost" onClick={() => remove(s)} disabled={!canEdit} aria-label="Delete service">
                    <Trash2 />
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

async function seedServices(accountId: string | null, clinic: ClinicData) {
  if (!accountId) return
  const presets: [string, number, string][] = [
    ['Check-up & cleaning', 30, '#0ea5e9'],
    ['Teeth whitening', 60, '#f59e0b'],
    ['Filling', 45, '#8b5cf6'],
    ['Root canal', 90, '#ef4444'],
    ['Tooth extraction', 45, '#f97316'],
    ['Braces consultation', 30, '#10b981'],
    ['Kids dentistry', 30, '#ec4899'],
  ]
  const { error } = await createClient()
    .from('clinic_services')
    .insert(presets.map(([name, duration_minutes, color], i) => ({ account_id: accountId, name, duration_minutes, color, sort_order: i })))
  if (error) toast.error(error.message)
  else toast.success('Added 7 typical services — set your prices')
  await clinic.reload()
}

function ColorPicker({ value, onChange, disabled }: { value: string; onChange: (c: string) => void; disabled?: boolean }) {
  return (
    <label className="relative mt-1 block size-8 cursor-pointer overflow-hidden rounded-lg ring-1 ring-border" style={{ background: value }} title="Colour">
      <input type="color" className="absolute inset-0 cursor-pointer opacity-0" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} />
    </label>
  )
}

// ============================================================
// Team
// ============================================================

function TeamEditor({ clinic, canEdit }: { clinic: ClinicData; canEdit: boolean }) {
  const { accountId } = useAuth()
  const [drafts, setDrafts] = useState<ClinicPractitioner[]>(clinic.practitioners)
  const [saving, setSaving] = useState<string | null>(null)
  const update = (id: string, patch: Partial<ClinicPractitioner>) => setDrafts((d) => d.map((p) => (p.id === id ? { ...p, ...patch } : p)))

  async function add() {
    if (!accountId) return
    const { error } = await createClient()
      .from('clinic_practitioners')
      .insert({ account_id: accountId, name: 'Dr. New Dentist', title: 'Dentist', color: SWATCHES[(drafts.length + 2) % SWATCHES.length], sort_order: drafts.length })
    if (error) return toast.error(error.message)
    await clinic.reload()
  }

  async function save(p: ClinicPractitioner) {
    setSaving(p.id)
    const { error } = await createClient()
      .from('clinic_practitioners')
      .update({ name: p.name.trim().slice(0, 60), title: p.title, color: p.color, working_days: p.working_days, service_ids: p.service_ids, active: p.active })
      .eq('id', p.id)
    setSaving(null)
    if (error) return toast.error(error.message)
    toast.success(`${p.name} saved`)
    await clinic.reload()
  }

  async function remove(p: ClinicPractitioner) {
    if (!window.confirm(`Remove ${p.name}?`)) return
    const { error } = await createClient().from('clinic_practitioners').delete().eq('id', p.id)
    if (error) {
      toast.error(error.code === '23503' ? 'This dentist has appointments — switch them off instead of deleting.' : error.message)
      return
    }
    await clinic.reload()
  }

  return (
    <Panel
      title="Dentists"
      description="Who patients can book with. Choose their working days and the services they offer."
      action={
        <Button size="sm" onClick={add} disabled={!canEdit}>
          <Plus /> Add dentist
        </Button>
      }
    >
      {drafts.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Add at least one dentist so patients can book.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {drafts.map((p) => {
            const dirty = JSON.stringify(clinic.practitioners.find((o) => o.id === p.id)) !== JSON.stringify(p)
            return (
              <div key={p.id} className={cn('rounded-2xl border border-border bg-card-2 p-4', !p.active && 'opacity-60')}>
                <div className="flex items-start gap-3">
                  <div className="relative">
                    <Initials name={p.name} color={p.color} size="lg" />
                    <input type="color" className="absolute inset-0 cursor-pointer opacity-0" value={p.color} onChange={(e) => update(p.id, { color: e.target.value })} disabled={!canEdit} title="Colour" />
                  </div>
                  <div className="grid min-w-0 flex-1 gap-1.5">
                    <input className={inputClass} value={p.name} maxLength={60} onChange={(e) => update(p.id, { name: e.target.value })} disabled={!canEdit} aria-label="Name" />
                    <input className={cn(inputClass, 'h-8 text-xs')} placeholder="Title, e.g. Orthodontist" value={p.title ?? ''} onChange={(e) => update(p.id, { title: e.target.value || null })} disabled={!canEdit} />
                  </div>
                  <Switch checked={p.active} onCheckedChange={(v) => update(p.id, { active: v })} disabled={!canEdit} aria-label="Taking bookings" />
                </div>

                <p className="mt-4 mb-1.5 text-[11px] font-medium text-muted-foreground">Working days {p.working_days.length === 0 ? '· every clinic day' : ''}</p>
                <div className="flex flex-wrap gap-1">
                  {DAYS.map((d) => {
                    const on = p.working_days.length === 0 || p.working_days.includes(d)
                    return (
                      <button
                        key={d}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          const base = p.working_days.length === 0 ? DAYS : p.working_days
                          const next = on ? base.filter((x) => x !== d) : [...base, d]
                          update(p.id, { working_days: next.length === 7 ? [] : next.sort() })
                        }}
                        className={cn('h-7 w-10 rounded-lg text-xs font-medium transition-colors', on ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}
                      >
                        {DAY_NAMES[d].slice(0, 3)}
                      </button>
                    )
                  })}
                </div>

                <p className="mt-4 mb-1.5 text-[11px] font-medium text-muted-foreground">Services {p.service_ids.length === 0 ? '· all services' : ''}</p>
                <div className="flex flex-wrap gap-1">
                  {clinic.services.map((s) => {
                    const on = p.service_ids.length === 0 || p.service_ids.includes(s.id)
                    return (
                      <button
                        key={s.id}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          const all = clinic.services.map((x) => x.id)
                          const base = p.service_ids.length === 0 ? all : p.service_ids
                          const next = on ? base.filter((x) => x !== s.id) : [...base, s.id]
                          update(p.id, { service_ids: next.length === all.length ? [] : next })
                        }}
                        className={cn(
                          'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors',
                          on ? 'border-transparent bg-background text-foreground' : 'border-dashed border-border text-muted-foreground',
                        )}
                      >
                        <span className="size-2 rounded-full" style={{ background: on ? s.color : 'transparent', border: on ? undefined : '1px solid currentColor' }} />
                        {s.name}
                      </button>
                    )
                  })}
                </div>

                <div className="mt-4 flex items-center justify-end gap-1">
                  <Button size="sm" variant="ghost" onClick={() => remove(p)} disabled={!canEdit}>
                    <Trash2 /> Remove
                  </Button>
                  <Button size="sm" variant={dirty ? 'default' : 'outline'} onClick={() => save(p)} disabled={!canEdit || !dirty || saving === p.id}>
                    {saving === p.id ? <Loader2 className="animate-spin" /> : <Check />} {dirty ? 'Save' : 'Saved'}
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Panel>
  )
}

// ============================================================
// Time off
// ============================================================

function TimeOffEditor({ clinic, canEdit }: { clinic: ClinicData; canEdit: boolean }) {
  const { accountId } = useAuth()
  const tz = clinic.settings.timezone
  const today = dateKeyIn(new Date(), tz)
  const [who, setWho] = useState('clinic')
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [reason, setReason] = useState('')

  async function add() {
    if (!accountId) return
    if (to < from) return toast.error('The end date is before the start date.')
    const starts = zonedToUtc(from, '00:00', tz)
    const [y, m, d] = to.split('-').map(Number)
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
    const ends = zonedToUtc(next, '00:00', tz)
    const { error } = await createClient()
      .from('clinic_blocked_times')
      .insert({ account_id: accountId, practitioner_id: who === 'clinic' ? null : who, starts_at: starts.toISOString(), ends_at: ends.toISOString(), reason: reason.trim() || null })
    if (error) return toast.error(error.message)
    toast.success('Time off added — the bot won’t offer these days')
    setReason('')
    await clinic.reload()
  }

  async function remove(id: string) {
    const { error } = await createClient().from('clinic_blocked_times').delete().eq('id', id)
    if (error) return toast.error(error.message)
    await clinic.reload()
  }

  return (
    <div className="grid gap-6">
      <Panel title="Add holiday or leave" description="Blocks booking for the whole clinic or one dentist.">
        <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-[1.2fr_1fr_1fr_1.5fr_auto] sm:items-end">
          <Field label="Who">
            <NativeSelect value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="clinic">Whole clinic</option>
              {clinic.practitioners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="From">
            <input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To (inclusive)">
            <input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label="Reason">
            <input className={inputClass} placeholder="Public holiday, conference…" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Button onClick={add}>
            <Plus /> Add
          </Button>
        </fieldset>
      </Panel>
      <Panel title="Upcoming time off">
        {clinic.blocked.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing scheduled.</p>
        ) : (
          <ul className="divide-y divide-border/70">
            {clinic.blocked.map((b) => {
              const p = clinic.practitioners.find((x) => x.id === b.practitioner_id)
              const end = new Date(new Date(b.ends_at).getTime() - 1)
              return (
                <li key={b.id} className="flex items-center gap-3 py-3">
                  <div className="flex size-9 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500">
                    <CalendarOff className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">
                      {formatDayLabel(new Date(b.starts_at), tz)}
                      {dateKeyIn(end, tz) !== dateKeyIn(new Date(b.starts_at), tz) ? ` – ${formatDayLabel(end, tz)}` : ''}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {p ? p.name : 'Whole clinic'}
                      {b.reason ? ` · ${b.reason}` : ''}
                    </p>
                  </div>
                  <Button variant="ghost" size="icon-sm" onClick={() => remove(b.id)} disabled={!canEdit} aria-label="Remove">
                    <Trash2 />
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>
    </div>
  )
}

// ============================================================
// Website button
// ============================================================

const noopSubscribe = () => () => {}

function WebsiteButton({ settings }: { settings: ClinicSettings }) {
  const phone = (settings.whatsapp_number ?? '').replace(/[^\d]/g, '')
  const [label, setLabel] = useState('Book appointment')
  const [color, setColor] = useState('#25D366')
  const [position, setPosition] = useState<'right' | 'left'>('right')
  const [greeting, setGreeting] = useState('Hi! 👋 Book your visit in under a minute.')
  const origin = useSyncExternalStore(
    noopSubscribe,
    () => window.location.origin,
    () => 'https://your-crm-domain.com',
  )

  const link = phone ? `https://wa.me/${phone}?text=hi` : `https://wa.me/<your-number>?text=hi`
  const script = `<script src="${origin}/booking-widget.js"
  data-phone="${phone || '<your-number>'}"
  data-text="hi"
  data-label="${label}"
  data-color="${color}"
  data-position="${position}"${greeting ? `\n  data-greeting="${greeting.replace(/"/g, '&quot;')}"` : ''}
  async></script>`
  const anchor = `<a href="${link}" target="_blank" rel="noopener"
   style="display:inline-flex;align-items:center;gap:8px;background:${color};color:#fff;padding:12px 22px;border-radius:999px;font-weight:600;text-decoration:none">
  ${label} on WhatsApp
</a>`

  return (
    <div className="grid gap-6">
      {!phone ? (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-300">
          Add your WhatsApp business number under <b>Clinic profile</b> to generate a working button.
        </p>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Panel title="Customise" description="Patients tap the button, WhatsApp opens with “hi” typed, and the bot replies with the menu.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Button label">
              <input className={inputClass} value={label} maxLength={30} onChange={(e) => setLabel(e.target.value)} />
            </Field>
            <Field label="Position">
              <NativeSelect value={position} onChange={(e) => setPosition(e.target.value as 'left' | 'right')}>
                <option value="right">Bottom right</option>
                <option value="left">Bottom left</option>
              </NativeSelect>
            </Field>
            <Field label="Greeting bubble" className="sm:col-span-2">
              <input className={inputClass} value={greeting} maxLength={90} onChange={(e) => setGreeting(e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <span className="text-xs font-medium text-foreground">Colour</span>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {['#25D366', '#0ea5e9', '#6366f1', '#8b5cf6', '#14b8a6', '#111827'].map((c) => (
                  <button key={c} type="button" onClick={() => setColor(c)} className={cn('size-8 rounded-full ring-offset-2 ring-offset-card transition', color === c && 'ring-2 ring-primary')} style={{ background: c }} aria-label={c} />
                ))}
              </div>
            </div>
          </div>
        </Panel>

        <Panel title="Preview" bodyClassName="p-0">
          <div className="relative h-72 overflow-hidden rounded-b-2xl bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-800 dark:to-slate-900">
            <div className="flex items-center gap-1.5 border-b border-black/5 bg-white/70 px-3 py-2 dark:border-white/5 dark:bg-white/5">
              <span className="size-2.5 rounded-full bg-rose-400" />
              <span className="size-2.5 rounded-full bg-amber-400" />
              <span className="size-2.5 rounded-full bg-emerald-400" />
              <span className="ml-3 truncate rounded-md bg-black/5 px-3 py-0.5 text-[10px] text-slate-500 dark:bg-white/10 dark:text-slate-400">
                {settings.website_url || 'www.your-clinic.com'}
              </span>
            </div>
            <div className="space-y-3 p-6">
              <div className="h-5 w-2/3 rounded bg-slate-300/70 dark:bg-slate-700" />
              <div className="h-3 w-1/2 rounded bg-slate-300/50 dark:bg-slate-700/70" />
              <div className="h-3 w-3/5 rounded bg-slate-300/50 dark:bg-slate-700/70" />
              <div className="grid grid-cols-3 gap-3 pt-3">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-16 rounded-lg bg-white/70 dark:bg-slate-700/50" />
                ))}
              </div>
            </div>
            <div className={cn('absolute bottom-4 flex flex-col gap-2', position === 'right' ? 'right-4 items-end' : 'left-4 items-start')}>
              {greeting ? <div className="max-w-[220px] rounded-xl bg-white px-3 py-2 text-xs text-slate-800 shadow-lg">{greeting}</div> : null}
              <a
                href={phone ? link : undefined}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold text-white shadow-xl"
                style={{ background: color, boxShadow: `0 10px 30px -8px ${color}` }}
              >
                <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
                  <path d="M12 2.2A9.8 9.8 0 0 0 3.6 17.1L2.2 21.8l4.8-1.3A9.8 9.8 0 1 0 12 2.2Zm5.4 12.2c-.2.7-1.3 1.3-1.9 1.4-.5.1-1.2.1-1.9-.1-.4-.1-1-.3-1.7-.6-3-1.3-5-4.3-5.1-4.5-.1-.2-1.2-1.6-1.2-3.1s.7-2.2 1-2.5c.3-.3.6-.4.8-.4h.6c.2 0 .5-.1.7.5l.9 2.2c.1.1.1.3 0 .5l-.3.5-.4.5c-.1.1-.3.3-.1.6.2.3.7 1.2 1.6 2 1.1.9 2 1.3 2.3 1.4.3.1.4.1.6-.1.2-.2.7-.8.9-1.1.2-.2.4-.2.7-.1.3.1 1.7.8 2 .9.3.1.5.2.6.3 0 .1 0 .7-.2 1.3Z" />
                </svg>
                {label}
              </a>
            </div>
          </div>
        </Panel>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <CodeBlock
          icon={<Code2 className="size-4" />}
          title="Floating button (recommended)"
          description="Paste before </body> on every page. Add data-wa-book to any of your own buttons to make them open WhatsApp too."
          code={script}
        />
        <CodeBlock icon={<Globe className="size-4" />} title="Simple link / button" description="Use anywhere — emails, Instagram bio, Google Business profile, QR codes." code={`${link}\n\n${anchor}`} />
      </div>
    </div>
  )
}

function CodeBlock({ icon, title, description, code }: { icon: React.ReactNode; title: string; description: string; code: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          {icon}
          {title}
        </span>
      }
      description={description}
      action={
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void navigator.clipboard.writeText(code)
            setCopied(true)
            toast.success('Copied')
            window.setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? <Check /> : <Copy />} Copy
        </Button>
      }
      bodyClassName="p-0"
    >
      <pre className="overflow-x-auto rounded-b-2xl bg-zinc-950 p-4 text-[12px] leading-relaxed text-emerald-200">
        <code>{code}</code>
      </pre>
    </Panel>
  )
}
