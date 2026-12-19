import { beforeEach, describe, expect, it, vi } from 'vitest'

// ── In-memory stand-in for the service-role Supabase client ─────────
type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}

function builder(table: string) {
  const filters: ((r: Row) => boolean)[] = []
  let patch: Row | null = null
  let limit = Infinity
  const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)))
  const run = () => {
    const hit = rows().slice(0, limit)
    if (patch) for (const r of hit) Object.assign(r, patch)
    return hit
  }
  const b = {
    select: () => b,
    update: (p: Row) => ((patch = p), b),
    order: () => b,
    limit: (n: number) => ((limit = n), b),
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), b),
    is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), b),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (resolve: (v: { data: Row[]; error: null }) => unknown) => resolve({ data: run(), error: null }),
  }
  return b
}

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({ from: (t: string) => builder(t) }),
}))

const fired: unknown[] = []
vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: vi.fn(async (input: unknown) => void fired.push(input)),
}))

import { appointmentVars, processClinicEvents } from './events'

const NOW = new Date('2026-12-21T05:00:00Z')

function appointment(over: Row = {}): Row {
  return {
    id: 'appt-1',
    account_id: 'acc-1',
    contact_id: 'contact-1',
    conversation_id: 'conv-1',
    patient_name: 'Priya Sharma',
    starts_at: '2026-12-22T05:00:00Z',
    status: 'confirmed',
    cancel_reason: null,
    service: { name: 'Teeth cleaning' },
    practitioner: { name: 'Dr. Mehta' },
    ...over,
  }
}

function event(over: Row = {}): Row {
  return {
    id: 1,
    appointment_id: 'appt-1',
    account_id: 'acc-1',
    contact_id: 'contact-1',
    event_type: 'booked',
    previous_starts_at: null,
    created_at: '2026-12-21T04:59:00Z',
    processed_at: null,
    outcome: null,
    ...over,
  }
}

beforeEach(() => {
  fired.length = 0
  tables.clinic_appointment_events = []
  tables.clinic_appointments = [appointment()]
  tables.clinic_settings = [
    {
      account_id: 'acc-1',
      clinic_name: 'Smile Dental',
      timezone: 'Asia/Kolkata',
      phone: '+91 98000 00000',
      address: 'MG Road, Pune',
      maps_url: 'https://maps.example/smile',
      website_url: null,
    },
  ]
})

describe('appointmentVars', () => {
  const clinic = {
    clinic_name: 'Smile Dental',
    timezone: 'Asia/Kolkata',
    phone: null,
    address: 'MG Road',
    maps_url: null,
    website_url: null,
  }
  const appt = {
    id: 'a',
    account_id: 'acc',
    contact_id: 'c',
    conversation_id: null,
    patient_name: 'Priya Sharma',
    starts_at: '2026-12-22T05:00:00Z',
    status: 'confirmed' as const,
    cancel_reason: null,
    service_name: 'Teeth cleaning',
    practitioner_name: 'Dr. Mehta',
  }

  it('formats the booking in the clinic time zone', () => {
    const v = appointmentVars(appt, clinic)
    expect(v.first_name).toBe('Priya')
    expect(v.service).toBe('Teeth cleaning')
    expect(v.dentist).toBe('Dr. Mehta')
    expect(v.date).toBe('Tue 22 Dec')
    expect(v.time).toBe('10:30 AM')
    expect(v.clinic).toBe('Smile Dental')
    expect(v.previous_datetime).toBe('')
    expect(v.clinic_phone).toBe('')
  })

  it('falls back when the name is only a phone number', () => {
    expect(appointmentVars({ ...appt, patient_name: '+91 98765 43210' }, clinic).first_name).toBe('there')
  })

  it('includes the old time for a reschedule', () => {
    const v = appointmentVars(appt, clinic, '2026-12-21T09:30:00Z')
    expect(v.previous_datetime).toContain('3:00 PM')
  })
})

describe('processClinicEvents', () => {
  it('fires the matching trigger with the appointment details', async () => {
    tables.clinic_appointment_events.push(event({ event_type: 'completed' }))
    const r = await processClinicEvents({ now: NOW })

    expect(r).toEqual({ claimed: 1, fired: 1, skipped: 0 })
    expect(fired).toHaveLength(1)
    expect(fired[0]).toMatchObject({
      accountId: 'acc-1',
      triggerType: 'appointment_completed',
      contactId: 'contact-1',
      context: { conversation_id: 'conv-1', vars: { first_name: 'Priya', clinic: 'Smile Dental' } },
    })
    expect(tables.clinic_appointment_events[0]).toMatchObject({ outcome: 'fired' })
    expect(tables.clinic_appointment_events[0].processed_at).not.toBeNull()
  })

  it('never fires an event twice', async () => {
    tables.clinic_appointment_events.push(event())
    await processClinicEvents({ now: NOW })
    await processClinicEvents({ now: NOW })
    expect(fired).toHaveLength(1)
  })

  it('drops stale events instead of firing them late', async () => {
    tables.clinic_appointment_events.push(event({ created_at: '2026-12-20T05:00:00Z' }))
    const r = await processClinicEvents({ now: NOW })
    expect(r.skipped).toBe(1)
    expect(fired).toHaveLength(0)
    expect(tables.clinic_appointment_events[0]).toMatchObject({ outcome: 'stale' })
  })

  it('skips walk-ins with no contact to message', async () => {
    tables.clinic_appointments = [appointment({ contact_id: null })]
    tables.clinic_appointment_events.push(event({ contact_id: null }))
    const r = await processClinicEvents({ now: NOW })
    expect(r.skipped).toBe(1)
    expect(fired).toHaveLength(0)
    expect(tables.clinic_appointment_events[0]).toMatchObject({ outcome: 'no_contact' })
  })

  it('only drains the requested account', async () => {
    tables.clinic_appointment_events.push(event({ account_id: 'acc-2' }))
    const r = await processClinicEvents({ accountId: 'acc-1', now: NOW })
    expect(r.claimed).toBe(0)
    expect(tables.clinic_appointment_events[0].processed_at).toBeNull()
  })
})
