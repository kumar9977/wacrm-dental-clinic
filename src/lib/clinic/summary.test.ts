import { describe, expect, it } from 'vitest'
import type { AppointmentRow } from './client'
import { summarizeAppointments, summarizeToday } from './summary'

const NOW = new Date('2026-12-21T06:00:00Z').getTime() // 11:30 in Kolkata

function appt(id: string, starts: string, over: Partial<AppointmentRow> = {}): AppointmentRow {
  const s = new Date(starts)
  return {
    id,
    account_id: 'acc',
    contact_id: 'c',
    conversation_id: null,
    service_id: null,
    practitioner_id: 'p',
    patient_name: 'Priya',
    patient_phone: null,
    starts_at: s.toISOString(),
    ends_at: new Date(s.getTime() + 30 * 60_000).toISOString(),
    status: 'confirmed',
    source: 'dashboard',
    notes: null,
    cancel_reason: null,
    reminder_sent_at: null,
    reschedule_count: 0,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    service: null,
    practitioner: null,
    ...over,
  }
}

describe('summarizeAppointments', () => {
  it('finds the next live appointment and counts history', () => {
    const s = summarizeAppointments(
      [
        appt('old1', '2026-10-01T05:00:00Z', { status: 'completed' }),
        appt('old2', '2026-11-01T05:00:00Z', { status: 'completed' }),
        appt('miss', '2026-11-15T05:00:00Z', { status: 'no_show' }),
        appt('later', '2027-01-10T05:00:00Z'),
        appt('soon', '2026-12-28T05:00:00Z', { status: 'pending' }),
        appt('gone', '2026-12-24T05:00:00Z', { status: 'cancelled' }),
      ],
      NOW,
    )
    expect(s.next?.id).toBe('soon')
    expect(s.visits).toBe(2)
    expect(s.noShows).toBe(1)
    expect(s.lastVisit?.id).toBe('old2')
    expect(s.recent.map((a) => a.id)).toEqual(['miss', 'old2', 'old1'])
  })

  it('counts an appointment in progress as the next one', () => {
    const s = summarizeAppointments([appt('now', '2026-12-21T05:45:00Z', { status: 'checked_in' })], NOW)
    expect(s.next?.id).toBe('now')
  })

  it('handles a contact with no appointments', () => {
    expect(summarizeAppointments([], NOW)).toEqual({ next: null, lastVisit: null, visits: 0, noShows: 0, recent: [] })
  })
})

describe('summarizeToday', () => {
  const tz = 'Asia/Kolkata'
  it("splits today's list into done and still to come", () => {
    const s = summarizeToday(
      [
        appt('a', '2026-12-21T03:30:00Z', { status: 'completed' }), // 09:00 IST
        appt('b', '2026-12-21T04:30:00Z', { status: 'no_show' }),
        appt('c', '2026-12-21T08:30:00Z'), // 14:00 IST
        appt('d', '2026-12-21T10:00:00Z', { status: 'cancelled' }),
        appt('e', '2026-12-21T19:00:00Z'), // 00:30 IST tomorrow
        appt('f', '2026-12-23T05:00:00Z', { status: 'pending', source: 'whatsapp', created_at: '2026-12-20T00:00:00Z' }),
      ],
      tz,
      NOW,
    )
    expect(s.today.map((a) => a.id)).toEqual(['a', 'b', 'c'])
    expect(s.done).toBe(1)
    expect(s.noShows).toBe(1)
    expect(s.remaining.map((a) => a.id)).toEqual(['c'])
    expect(s.pending).toBe(1)
    expect(s.viaWhatsAppWeek).toBe(1)
  })
})
