/**
 * WhatsApp booking bot — a small state machine.
 *
 * The patient says "hi" (or taps the website's "Book on WhatsApp"
 * button, which pre-types it) and gets a menu:
 *
 *   📅 Book appointment → service → dentist → day → time → name → confirm
 *   🗓️ My appointments  → pick one → reschedule / cancel
 *   📄 My reports        → pick one → the file is sent as a document
 *   🕘 Hours & location, 💰 Services & prices, 🚨 Emergency, 👩‍⚕️ Talk to us
 *
 * Every option the bot offers is a WhatsApp list row or reply button
 * whose id starts with `cb:` and carries the data it needs, so a tap
 * on an older message still does the right thing. Patients can also
 * type the option's number ("2"), "menu" to start over, "stop" to quit,
 * or "agent" to reach a human.
 *
 * The module is pure: all I/O comes in through `BotDeps`, which the
 * webhook adapter (`dispatch.ts`) builds from Supabase + the Meta API,
 * and which the tests build from in-memory fakes.
 */

import { availableDays, horizonWindow, practitionersForService, slotsForDay, type BusyInterval } from './slots'
import { clip, firstName, formatPrice, isRealName, STATUS_LABEL, summarizeHours } from './format'
import { formatDateTime, formatDayLabel, formatTime, dateKeyIn, addDaysToKey } from './time'
import type { ClinicPractitioner, ClinicService, ClinicSettings, AppointmentStatus } from './types'

// ------------------------------------------------------------
// Ports
// ------------------------------------------------------------

export interface BotButton {
  id: string
  title: string
}
export interface BotListRow {
  id: string
  title: string
  description?: string
}
export interface BotListSection {
  title?: string
  rows: BotListRow[]
}

export interface BotSender {
  text(text: string): Promise<void>
  buttons(body: string, buttons: BotButton[], opts?: { header?: string; footer?: string }): Promise<void>
  list(
    body: string,
    buttonLabel: string,
    sections: BotListSection[],
    opts?: { header?: string; footer?: string },
  ): Promise<void>
  document(url: string, fileName: string, caption?: string): Promise<void>
}

export interface UpcomingAppointment {
  id: string
  starts_at: string
  ends_at: string
  status: AppointmentStatus
  service_id: string | null
  service_name: string | null
  practitioner_id: string
  practitioner_name: string
  patient_name: string
}

export interface ReportSummary {
  id: string
  title: string
  created_at: string
}

export type WriteResult = { ok: true; id: string } | { ok: false; reason: 'conflict' | 'error' }

export interface BotSession {
  state: BotState
  data: SessionData
  invalid_count: number
  updated_at: string
}

export interface BotDeps {
  now(): Date
  settings: ClinicSettings
  contact: { id: string; name: string | null; phone: string }
  send: BotSender
  services(): Promise<ClinicService[]>
  practitioners(): Promise<ClinicPractitioner[]>
  busy(from: Date, to: Date, excludeAppointmentId?: string): Promise<BusyInterval[]>
  getSession(): Promise<BotSession | null>
  saveSession(session: Omit<BotSession, 'updated_at'>): Promise<void>
  clearSession(): Promise<void>
  upcoming(): Promise<UpcomingAppointment[]>
  createAppointment(input: {
    service_id: string
    practitioner_id: string
    starts_at: Date
    ends_at: Date
    patient_name: string
    status: AppointmentStatus
  }): Promise<WriteResult>
  rescheduleAppointment(id: string, input: { practitioner_id: string; starts_at: Date; ends_at: Date }): Promise<WriteResult>
  cancelAppointment(id: string): Promise<boolean>
  /** Patient tapped "I'll be there" on a reminder: pending → confirmed. */
  confirmAttendance(id: string): Promise<boolean>
  reports(): Promise<ReportSummary[]>
  reportFile(id: string): Promise<{ url: string; file_name: string; title: string } | null>
  updateContactName(name: string): Promise<void>
  handoff(reason: 'requested' | 'emergency' | 'stuck' | 'not_configured'): Promise<void>
}

export type BotInput = { kind: 'text'; text: string } | { kind: 'reply'; id: string; title: string }

export type BotState =
  | 'menu'
  | 'book_service'
  | 'book_practitioner'
  | 'book_date'
  | 'book_time'
  | 'book_who'
  | 'book_name'
  | 'book_confirm'
  | 'manage_list'
  | 'manage_item'
  | 'manage_cancel'
  | 'reports_list'
  | 'done'

export interface SessionData {
  service_id?: string
  /** Practitioner id, or "any". */
  practitioner_id?: string
  date?: string
  page?: number
  slot_start?: number
  slot_practitioner_id?: string
  patient_name?: string
  reschedule_id?: string
  appointment_id?: string
  /** Reply ids of the options last shown, so "2" means the 2nd option. */
  options?: string[]
}

