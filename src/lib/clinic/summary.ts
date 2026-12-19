/**
 * Pure roll-ups of clinic appointments for the contact card and the
 * dashboard panel. Unit tested.
 */

import type { AppointmentRow } from './client'
import { dateKeyIn } from './time'
import { LIVE_STATUSES } from './types'

export interface ClinicSummary {
  next: AppointmentRow | null
  lastVisit: AppointmentRow | null
  visits: number
  noShows: number
  recent: AppointmentRow[]
}

/** Pure: roll a contact's appointments up into the card's numbers. */
export function summarizeAppointments(rows: AppointmentRow[], now: number): ClinicSummary {
  const sorted = [...rows].sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const next =
    sorted.find((a) => LIVE_STATUSES.includes(a.status) && new Date(a.ends_at).getTime() >= now) ?? null
  const done = sorted.filter((a) => a.status === 'completed')
  return {
    next,
    lastVisit: done.at(-1) ?? null,
    visits: done.length,
    noShows: sorted.filter((a) => a.status === 'no_show').length,
    recent: sorted.filter((a) => a.id !== next?.id && new Date(a.starts_at).getTime() < now).reverse().slice(0, 3),
  }
}

export interface ClinicToday {
  /** Today's non-cancelled appointments, earliest first. */
  today: AppointmentRow[]
  done: number
  noShows: number
  /** Still to come today (live and not yet ended). */
  remaining: AppointmentRow[]
  /** Awaiting confirmation, any future day. */
  pending: number
  /** Booked over WhatsApp in the last 7 days. */
  viaWhatsAppWeek: number
}

/** Pure: today's numbers for the card. */
export function summarizeToday(rows: AppointmentRow[], tz: string, now: number): ClinicToday {
  const todayKey = dateKeyIn(new Date(now), tz)
  const today = rows
    .filter((a) => a.status !== 'cancelled' && dateKeyIn(new Date(a.starts_at), tz) === todayKey)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  return {
    today,
    done: today.filter((a) => a.status === 'completed').length,
    noShows: today.filter((a) => a.status === 'no_show').length,
    remaining: today.filter((a) => LIVE_STATUSES.includes(a.status) && new Date(a.ends_at).getTime() > now),
    pending: rows.filter((a) => a.status === 'pending' && new Date(a.starts_at).getTime() > now).length,
    viaWhatsAppWeek: rows.filter(
      (a) => a.source === 'whatsapp' && now - new Date(a.created_at).getTime() < 7 * 86_400_000,
    ).length,
  }
}
