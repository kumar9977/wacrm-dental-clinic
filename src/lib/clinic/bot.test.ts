import { describe, expect, it } from 'vitest'
import {
  handleClinicMessage,
  matchKeyword,
  normalize,
  type BotDeps,
  type BotSession,
  type BotInput,
  type UpcomingAppointment,
} from './bot'
import { defaultClinicSettings, type ClinicPractitioner, type ClinicService } from './types'
import { zonedToUtc } from './time'
import { firstName } from './format'
import type { BusyInterval } from './slots'

type Sent =
  | { kind: 'text'; text: string }
  | { kind: 'buttons'; body: string; ids: string[]; titles: string[] }
  | { kind: 'list'; body: string; ids: string[]; titles: string[] }
  | { kind: 'document'; url: string }

const TZ = 'Asia/Kolkata'

function makeWorld(opts: { contactName?: string | null; autoConfirm?: boolean } = {}) {
  const settings = {
    ...defaultClinicSettings('acc'),
    clinic_name: 'Smile Dental',
    address: '12 MG Road',
    timezone: TZ,
    min_notice_minutes: 0,
    auto_confirm: opts.autoConfirm ?? true,
  }
  const services: ClinicService[] = [
    { id: 'clean', account_id: 'acc', name: 'Cleaning', description: null, duration_minutes: 30, price: 1500, color: '#0ea5e9', active: true, sort_order: 0 },
    { id: 'rct', account_id: 'acc', name: 'Root canal', description: null, duration_minutes: 60, price: 6000, color: '#f43f5e', active: true, sort_order: 1 },
  ]
  const practitioners: ClinicPractitioner[] = [
    { id: 'drA', account_id: 'acc', name: 'Dr. Asha Rao', title: 'Dentist', color: '#8b5cf6', working_days: [], service_ids: [], active: true, sort_order: 0 },
    { id: 'drB', account_id: 'acc', name: 'Dr. Vikram Shah', title: 'Endodontist', color: '#22c55e', working_days: [], service_ids: [], active: true, sort_order: 1 },
  ]
  const appointments: (UpcomingAppointment & { cancelled?: boolean })[] = []
  const busyExtra: BusyInterval[] = []
  const sent: Sent[] = []
  let session: BotSession | null = null
  let now = zonedToUtc('2026-12-22', '08:00', TZ) // Tuesday
  const contact = { id: 'c1', name: opts.contactName === undefined ? 'Priya Sharma' : opts.contactName, phone: '919800000000' }
  const handoffs: string[] = []
  let nextConflict = false

  const deps: BotDeps = {
    now: () => now,
    settings,
    contact,
    send: {
      text: async (text) => void sent.push({ kind: 'text', text }),
      buttons: async (body, b) => void sent.push({ kind: 'buttons', body, ids: b.map((x) => x.id), titles: b.map((x) => x.title) }),
      list: async (body, _l, sections) => {
        const rows = sections.flatMap((s) => s.rows)
        sent.push({ kind: 'list', body, ids: rows.map((r) => r.id), titles: rows.map((r) => r.title) })
      },
      document: async (url) => void sent.push({ kind: 'document', url }),
    },
    services: async () => services,
    practitioners: async () => practitioners,
    busy: async (_f, _t, exclude) => [
      ...busyExtra,
      ...appointments
        .filter((a) => !a.cancelled && a.id !== exclude)
        .map((a) => ({ practitioner_id: a.practitioner_id, start: new Date(a.starts_at), end: new Date(a.ends_at) })),
    ],
    getSession: async () => session,
    saveSession: async (s) => {
      session = { ...s, updated_at: now.toISOString() }
    },
    clearSession: async () => {
      session = null
    },
    upcoming: async () => appointments.filter((a) => !a.cancelled && new Date(a.starts_at) > now),
    createAppointment: async (input) => {
      if (nextConflict) {
        nextConflict = false
        return { ok: false, reason: 'conflict' }
      }
      const id = `appt${appointments.length + 1}`
      const svc = services.find((s) => s.id === input.service_id)!
      const pr = practitioners.find((p) => p.id === input.practitioner_id)!
      appointments.push({
        id,
        starts_at: input.starts_at.toISOString(),
        ends_at: input.ends_at.toISOString(),
        status: input.status,
        service_id: svc.id,
        service_name: svc.name,
        practitioner_id: pr.id,
        practitioner_name: pr.name,
        patient_name: input.patient_name,
      })
      return { ok: true, id }
    },
    rescheduleAppointment: async (id, input) => {
      const a = appointments.find((x) => x.id === id)!
      a.starts_at = input.starts_at.toISOString()
      a.ends_at = input.ends_at.toISOString()
      a.practitioner_id = input.practitioner_id
      return { ok: true, id }
    },
    cancelAppointment: async (id) => {
      const a = appointments.find((x) => x.id === id)
      if (!a) return false
      a.cancelled = true
      return true
    },
    confirmAttendance: async (id) => {
      const a = appointments.find((x) => x.id === id && !x.cancelled)
      if (!a) return false
      a.status = 'confirmed'
      return true
    },
    reports: async () => [{ id: 'r1', title: 'Panoramic X-ray', created_at: now.toISOString() }],
    reportFile: async (id) => (id === 'r1' ? { url: 'https://files/r1.pdf', file_name: 'xray.pdf', title: 'Panoramic X-ray' } : null),
    updateContactName: async (name) => {
      contact.name = name
    },
    handoff: async (reason) => void handoffs.push(reason),
  }

  const say = (text: string) => handleClinicMessage(deps, { kind: 'text', text })
  const tap = (id: string) => handleClinicMessage(deps, { kind: 'reply', id, title: '' } as BotInput)
  const last = () => sent.at(-1)!
  const lastIds = () => {
    const m = last()
    return m.kind === 'list' || m.kind === 'buttons' ? m.ids : []
  }
  return {
    deps,
    settings,
    sent,
    appointments,
    busyExtra,
    handoffs,
    contact,
    say,
    tap,
    last,
    lastIds,
    session: () => session,
    setNow: (d: Date) => (now = d),
    conflictNext: () => (nextConflict = true),
  }
}