export const SESSION_TTL_MINUTES = 30
export const BOT_PREFIX = 'cb:'
const TIMES_PER_PAGE = 8
const MAX_INVALID = 2

// ------------------------------------------------------------
// Entry point
// ------------------------------------------------------------

export async function handleClinicMessage(deps: BotDeps, input: BotInput): Promise<{ consumed: boolean }> {
  if (!deps.settings.bot_enabled) return { consumed: false }

  let session = await deps.getSession()
  if (session && isExpired(session, deps.now())) {
    await deps.clearSession()
    session = null
  }
  const ctx = new Ctx(deps, session)

  if (input.kind === 'reply') {
    if (!input.id.startsWith(BOT_PREFIX)) return { consumed: false }
    await route(ctx, input.id)
    return { consumed: true }
  }

  const text = input.text.trim()
  // Photos, voice notes, stickers etc. arrive with no text: leave them for staff.
  if (!text) return { consumed: false }
  const norm = normalize(text)

  // Global words that work from anywhere.
  if (session) {
    if (['menu', 'main menu', '0', 'back', 'home'].includes(norm)) {
      await showMenu(ctx, false)
      return { consumed: true }
    }
    if (['stop', 'exit', 'quit', 'cancel', 'bye'].includes(norm)) {
      await deps.clearSession()
      await deps.send.text('No problem 👍 Say *hi* anytime to see the menu again.')
      return { consumed: true }
    }
    if (['agent', 'human', 'talk to someone', 'staff', 'receptionist', 'help'].includes(norm)) {
      await route(ctx, 'cb:m:human')
      return { consumed: true }
    }
  }

  const keyword = matchKeyword(norm, deps.settings.bot_keywords)
  if (keyword && !(session?.state === 'book_name')) {
    if (keyword === 'book' || keyword === 'appointment') await route(ctx, 'cb:m:book')
    else await showMenu(ctx, true)
    return { consumed: true }
  }

  if (!session || session.state === 'done') return { consumed: false }

  // Typed name while collecting it.
  if (session.state === 'book_name') {
    await handleName(ctx, text)
    return { consumed: true }
  }

  // "2" → the second option currently on screen.
  const n = Number(norm)
  const options = session.data.options ?? []
  if (Number.isInteger(n) && n >= 1 && n <= options.length) {
    await route(ctx, options[n - 1])
    return { consumed: true }
  }

  await handleInvalid(ctx)
  return { consumed: true }
}

// ------------------------------------------------------------
// Context helper
// ------------------------------------------------------------

class Ctx {
  constructor(
    readonly deps: BotDeps,
    public session: BotSession | null,
  ) {}

  get s(): ClinicSettings {
    return this.deps.settings
  }
  get tz(): string {
    return this.deps.settings.timezone
  }
  get data(): SessionData {
    return this.session?.data ?? {}
  }

  /** Persist the new state and the options now on screen. */
  async set(state: BotState, data: SessionData, options: string[] = []): Promise<void> {
    const next = { state, data: { ...data, options }, invalid_count: 0 }
    this.session = { ...next, updated_at: this.deps.now().toISOString() }
    await this.deps.saveSession(next)
  }

  private _services?: ClinicService[]
  async services(): Promise<ClinicService[]> {
    this._services ??= (await this.deps.services())
      .filter((s) => s.active)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
    return this._services
  }
  private _practitioners?: ClinicPractitioner[]
  async practitioners(): Promise<ClinicPractitioner[]> {
    this._practitioners ??= (await this.deps.practitioners()).filter((p) => p.active)
    return this._practitioners
  }
  async service(id: string | undefined): Promise<ClinicService | undefined> {
    return id ? (await this.services()).find((s) => s.id === id) : undefined
  }
  async practitioner(id: string | undefined): Promise<ClinicPractitioner | undefined> {
    return id ? (await this.practitioners()).find((p) => p.id === id) : undefined
  }
}

// ------------------------------------------------------------
// Router
// ------------------------------------------------------------

async function route(ctx: Ctx, id: string): Promise<void> {
  const parts = id.slice(BOT_PREFIX.length).split(':')
  const [kind, a, b] = parts

  switch (kind) {
    case 'm':
      return menuChoice(ctx, a)
    case 'svc':
      return chooseService(ctx, a)
    case 'doc':
      return choosePractitioner(ctx, a)
    case 'day':
      return showTimes(ctx, a, 0)
    case 'more':
      return showTimes(ctx, ctx.data.date ?? '', Number(a) || 0)
    case 'slot':
      return chooseSlot(ctx, Number(a), b)
    case 'who':
      return chooseWho(ctx, a)
    case 'ok':
      return confirmChoice(ctx, a)
    case 'appt':
      return showAppointment(ctx, a)
    case 'act':
      return appointmentAction(ctx, a, b)
    case 'cx':
      return cancelChoice(ctx, a, b)
    case 'rep':
      return sendReport(ctx, a)
    case 'rc':
      return attendanceConfirmed(ctx, a)
    default:
      return showMenu(ctx, false)
  }
}

