/**
 * Availability engine — pure functions, no I/O.
 *
 * Given the clinic's rules, the practitioners, and what is already
 * booked or blocked, compute which start times are free for a service.
 * Used by the WhatsApp bot (to offer slots) and by the dashboard (to
 * suggest times in the "new appointment" dialog). The database's
 * exclusion constraint is the final word; this is what we *offer*.
 */

import type { ClinicPractitioner, ClinicSettings, DayHours } from './types'
import { addDaysToKey, dateKeyIn, toMinutes, weekdayOfKey, zonedToUtc } from './time'

export interface BusyInterval {
  /** null = applies to every practitioner (clinic-wide closure). */
  practitioner_id: string | null
  start: Date
  end: Date
}

export interface Slot {
  start: Date
  end: Date
  /** Practitioners free for the whole slot, in their sort order. */
  practitioner_ids: string[]
}

export type SlotRules = Pick<
  ClinicSettings,
  'timezone' | 'opening_hours' | 'slot_interval_minutes' | 'min_notice_minutes' | 'booking_horizon_days'
>

type PractitionerLite = Pick<ClinicPractitioner, 'id' | 'working_days' | 'service_ids' | 'active' | 'sort_order'>

/** Practitioners who can perform `serviceId` (empty service_ids = all). */
export function practitionersForService<T extends PractitionerLite>(
  practitioners: T[],
  serviceId: string | null,
): T[] {
  return practitioners
    .filter((p) => p.active)
    .filter((p) => !serviceId || p.service_ids.length === 0 || p.service_ids.includes(serviceId))
    .sort((a, b) => a.sort_order - b.sort_order)
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd
}

function dayHours(rules: SlotRules, dateKey: string): DayHours | null {
  const h = rules.opening_hours[String(weekdayOfKey(dateKey))]
  if (!h || h.closed || !h.open || !h.close) return null
  if (toMinutes(h.close) <= toMinutes(h.open)) return null
  return h
}

/** Every free slot on one clinic-local day. */
export function slotsForDay(args: {
  rules: SlotRules
  dateKey: string
  durationMinutes: number
  practitioners: PractitionerLite[]
  busy: BusyInterval[]
  now: Date
}): Slot[] {
  const { rules, dateKey, durationMinutes, practitioners, busy, now } = args
  const hours = dayHours(rules, dateKey)
  if (!hours || practitioners.length === 0) return []

  const weekday = weekdayOfKey(dateKey)
  const working = practitioners.filter(
    (p) => p.working_days.length === 0 || p.working_days.includes(weekday),
  )
  if (working.length === 0) return []

  const tz = rules.timezone
  const openMin = toMinutes(hours.open!)
  const closeMin = toMinutes(hours.close!)
  const breakStart = hours.break_start ? toMinutes(hours.break_start) : null
  const breakEnd = hours.break_end ? toMinutes(hours.break_end) : null
  const step = Math.max(5, rules.slot_interval_minutes)
  const earliest = now.getTime() + rules.min_notice_minutes * 60_000

  const dayStart = zonedToUtc(dateKey, '00:00', tz).getTime()
  const dayEnd = zonedToUtc(addDaysToKey(dateKey, 1), '00:00', tz).getTime()
  const relevant = busy.filter((b) => overlaps(b.start.getTime(), b.end.getTime(), dayStart, dayEnd))

  const out: Slot[] = []
  for (let m = openMin; m + durationMinutes <= closeMin; m += step) {
    const endM = m + durationMinutes
    if (breakStart != null && breakEnd != null && overlaps(m, endM, breakStart, breakEnd)) continue

    const hh = String(Math.floor(m / 60)).padStart(2, '0')
    const mm = String(m % 60).padStart(2, '0')
    const start = zonedToUtc(dateKey, `${hh}:${mm}`, tz)
    const startMs = start.getTime()
    if (startMs < earliest) continue
    const endMs = startMs + durationMinutes * 60_000

    const free = working
      .filter(
        (p) =>
          !relevant.some(
            (b) =>
              (b.practitioner_id === null || b.practitioner_id === p.id) &&
              overlaps(startMs, endMs, b.start.getTime(), b.end.getTime()),
          ),
      )
      .map((p) => p.id)

    if (free.length > 0) out.push({ start, end: new Date(endMs), practitioner_ids: free })
  }
  return out
}

export interface DayAvailability {
  dateKey: string
  slots: Slot[]
}

/** Days within the booking horizon that have at least one free slot. */
export function availableDays(args: {
  rules: SlotRules
  durationMinutes: number
  practitioners: PractitionerLite[]
  busy: BusyInterval[]
  now: Date
  limit?: number
}): DayAvailability[] {
  const { rules, limit = 10 } = args
  const today = dateKeyIn(args.now, rules.timezone)
  const days: DayAvailability[] = []
  for (let i = 0; i <= rules.booking_horizon_days && days.length < limit; i++) {
    const dateKey = addDaysToKey(today, i)
    const slots = slotsForDay({ ...args, dateKey })
    if (slots.length > 0) days.push({ dateKey, slots })
  }
  return days
}

/** UTC window that covers the whole booking horizon (for the busy query). */
export function horizonWindow(rules: SlotRules, now: Date): { from: Date; to: Date } {
  const today = dateKeyIn(now, rules.timezone)
  return {
    from: zonedToUtc(today, '00:00', rules.timezone),
    to: zonedToUtc(addDaysToKey(today, rules.booking_horizon_days + 1), '00:00', rules.timezone),
  }
}
