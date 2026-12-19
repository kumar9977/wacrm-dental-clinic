/**
 * Clinic appointment events → automations.
 *
 * Migration 073 records every meaningful appointment change in
 * `clinic_appointment_events`, whoever made it (bot, dashboard, cron).
 * `processClinicEvents` drains that outbox: it claims each row with a
 * conditional UPDATE (so concurrent drains never double-fire), loads the
 * appointment, and fires the matching `appointment_*` automation trigger
 * with the booking details as `{{vars.*}}`.
 *
 * Called right after the bot handles a message, from
 * POST /api/clinic/events (after a dashboard write), and from the clinic
 * cron as a fallback. Never throws.
 */

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { runAutomationsForTrigger } from '@/lib/automations/engine'
import {
  CLINIC_EVENT_TRIGGER,
  appointmentVars,
  type ClinicEventType,
  type ClinicProfile,
  type EventAppointment,
} from './trigger-vars'

export {
  CLINIC_EVENT_TRIGGER,
  CLINIC_TRIGGERS,
  CLINIC_TRIGGER_VARS,
  appointmentVars,
  isClinicTrigger,
  type ClinicEventType,
} from './trigger-vars'

/** Events older than this when drained are dropped, not fired: a
 *  "thanks for visiting" a day late is worse than none. */
export const STALE_AFTER_MS = 6 * 60 * 60 * 1000

const BATCH = 100

interface EventRow {
  id: number
  appointment_id: string
  account_id: string
  contact_id: string | null
  event_type: ClinicEventType
  previous_starts_at: string | null
  created_at: string
}

export interface DrainResult {
  claimed: number
  fired: number
  skipped: number
}

/**
 * Drain pending appointment events, optionally for one account.
 * Safe to run concurrently: each row is claimed exactly once.
 */
export async function processClinicEvents(opts: { accountId?: string; now?: Date } = {}): Promise<DrainResult> {
  const result: DrainResult = { claimed: 0, fired: 0, skipped: 0 }
  try {
    const db = supabaseAdmin()
    const now = opts.now ?? new Date()

    let query = db
      .from('clinic_appointment_events')
      .select('id, appointment_id, account_id, contact_id, event_type, previous_starts_at, created_at')
      .is('processed_at', null)
      .order('id')
      .limit(BATCH)
    if (opts.accountId) query = query.eq('account_id', opts.accountId)
    const { data: pending, error } = await query
    if (error) {
      // Table missing (migration 073 not applied yet) → nothing to do.
      if (error.code !== '42P01' && error.code !== 'PGRST205') console.error('[clinic] events load failed:', error)
      return result
    }
    if (!pending?.length) return result

    const clinics = new Map<string, ClinicProfile | null>()

    for (const ev of pending as EventRow[]) {
      const finish = (outcome: string) =>
        db.from('clinic_appointment_events').update({ outcome }).eq('id', ev.id)

      // Claim: only one drain can flip processed_at from NULL.
      const { data: claimed } = await db
        .from('clinic_appointment_events')
        .update({ processed_at: now.toISOString() })
        .eq('id', ev.id)
        .is('processed_at', null)
        .select('id')
      if (!claimed?.length) continue
      result.claimed++

      if (now.getTime() - new Date(ev.created_at).getTime() > STALE_AFTER_MS) {
        result.skipped++
        await finish('stale')
        continue
      }

      const { data: row } = await db
        .from('clinic_appointments')
        .select(
          'id, account_id, contact_id, conversation_id, patient_name, starts_at, status, cancel_reason, service:clinic_services(name), practitioner:clinic_practitioners(name)',
        )
        .eq('id', ev.appointment_id)
        .eq('account_id', ev.account_id)
        .maybeSingle()
      const raw = row as
        | (Omit<EventAppointment, 'service_name' | 'practitioner_name'> & {
            service: { name: string } | null
            practitioner: { name: string } | null
          })
        | null
      if (!raw?.contact_id) {
        // Walk-ins without a contact have nobody to message.
        result.skipped++
        await finish(raw ? 'no_contact' : 'missing_appointment')
        continue
      }

      if (!clinics.has(ev.account_id)) {
        const { data: s } = await db
          .from('clinic_settings')
          .select('clinic_name, timezone, phone, address, maps_url, website_url')
          .eq('account_id', ev.account_id)
          .maybeSingle()
        clinics.set(ev.account_id, (s as ClinicProfile | null) ?? null)
      }
      const clinic = clinics.get(ev.account_id) ?? {
        clinic_name: 'our clinic',
        timezone: 'UTC',
        phone: null,
        address: null,
        maps_url: null,
        website_url: null,
      }

      const appt: EventAppointment = {
        id: raw.id,
        account_id: raw.account_id,
        contact_id: raw.contact_id,
        conversation_id: raw.conversation_id,
        patient_name: raw.patient_name,
        starts_at: raw.starts_at,
        status: raw.status,
        cancel_reason: raw.cancel_reason,
        service_name: raw.service?.name ?? null,
        practitioner_name: raw.practitioner?.name ?? null,
      }

      await runAutomationsForTrigger({
        accountId: ev.account_id,
        triggerType: CLINIC_EVENT_TRIGGER[ev.event_type],
        contactId: appt.contact_id,
        context: {
          ...(appt.conversation_id ? { conversation_id: appt.conversation_id } : {}),
          vars: appointmentVars(appt, clinic, ev.previous_starts_at),
        },
      })
      result.fired++
      await finish('fired')
    }
  } catch (err) {
    console.error('[clinic] events drain failed:', err)
  }
  return result
}