// ------------------------------------------------------------
// Main menu
// ------------------------------------------------------------

const MENU_ROWS: Record<string, { title: string; description: string }> = {
  book: { title: '📅 Book appointment', description: 'Pick a service, dentist and time' },
  manage: { title: '🗓️ My appointments', description: 'View, reschedule or cancel' },
  reports: { title: '📄 My reports', description: 'X-rays, prescriptions & treatment plans' },
  info: { title: '🕘 Hours & location', description: 'Opening times, address and map' },
  services: { title: '💰 Services & prices', description: 'Treatments we offer' },
  emergency: { title: '🚨 Dental emergency', description: 'Severe pain, swelling or injury' },
  human: { title: '👩‍⚕️ Talk to our team', description: 'Chat with the front desk' },
}

async function showMenu(ctx: Ctx, greet: boolean): Promise<void> {
  const name = isRealName(ctx.deps.contact.name) ? firstName(ctx.deps.contact.name) : null
  const welcome = ctx.s.welcome_message.replaceAll('{clinic}', ctx.s.clinic_name)
  const hello = greet ? (name ? `Hi ${name}! 👋\n` : 'Hi there! 👋\n') : ''
  const body = `${hello}${welcome}`

  const row = (key: string): BotListRow => ({ id: `cb:m:${key}`, ...MENU_ROWS[key] })
  const sections: BotListSection[] = [
    { title: 'Appointments', rows: [row('book'), row('manage')] },
    { title: 'Patient services', rows: [row('reports')] },
    { title: 'Clinic', rows: [row('info'), row('services'), row('emergency'), row('human')] },
  ]
  await ctx.deps.send.list(clip(body, 1024), 'View options', sections, {
    header: clip(ctx.s.clinic_name, 60),
    footer: 'Tip: type the option number, e.g. 1',
  })
  await ctx.set('menu', {}, sections.flatMap((s) => s.rows.map((r) => r.id)))
}

async function menuChoice(ctx: Ctx, choice: string): Promise<void> {
  switch (choice) {
    case 'book':
      return startBooking(ctx, {})
    case 'manage':
      return showMyAppointments(ctx)
    case 'reports':
      return showReports(ctx)
    case 'info':
      return showInfo(ctx)
    case 'services':
      return showServiceList(ctx)
    case 'emergency': {
      const phone = ctx.s.phone ? `\n\n📞 Call us: ${ctx.s.phone}` : ''
      await ctx.deps.send.text(`🚨 ${ctx.s.emergency_message}${phone}`)
      await ctx.deps.handoff('emergency')
      await ctx.deps.clearSession()
      return
    }
    case 'human': {
      await ctx.deps.send.text(
        '👩‍⚕️ Connecting you with our team. Someone from the front desk will reply here shortly.\n\nSay *menu* anytime to go back to the options.',
      )
      await ctx.deps.handoff('requested')
      await ctx.deps.clearSession()
      return
    }
    default:
      return showMenu(ctx, false)
  }
}

// ------------------------------------------------------------
// Booking
// ------------------------------------------------------------

async function startBooking(ctx: Ctx, data: SessionData): Promise<void> {
  const services = await ctx.services()
  if (services.length === 0) {
    await ctx.deps.send.text(
      "Online booking isn't open yet, but our team can book you in. Someone will reply here shortly 🙂",
    )
    await ctx.deps.handoff('not_configured')
    await ctx.deps.clearSession()
    return
  }
  if (services.length === 1) return chooseService(ctx, services[0].id, data)

  const rows = services.slice(0, 10).map((s) => {
    const price = formatPrice(s.price, ctx.s.currency)
    return {
      id: `cb:svc:${s.id}`,
      title: clip(s.name, 24),
      description: clip([`${s.duration_minutes} min`, price].filter(Boolean).join(' · '), 72),
    }
  })
  await ctx.deps.send.list('What would you like to book? 🦷', 'Choose service', [{ title: 'Services', rows }], {
    footer: 'Step 1 of 4',
  })
  await ctx.set('book_service', data, rows.map((r) => r.id))
}

