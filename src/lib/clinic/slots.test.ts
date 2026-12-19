import { describe, expect, it } from 'vitest'
import { availableDays, practitionersForService, slotsForDay, type SlotRules } from './slots'
import { dateKeyIn, formatTime, zonedToUtc } from './time'
import { DEFAULT_OPENING_HOURS } from './types'

const rules: SlotRules = {
  timezone: 'Asia/Kolkata',
  opening_hours: DEFAULT_OPENING_HOURS,
  slot_interval_minutes: 30,
  min_notice_minutes: 0,
  booking_horizon_days: 14,
}

const drA = { id: 'a', working_days: [], service_ids: [], active: true, sort_order: 0 }
const drB = { id: 'b', working_days: [1, 3, 5], service_ids: ['ortho'], active: true, sort_order: 1 }

// Monday 22 Dec 2026, 06:00 IST — before opening.
const NOW = zonedToUtc('2026-12-22', '06:00', 'Asia/Kolkata')

describe('time helpers', () => {
  it('converts clinic wall-clock to UTC', () => {
    expect(zonedToUtc('2026-12-22', '09:00', 'Asia/Kolkata').toISOString()).toBe('2026-12-22T03:30:00.000Z')
    expect(zonedToUtc('2026-07-01', '09:00', 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z')
    expect(zonedToUtc('2026-01-05', '09:00', 'America/New_York').toISOString()).toBe('2026-01-05T14:00:00.000Z')
  })
  it('reads the local date key', () => {
    expect(dateKeyIn(new Date('2026-12-21T20:00:00Z'), 'Asia/Kolkata')).toBe('2026-12-22')
  })
})

describe('slotsForDay', () => {
  it('lays slots across opening hours and skips the lunch break', () => {
    const slots = slotsForDay({
      rules,
      dateKey: '2026-12-22',
      durationMinutes: 30,
      practitioners: [drA],
      busy: [],
      now: NOW,
    })
    const times = slots.map((s) => formatTime(s.start, rules.timezone))
    expect(times[0]).toBe('9:00 AM')
    expect(times.at(-1)).toBe('5:30 PM')
    expect(times).not.toContain('1:00 PM')
    expect(times).not.toContain('1:30 PM')
    // 9–13 = 8 slots, 14–18 = 8 slots
    expect(slots).toHaveLength(16)
  })

  it('does not let a long service run into the break or past close', () => {
    const slots = slotsForDay({
      rules,
      dateKey: '2026-12-22',
      durationMinutes: 60,
      practitioners: [drA],
      busy: [],
      now: NOW,
    })
    const times = slots.map((s) => formatTime(s.start, rules.timezone))
    expect(times).not.toContain('12:30 PM')
    expect(times.at(-1)).toBe('5:00 PM')
  })

  it('removes booked practitioners and keeps the free one', () => {
    const nine = zonedToUtc('2026-12-23', '09:00', rules.timezone)
    const slots = slotsForDay({
      rules,
      dateKey: '2026-12-23', // Wednesday — both work
      durationMinutes: 30,
      practitioners: [drA, drB],
      busy: [{ practitioner_id: 'a', start: nine, end: new Date(nine.getTime() + 30 * 60_000) }],
      now: NOW,
    })
    expect(slots[0].practitioner_ids).toEqual(['b'])
    expect(slots[1].practitioner_ids).toEqual(['a', 'b'])
  })

  it('honours clinic-wide closures', () => {
    const slots = slotsForDay({
      rules,
      dateKey: '2026-12-22',
      durationMinutes: 30,
      practitioners: [drA],
      busy: [
        {
          practitioner_id: null,
          start: zonedToUtc('2026-12-22', '00:00', rules.timezone),
          end: zonedToUtc('2026-12-23', '00:00', rules.timezone),
        },
      ],
      now: NOW,
    })
    expect(slots).toHaveLength(0)
  })

  it('applies minimum notice', () => {
    const slots = slotsForDay({
      rules: { ...rules, min_notice_minutes: 120 },
      dateKey: '2026-12-22',
      durationMinutes: 30,
      practitioners: [drA],
      busy: [],
      now: zonedToUtc('2026-12-22', '10:10', rules.timezone),
    })
    expect(formatTime(slots[0].start, rules.timezone)).toBe('12:30 PM')
  })

  it('returns nothing on closed days and days off', () => {
    expect(
      slotsForDay({ rules, dateKey: '2026-12-27', durationMinutes: 30, practitioners: [drA], busy: [], now: NOW }),
    ).toHaveLength(0) // Sunday
    expect(
      slotsForDay({ rules, dateKey: '2026-12-22', durationMinutes: 30, practitioners: [drB], busy: [], now: NOW }),
    ).toHaveLength(0) // Tuesday, drB works M/W/F
  })
})

describe('availableDays / practitionersForService', () => {
  it('lists only open days, up to the limit', () => {
    const days = availableDays({ rules, durationMinutes: 30, practitioners: [drA], busy: [], now: NOW, limit: 7 })
    expect(days).toHaveLength(7)
    expect(days.map((d) => d.dateKey)).not.toContain('2026-12-27')
  })

  it('filters practitioners by the services they perform', () => {
    expect(practitionersForService([drA, drB], 'cleaning').map((p) => p.id)).toEqual(['a'])
    expect(practitionersForService([drA, drB], 'ortho').map((p) => p.id)).toEqual(['a', 'b'])
  })
})