describe('keyword matching', () => {
  it('matches greetings at the start of a message only', () => {
    const kw = ['hi', 'hello', 'book']
    expect(matchKeyword(normalize('Hi!'), kw)).toBe('hi')
    expect(matchKeyword(normalize('hello doctor'), kw)).toBe('hello')
    expect(matchKeyword(normalize('Hi 👋'), kw)).toBe('hi')
    expect(matchKeyword(normalize('this is hi'), kw)).toBeNull()
    expect(matchKeyword(normalize('history'), kw)).toBeNull()
  })
})

describe('clinic bot', () => {
  it('greets with the main menu on "hi"', async () => {
    const w = makeWorld()
    expect((await w.say('hi')).consumed).toBe(true)
    const m = w.last()
    expect(m.kind).toBe('list')
    if (m.kind !== 'list') return
    expect(m.body).toContain('Hi Priya! 👋')
    expect(m.body).toContain('Welcome to Smile Dental')
    expect(m.ids).toEqual([
      'cb:m:book',
      'cb:m:manage',
      'cb:m:reports',
      'cb:m:info',
      'cb:m:services',
      'cb:m:emergency',
      'cb:m:human',
    ])
  })

  it('books an appointment end to end', async () => {
    const w = makeWorld()
    await w.say('hi')
    await w.tap('cb:m:book')
    expect(w.lastIds()).toEqual(['cb:svc:clean', 'cb:svc:rct'])

    await w.tap('cb:svc:clean')
    expect(w.lastIds()[0]).toBe('cb:doc:any')

    await w.tap('cb:doc:any')
    const days = w.lastIds()
    expect(days[0]).toBe('cb:day:2026-12-22')
    expect(days).not.toContain('cb:day:2026-12-27') // Sunday closed

    await w.tap(days[0])
    const times = w.last()
    expect(times.kind).toBe('list')
    if (times.kind !== 'list') return
    expect(times.titles[0]).toBe('9:00 AM')
    expect(times.titles.at(-1)).toBe('Later times ▶')

    await w.tap(times.ids[2]) // 10:00 AM
    expect(w.last().kind).toBe('buttons')
    expect(w.lastIds()).toEqual(['cb:who:me', 'cb:who:other'])

    await w.tap('cb:who:me')
    const confirm = w.last()
    expect(confirm.kind === 'buttons' && confirm.body).toContain('Cleaning')
    expect(confirm.kind === 'buttons' && confirm.body).toContain('10:00 AM')

    await w.tap('cb:ok:confirm')
    expect(w.appointments).toHaveLength(1)
    expect(w.appointments[0]).toMatchObject({
      practitioner_id: 'drA',
      patient_name: 'Priya Sharma',
      status: 'confirmed',
      starts_at: zonedToUtc('2026-12-22', '10:00', TZ).toISOString(),
    })
    const done = w.last()
    expect(done.kind === 'buttons' && done.body).toContain('You’re booked!')
  })

  it('asks for a name when the contact has none and saves it', async () => {
    const w = makeWorld({ contactName: '919800000000' })
    await w.tap('cb:m:book')
    await w.tap('cb:svc:clean')
    await w.tap('cb:doc:drB')
    await w.tap(w.lastIds()[0])
    await w.tap(w.lastIds()[0])
    expect(w.session()?.state).toBe('book_name')
    await w.say('1')
    expect(w.last()).toMatchObject({ kind: 'text' }) // rejected — no letters
    await w.say('  Rahul   Verma ')
    expect(w.contact.name).toBe('Rahul Verma')
    await w.tap('cb:ok:confirm')
    expect(w.appointments[0]).toMatchObject({ patient_name: 'Rahul Verma', practitioner_id: 'drB' })
  })

  it('creates pending appointments when auto-confirm is off', async () => {
    const w = makeWorld({ autoConfirm: false })
    await w.tap('cb:m:book')
    await w.tap('cb:svc:clean')
    await w.tap('cb:doc:drA')
    await w.tap(w.lastIds()[0])
    await w.tap(w.lastIds()[0])
    await w.tap('cb:who:me')
    await w.tap('cb:ok:confirm')
    expect(w.appointments[0].status).toBe('pending')
    const m = w.last()
    expect(m.kind === 'buttons' && m.body).toContain('Request received')
  })

  it('recovers when the slot is taken at the last second', async () => {
    const w = makeWorld()
    await w.tap('cb:m:book')
    await w.tap('cb:svc:clean')
    await w.tap('cb:doc:drA')
    await w.tap(w.lastIds()[0])
    await w.tap(w.lastIds()[0])
    await w.tap('cb:who:me')
    w.conflictNext()
    await w.tap('cb:ok:confirm')
    expect(w.appointments).toHaveLength(0)
    expect(w.sent.some((m) => m.kind === 'text' && m.text.includes('someone just booked'))).toBe(true)
    expect(w.session()?.state).toBe('book_time')
  })

  it('hides slots that are already booked', async () => {
    const w = makeWorld()
    const nine = zonedToUtc('2026-12-22', '09:00', TZ)
    w.busyExtra.push({ practitioner_id: null, start: nine, end: new Date(nine.getTime() + 60 * 60_000) })
    await w.tap('cb:m:book')
    await w.tap('cb:svc:clean')
    await w.tap('cb:doc:any')
    await w.tap('cb:day:2026-12-22')
    const m = w.last()
    expect(m.kind === 'list' && m.titles[0]).toBe('10:00 AM')
  })

  it('lets a patient reschedule and cancel from "My appointments"', async () => {
    const w = makeWorld()
    await w.tap('cb:m:book')
    await w.tap('cb:svc:clean')
    await w.tap('cb:doc:drA')
    await w.tap('cb:day:2026-12-23')
    await w.tap(w.lastIds()[0])
    await w.tap('cb:who:me')
    await w.tap('cb:ok:confirm')
    const id = w.appointments[0].id

    await w.say('hi')
    await w.tap('cb:m:manage')
    expect(w.lastIds()).toEqual([`cb:appt:${id}`])
    await w.tap(`cb:appt:${id}`)
    expect(w.lastIds()).toEqual([`cb:act:resched:${id}`, `cb:act:cancel:${id}`, 'cb:m:menu'])

    await w.tap(`cb:act:resched:${id}`)
    await w.tap('cb:day:2026-12-24')
    await w.tap(w.lastIds()[1]) // 9:30
    expect(w.session()?.state).toBe('book_confirm') // no "who" step on reschedule
    await w.tap('cb:ok:confirm')
    expect(w.appointments[0].starts_at).toBe(zonedToUtc('2026-12-24', '09:30', TZ).toISOString())
    expect(w.appointments).toHaveLength(1)

    await w.tap(`cb:act:cancel:${id}`)
    await w.tap(`cb:cx:yes:${id}`)
    expect(w.appointments[0].cancelled).toBe(true)
  })

  it('confirms attendance from a reminder button', async () => {
    const w = makeWorld({ autoConfirm: false })
    await w.tap('cb:m:book')
    await w.tap('cb:svc:clean')
    await w.tap('cb:doc:drA')
    await w.tap('cb:day:2026-12-23')
    await w.tap(w.lastIds()[0])
    await w.tap('cb:who:me')
    await w.tap('cb:ok:confirm')
    expect(w.appointments[0].status).toBe('pending')
    await w.tap(`cb:rc:${w.appointments[0].id}`)
    expect(w.appointments[0].status).toBe('confirmed')
    expect(w.last()).toMatchObject({ kind: 'text' })
  })

  it('sends a report as a document', async () => {
    const w = makeWorld()
    await w.tap('cb:m:reports')
    expect(w.lastIds()).toEqual(['cb:rep:r1'])
    await w.tap('cb:rep:r1')
    expect(w.sent.some((m) => m.kind === 'document' && m.url === 'https://files/r1.pdf')).toBe(true)
  })

  it('accepts typed option numbers and nudges on nonsense', async () => {
    const w = makeWorld()
    await w.say('hello')
    await w.say('1') // Book appointment
    expect(w.session()?.state).toBe('book_service')
    await w.say('asdf')
    expect(w.last()).toMatchObject({ kind: 'text' })
    await w.say('qwer')
    await w.say('zxcv')
    expect(w.lastIds()).toEqual(['cb:m:menu', 'cb:m:human'])
  })

  it('hands off to a human on request and on emergencies', async () => {
    const w = makeWorld()
    await w.tap('cb:m:emergency')
    await w.say('hi')
    await w.say('agent')
    expect(w.handoffs).toEqual(['emergency', 'requested'])
    expect(w.session()).toBeNull()
  })

  it('stays out of the way when disabled, idle, or for other bots’ buttons', async () => {
    const w = makeWorld()
    expect((await w.say('what time is it')).consumed).toBe(false)
    expect((await w.tap('flow_reply_1')).consumed).toBe(false)
    w.settings.bot_enabled = false
    expect((await w.say('hi')).consumed).toBe(false)
  })

  it('leaves captionless photos and voice notes for staff mid-booking', async () => {
    const w = makeWorld()
    await w.tap('cb:m:book')
    const sent = w.sent.length
    expect((await w.say('')).consumed).toBe(false)
    expect(w.sent.length).toBe(sent)
    expect(w.session()?.state).toBe('book_service')
  })

  it('expires idle sessions', async () => {
    const w = makeWorld()
    await w.tap('cb:m:book')
    w.setNow(new Date(zonedToUtc('2026-12-22', '08:00', TZ).getTime() + 31 * 60_000))
    expect((await w.say('2')).consumed).toBe(false)
  })
})

describe('firstName', () => {
  it('keeps a title with the name', () => {
    expect(firstName('Dr. Priya Rao')).toBe('Dr. Priya')
    expect(firstName('Ananya Iyer')).toBe('Ananya')
    expect(firstName('  ')).toBeNull()
  })
})