async function chooseService(ctx: Ctx, serviceId: string, base: SessionData = ctx.data): Promise<void> {
  const service = await ctx.service(serviceId)
  if (!service) return startBooking(ctx, {})
  const data: SessionData = { reschedule_id: base.reschedule_id, service_id: service.id }

  const eligible = practitionersForService(await ctx.practitioners(), service.id)
  if (eligible.length === 0) {
    await ctx.deps.send.text(`Sorry, ${service.name} can't be booked online right now. Our team will reply here shortly.`)
    await ctx.deps.handoff('not_configured')
    await ctx.deps.clearSession()
    return
  }
  if (eligible.length === 1) return choosePractitioner(ctx, eligible[0].id, data)

  const rows: BotListRow[] = [
    { id: 'cb:doc:any', title: '⚡ First available', description: 'Earliest time with any dentist' },
    ...eligible.slice(0, 9).map((p) => ({
      id: `cb:doc:${p.id}`,
      title: clip(p.name, 24),
      description: p.title ? clip(p.title, 72) : undefined,
    })),
  ]
  await ctx.deps.send.list(`*${service.name}* — who would you like to see?`, 'Choose dentist', [{ title: 'Our team', rows }], {
    footer: 'Step 2 of 4',
  })
  await ctx.set('book_practitioner', data, rows.map((r) => r.id))
}

async function candidatePractitioners(ctx: Ctx, data: SessionData): Promise<ClinicPractitioner[]> {
  const eligible = practitionersForService(await ctx.practitioners(), data.service_id ?? null)
  if (data.practitioner_id && data.practitioner_id !== 'any') {
    return eligible.filter((p) => p.id === data.practitioner_id)
  }
  return eligible
}

async function choosePractitioner(ctx: Ctx, practitionerId: string, base: SessionData = ctx.data): Promise<void> {
  if (!base.service_id) return startBooking(ctx, {})
  const data: SessionData = {
    reschedule_id: base.reschedule_id,
    service_id: base.service_id,
    practitioner_id: practitionerId || 'any',
  }
  return showDays(ctx, data)
}

async function busyWindow(ctx: Ctx, data: SessionData): Promise<BusyInterval[]> {
  const { from, to } = horizonWindow(ctx.s, ctx.deps.now())
  return ctx.deps.busy(from, to, data.reschedule_id)
}

async function showDays(ctx: Ctx, data: SessionData): Promise<void> {
  const service = await ctx.service(data.service_id)
  if (!service) return startBooking(ctx, {})
  const practitioners = await candidatePractitioners(ctx, data)
  const busy = await busyWindow(ctx, data)
  const now = ctx.deps.now()
  const days = availableDays({
    rules: ctx.s,
    durationMinutes: service.duration_minutes,
    practitioners,
    busy,
    now,
    limit: 10,
  })

  if (days.length === 0) {
    await ctx.deps.send.buttons(
      `Sorry, there are no free times for *${service.name}* in the next ${ctx.s.booking_horizon_days} days 😔\nOur team can help find a slot.`,
      [
        { id: 'cb:m:human', title: 'Talk to our team' },
        { id: 'cb:m:menu', title: 'Main menu' },
      ],
    )
    await ctx.set('done', data, ['cb:m:human', 'cb:m:menu'])
    return
  }

  const today = dateKeyIn(now, ctx.tz)
  const tomorrow = addDaysToKey(today, 1)
  const rows = days.map((d) => {
    const label = formatDayLabel(d.slots[0].start, ctx.tz)
    const prefix = d.dateKey === today ? 'Today · ' : d.dateKey === tomorrow ? 'Tomorrow · ' : ''
    const n = d.slots.length
    return {
      id: `cb:day:${d.dateKey}`,
      title: clip(label, 24),
      description: `${prefix}${n} ${n === 1 ? 'time' : 'times'} available`,
    }
  })
  const who = await whoLabel(ctx, data)
  await ctx.deps.send.list(
    `*${service.name}*${who ? ` with ${who}` : ''}\nWhich day suits you? 📅`,
    'Choose day',
    [{ title: 'Available days', rows }],
    { footer: 'Step 3 of 4' },
  )
  await ctx.set('book_date', data, rows.map((r) => r.id))
}

async function whoLabel(ctx: Ctx, data: SessionData): Promise<string | null> {
  if (!data.practitioner_id || data.practitioner_id === 'any') return null
  return (await ctx.practitioner(data.practitioner_id))?.name ?? null
}

async function showTimes(ctx: Ctx, dateKey: string, page: number): Promise<void> {
  const data: SessionData = { ...ctx.data, date: dateKey, page }
  delete data.slot_start
  delete data.slot_practitioner_id
  const service = await ctx.service(data.service_id)
  if (!service || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return startBooking(ctx, {})

  const practitioners = await candidatePractitioners(ctx, data)
  const slots = slotsForDay({
    rules: ctx.s,
    dateKey,
    durationMinutes: service.duration_minutes,
    practitioners,
    busy: await busyWindow(ctx, data),
    now: ctx.deps.now(),
  })
  if (slots.length === 0) {
    await ctx.deps.send.text('That day just filled up — here are the other days with space:')
    return showDays(ctx, data)
  }

  const showName = (data.practitioner_id ?? 'any') === 'any' && practitioners.length > 1
  const names = new Map(practitioners.map((p) => [p.id, p.name]))
  const start = page * TIMES_PER_PAGE
  const pageSlots = slots.slice(start, start + TIMES_PER_PAGE)
  const rows: BotListRow[] = pageSlots.map((s) => {
    const pid = s.practitioner_ids[0]
    return {
      id: `cb:slot:${Math.round(s.start.getTime() / 60_000)}:${pid}`,
      title: formatTime(s.start, ctx.tz),
      description: showName ? clip(`with ${names.get(pid) ?? 'our dentist'}`, 72) : undefined,
    }
  })
  if (page > 0) rows.unshift({ id: `cb:more:${page - 1}`, title: '◀ Earlier times' })
  if (start + TIMES_PER_PAGE < slots.length) rows.push({ id: `cb:more:${page + 1}`, title: 'Later times ▶' })

  const dayLabel = formatDayLabel(pageSlots[0].start, ctx.tz)
  await ctx.deps.send.list(`*${dayLabel}* — pick a time ⏰`, 'Choose time', [{ title: 'Available times', rows }], {
    footer: 'Step 4 of 4 · Times shown in clinic time',
  })
  await ctx.set('book_time', data, rows.map((r) => r.id))
}

async function chooseSlot(ctx: Ctx, epochMinutes: number, practitionerId: string): Promise<void> {
  const data: SessionData = { ...ctx.data, slot_start: epochMinutes, slot_practitioner_id: practitionerId }
  if (!data.service_id || !Number.isFinite(epochMinutes) || !practitionerId) return startBooking(ctx, {})

  if (data.reschedule_id) return showConfirm(ctx, data)

  const name = ctx.deps.contact.name
  if (isRealName(name)) {
    const buttons = [
      { id: 'cb:who:me', title: 'Yes, for me' },
      { id: 'cb:who:other', title: 'Someone else' },
    ]
    await ctx.deps.send.buttons(`Is this appointment for *${name.trim()}*?`, buttons)
    await ctx.set('book_who', data, buttons.map((b) => b.id))
    return
  }
  await ctx.deps.send.text("Almost done! What's the patient's *full name*? ✍️")
  await ctx.set('book_name', { ...data, patient_name: undefined }, [])
}

async function chooseWho(ctx: Ctx, who: string): Promise<void> {
  if (who === 'me' && isRealName(ctx.deps.contact.name)) {
    return showConfirm(ctx, { ...ctx.data, patient_name: ctx.deps.contact.name.trim() })
  }
  await ctx.deps.send.text("What's the patient's *full name*? ✍️")
  await ctx.set('book_name', { ...ctx.data, patient_name: undefined }, [])
}

async function handleName(ctx: Ctx, raw: string): Promise<void> {
  const name = raw.replace(/\s+/g, ' ').trim()
  if (name.length < 2 || name.length > 60 || !/\p{L}/u.test(name)) {
    await ctx.deps.send.text('Please send the patient’s full name (for example: *Priya Sharma*).')
    return
  }
  if (!isRealName(ctx.deps.contact.name)) await ctx.deps.updateContactName(name)
  return showConfirm(ctx, { ...ctx.data, patient_name: name })
}

async function showConfirm(ctx: Ctx, data: SessionData): Promise<void> {
  const service = await ctx.service(data.service_id)
  const practitioner = await ctx.practitioner(data.slot_practitioner_id)
  if (!service || !practitioner || !data.slot_start) return startBooking(ctx, {})

  const start = new Date(data.slot_start * 60_000)
  const lines = [
    data.reschedule_id ? '*Move your appointment to:*' : '*Please confirm your appointment*',
    '',
    `🦷 ${service.name}`,
    `👩‍⚕️ ${practitioner.name}`,
    `📅 ${formatDateTime(start, ctx.tz)}`,
    data.patient_name ? `👤 ${data.patient_name}` : null,
    ctx.s.address ? `📍 ${ctx.s.clinic_name}, ${ctx.s.address}` : `📍 ${ctx.s.clinic_name}`,
  ].filter((l): l is string => l !== null)

  const buttons = [
    { id: 'cb:ok:confirm', title: '✅ Confirm' },
    { id: 'cb:ok:change', title: '🕑 Change time' },
    { id: 'cb:ok:abort', title: '✖ Cancel' },
  ]
  await ctx.deps.send.buttons(clip(lines.join('\n'), 1024), buttons)
  await ctx.set('book_confirm', data, buttons.map((b) => b.id))
}

async function confirmChoice(ctx: Ctx, choice: string): Promise<void> {
  const data = ctx.data
  if (choice === 'change') {
    if (data.date) return showTimes(ctx, data.date, 0)
    return showDays(ctx, data)
  }
  if (choice === 'abort') {
    await ctx.deps.clearSession()
    await ctx.deps.send.buttons('Okay, nothing was booked. 👍', [
      { id: 'cb:m:book', title: 'Start again' },
      { id: 'cb:m:menu', title: 'Main menu' },
    ])
    return
  }

  const service = await ctx.service(data.service_id)
  const practitioner = await ctx.practitioner(data.slot_practitioner_id)
  if (ctx.session?.state !== 'book_confirm' || !service || !practitioner || !data.slot_start) {
    await ctx.deps.send.text('That confirmation has expired — let’s pick a time again.')
    return startBooking(ctx, {})
  }
  const starts_at = new Date(data.slot_start * 60_000)
  const ends_at = new Date(starts_at.getTime() + service.duration_minutes * 60_000)

  if (starts_at.getTime() < ctx.deps.now().getTime() + ctx.s.min_notice_minutes * 60_000) {
    await ctx.deps.send.text('That time is too soon to book now. Here are the next available times:')
    return showDays(ctx, data)
  }

  const result = data.reschedule_id
    ? await ctx.deps.rescheduleAppointment(data.reschedule_id, {
        practitioner_id: practitioner.id,
        starts_at,
        ends_at,
      })
    : await ctx.deps.createAppointment({
        service_id: service.id,
        practitioner_id: practitioner.id,
        starts_at,
        ends_at,
        patient_name: data.patient_name ?? ctx.deps.contact.name ?? 'Patient',
        status: ctx.s.auto_confirm ? 'confirmed' : 'pending',
      })

  if (!result.ok) {
    if (result.reason === 'conflict') {
      await ctx.deps.send.text('So sorry — someone just booked that time 😕 Here’s what’s still free:')
      return data.date ? showTimes(ctx, data.date, 0) : showDays(ctx, data)
    }
    await ctx.deps.send.text('Something went wrong saving your booking. Our team has been notified and will reply here shortly.')
    await ctx.deps.handoff('stuck')
    await ctx.deps.clearSession()
    return
  }

  const when = formatDateTime(starts_at, ctx.tz)
  const pending = !data.reschedule_id && !ctx.s.auto_confirm
  const heading = data.reschedule_id
    ? '✅ *Rescheduled!*'
    : pending
      ? '📝 *Request received!* We’ll confirm your time shortly.'
      : '🎉 *You’re booked!*'
  const reminder = ctx.s.reminders_enabled
    ? `\n\n⏰ We’ll remind you ${ctx.s.reminder_hours_before} hours before.`
    : ''
  const body = [
    heading,
    '',
    `🦷 ${service.name}`,
    `👩‍⚕️ ${practitioner.name}`,
    `📅 ${when}`,
    ctx.s.address ? `📍 ${ctx.s.address}` : null,
  ]
    .filter((l): l is string => l !== null)
    .join('\n')
  await ctx.deps.send.buttons(clip(`${body}${reminder}\n\nNeed to change it? Tap *My appointments* anytime.`, 1024), [
    { id: 'cb:m:manage', title: 'My appointments' },
    { id: 'cb:m:menu', title: 'Main menu' },
  ])
  await ctx.set('done', {}, ['cb:m:manage', 'cb:m:menu'])
}

// ------------------------------------------------------------
// Manage appointments
// ------------------------------------------------------------

async function showMyAppointments(ctx: Ctx): Promise<void> {
  const appts = await ctx.deps.upcoming()
  if (appts.length === 0) {
    const buttons = [
      { id: 'cb:m:book', title: 'Book appointment' },
      { id: 'cb:m:menu', title: 'Main menu' },
    ]
    await ctx.deps.send.buttons("You don't have any upcoming appointments. Would you like to book one?", buttons)
    await ctx.set('done', {}, buttons.map((b) => b.id))
    return
  }
  const rows = appts.slice(0, 10).map((a) => {
    const start = new Date(a.starts_at)
    return {
      id: `cb:appt:${a.id}`,
      title: clip(`${formatDayLabel(start, ctx.tz)} · ${formatTime(start, ctx.tz)}`, 24),
      description: clip(
        `${a.service_name ?? 'Appointment'} · ${a.practitioner_name} · ${STATUS_LABEL[a.status] ?? a.status}`,
        72,
      ),
    }
  })
  const n = appts.length
  await ctx.deps.send.list(
    `You have *${n}* upcoming ${n === 1 ? 'appointment' : 'appointments'}. Tap one to reschedule or cancel.`,
    'View appointments',
    [{ title: 'Upcoming', rows }],
  )
  await ctx.set('manage_list', {}, rows.map((r) => r.id))
}

async function findUpcoming(ctx: Ctx, id: string): Promise<UpcomingAppointment | undefined> {
  return (await ctx.deps.upcoming()).find((a) => a.id === id)
}

async function showAppointment(ctx: Ctx, id: string): Promise<void> {
  const appt = await findUpcoming(ctx, id)
  if (!appt) {
    await ctx.deps.send.text('That appointment is no longer active.')
    return showMyAppointments(ctx)
  }
  const start = new Date(appt.starts_at)
  const body = [
    `🦷 *${appt.service_name ?? 'Appointment'}*`,
    `👩‍⚕️ ${appt.practitioner_name}`,
    `📅 ${formatDateTime(start, ctx.tz)}`,
    `👤 ${appt.patient_name}`,
    `Status: ${STATUS_LABEL[appt.status] ?? appt.status}`,
  ].join('\n')
  const buttons = [
    { id: `cb:act:resched:${appt.id}`, title: '🕑 Reschedule' },
    { id: `cb:act:cancel:${appt.id}`, title: '✖ Cancel it' },
    { id: 'cb:m:menu', title: 'Main menu' },
  ]
  await ctx.deps.send.buttons(body, buttons)
  await ctx.set('manage_item', { appointment_id: appt.id }, buttons.map((b) => b.id))
}

async function appointmentAction(ctx: Ctx, action: string, id: string): Promise<void> {
  const appt = await findUpcoming(ctx, id)
  if (!appt) {
    await ctx.deps.send.text('That appointment is no longer active.')
    return showMyAppointments(ctx)
  }
  if (action === 'resched') {
    const services = await ctx.services()
    const serviceId = appt.service_id && services.some((s) => s.id === appt.service_id) ? appt.service_id : undefined
    if (!serviceId) {
      await ctx.deps.send.text('Our team will help you reschedule this one — someone will reply here shortly.')
      await ctx.deps.handoff('requested')
      await ctx.deps.clearSession()
      return
    }
    const sameDoc = (await ctx.practitioner(appt.practitioner_id)) ? appt.practitioner_id : 'any'
    await ctx.deps.send.text('No problem — let’s find a new time 🗓️')
    return showDays(ctx, { reschedule_id: appt.id, service_id: serviceId, practitioner_id: sameDoc })
  }
  if (action === 'cancel') {
    const start = new Date(appt.starts_at)
    const buttons = [
      { id: `cb:cx:yes:${appt.id}`, title: 'Yes, cancel it' },
      { id: `cb:cx:no:${appt.id}`, title: 'Keep it' },
    ]
    await ctx.deps.send.buttons(
      `Cancel your *${appt.service_name ?? 'appointment'}* on ${formatDateTime(start, ctx.tz)}?`,
      buttons,
    )
    await ctx.set('manage_cancel', { appointment_id: appt.id }, buttons.map((b) => b.id))
    return
  }
  return showMyAppointments(ctx)
}

async function cancelChoice(ctx: Ctx, choice: string, id: string): Promise<void> {
  if (choice !== 'yes') {
    await ctx.deps.send.buttons('Great, your appointment is kept 👍', [{ id: 'cb:m:menu', title: 'Main menu' }])
    await ctx.set('done', {}, ['cb:m:menu'])
    return
  }
  const appt = await findUpcoming(ctx, id)
  if (!appt || !(await ctx.deps.cancelAppointment(id))) {
    await ctx.deps.send.text('That appointment is no longer active.')
    return showMyAppointments(ctx)
  }
  const buttons = [
    { id: 'cb:m:book', title: 'Book a new time' },
    { id: 'cb:m:menu', title: 'Main menu' },
  ]
  await ctx.deps.send.buttons(
    `Your appointment on ${formatDateTime(new Date(appt.starts_at), ctx.tz)} has been cancelled. We hope to see you soon! 🙏`,
    buttons,
  )
  await ctx.set('done', {}, buttons.map((b) => b.id))
}

async function attendanceConfirmed(ctx: Ctx, id: string): Promise<void> {
  const appt = await findUpcoming(ctx, id)
  if (!appt || !(await ctx.deps.confirmAttendance(id))) {
    await ctx.deps.send.text('That appointment is no longer active. Say *hi* to see your options.')
    return
  }
  await ctx.deps.send.text(
    `Thank you! 🙌 See you on ${formatDateTime(new Date(appt.starts_at), ctx.tz)}.${ctx.s.address ? `\n📍 ${ctx.s.address}` : ''}`,
  )
  await ctx.deps.clearSession()
}

// ------------------------------------------------------------
// Reports
// ------------------------------------------------------------

async function showReports(ctx: Ctx): Promise<void> {
  const reports = await ctx.deps.reports()
  if (reports.length === 0) {
    const buttons = [
      { id: 'cb:m:human', title: 'Ask our team' },
      { id: 'cb:m:menu', title: 'Main menu' },
    ]
    await ctx.deps.send.buttons(
      'There are no reports on file for this number yet. When your dentist shares an x-ray, prescription or treatment plan, it will appear here. 📄',
      buttons,
    )
    await ctx.set('done', {}, buttons.map((b) => b.id))
    return
  }
  const rows = reports.slice(0, 10).map((r) => ({
    id: `cb:rep:${r.id}`,
    title: clip(r.title, 24),
    description: `Shared ${formatDayLabel(new Date(r.created_at), ctx.tz)}`,
  }))
  await ctx.deps.send.list('Here are your reports. Tap one and we’ll send the file. 📄', 'View reports', [
    { title: 'Your reports', rows },
  ])
  await ctx.set('reports_list', {}, rows.map((r) => r.id))
}

async function sendReport(ctx: Ctx, id: string): Promise<void> {
  const file = await ctx.deps.reportFile(id)
  if (!file) {
    await ctx.deps.send.text('Sorry, that report is no longer available.')
    return showReports(ctx)
  }
  await ctx.deps.send.document(file.url, file.file_name, file.title)
  const buttons = [
    { id: 'cb:m:reports', title: 'Other reports' },
    { id: 'cb:m:menu', title: 'Main menu' },
  ]
  await ctx.deps.send.buttons('Anything else we can help with?', buttons)
  await ctx.set('done', {}, buttons.map((b) => b.id))
}

// ------------------------------------------------------------
// Info
// ------------------------------------------------------------

async function showInfo(ctx: Ctx): Promise<void> {
  const s = ctx.s
  const lines = [
    `*${s.clinic_name}*`,
    s.address ? `📍 ${s.address}` : null,
    s.maps_url ? `🗺️ ${s.maps_url}` : null,
    s.phone ? `📞 ${s.phone}` : null,
    '',
    '🕘 *Opening hours*',
    ...summarizeHours(s.opening_hours),
  ].filter((l): l is string => l !== null)
  const buttons = [
    { id: 'cb:m:book', title: 'Book appointment' },
    { id: 'cb:m:menu', title: 'Main menu' },
  ]
  await ctx.deps.send.buttons(clip(lines.join('\n'), 1024), buttons)
  await ctx.set('done', {}, buttons.map((b) => b.id))
}

async function showServiceList(ctx: Ctx): Promise<void> {
  const services = await ctx.services()
  const lines = services.length
    ? services.map((sv) => {
        const price = formatPrice(sv.price, ctx.s.currency)
        return `• *${sv.name}* — ${sv.duration_minutes} min${price ? ` · ${price}` : ''}`
      })
    : ['Our team will be happy to tell you about our treatments.']
  const buttons = [
    { id: 'cb:m:book', title: 'Book appointment' },
    { id: 'cb:m:menu', title: 'Main menu' },
  ]
  await ctx.deps.send.buttons(clip(['💰 *Services & prices*', '', ...lines].join('\n'), 1024), buttons)
  await ctx.set('done', {}, buttons.map((b) => b.id))
}

// ------------------------------------------------------------
// Fallbacks
// ------------------------------------------------------------

async function handleInvalid(ctx: Ctx): Promise<void> {
  const session = ctx.session!
  const count = session.invalid_count + 1
  if (count > MAX_INVALID) {
    const buttons = [
      { id: 'cb:m:menu', title: 'Main menu' },
      { id: 'cb:m:human', title: 'Talk to our team' },
    ]
    await ctx.deps.send.buttons("Sorry, I didn't catch that 🙈 Would you like to start over or chat with our team?", buttons)
    await ctx.set('done', {}, buttons.map((b) => b.id))
    return
  }
  await ctx.deps.saveSession({ state: session.state, data: session.data, invalid_count: count })
  const n = session.data.options?.length ?? 0
  const hint = n > 0 ? ` (or type a number 1–${n})` : ''
  await ctx.deps.send.text(`Please tap one of the options above 👆${hint}. Type *menu* to start over.`)
}

// ------------------------------------------------------------
// Utilities
// ------------------------------------------------------------

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[!?.,;:'"’👋🙏😊🙂]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** First keyword the message is, or starts with ("hi there" → "hi"). */
export function matchKeyword(norm: string, keywords: string[]): string | null {
  for (const raw of keywords) {
    const k = normalize(raw)
    if (!k) continue
    if (norm === k || norm.startsWith(`${k} `)) return k
  }
  return null
}

function isExpired(session: BotSession, now: Date): boolean {
  return now.getTime() - new Date(session.updated_at).getTime() > SESSION_TTL_MINUTES * 60_000
}
