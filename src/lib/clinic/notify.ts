/**
 * Outbound patient messages: reminders and "your appointment changed"
 * notices sent when staff edit a booking from the dashboard.
 *
 * WhatsApp only allows free-form messages within 24 hours of the
 * patient's last message. Inside that window we send interactive
 * buttons (so the patient can confirm / reschedule / cancel with one
 * tap). Outside it, a reminder needs an approved template — set
 * `reminder_template_name` in clinic settings — otherwise it is skipped
 * and reported back, never silently dropped.
 */

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { engineSendInteractiveButtons, engineSendText } from '@/lib/flows/meta-send'
import { engineSendTemplate } from '@/lib/automations/meta-send'
import { formatDateTime } from './time'
import type { ClinicSettings } from './types'

const WINDOW_MS = 24 * 60 * 60 * 1000

export type NoticeKind = 'created' | 'rescheduled' | 'cancelled' | 'confirmed' | 'reminder'

export interface NoticeAppointment {
  id: string
  account_id: string
  contact_id: string | null
  conversation_id: string | null
  patient_name: string
  starts_at: string
  status: string
  service_name: string | null
  practitioner_name: string | null
}

export type NoticeResult =
  | { sent: true; via: 'session' | 'template' }
  | { sent: false; reason: 'no_contact' | 'no_conversation' | 'outside_window' | 'send_failed'; detail?: string }

/** The message text for each notice. Pure — unit tested. */
export function noticeText(kind: NoticeKind, appt: NoticeAppointment, s: ClinicSettings): string {
  const when = formatDateTime(new Date(appt.starts_at), s.timezone)
  const what = appt.service_name ?? 'appointment'
  const who = appt.practitioner_name ? ` with ${appt.practitioner_name}` : ''
  const first = appt.patient_name.split(/\s+/)[0]
  const where = s.address ? `\n📍 ${s.clinic_name}, ${s.address}` : `\n📍 ${s.clinic_name}`
  switch (kind) {
    case 'created':
      return `Hi ${first}! Your *${what}*${who} is booked for *${when}*.${where}\n\nReply *hi* anytime to manage your booking.`
    case 'confirmed':
      return `Good news, ${first}! ✅ Your *${what}*${who} on *${when}* is confirmed.${where}`
    case 'rescheduled':
      return `Hi ${first}, your *${what}*${who} has been moved to *${when}*.${where}\n\nReply *hi* if this time doesn't work.`
    case 'cancelled':
      return `Hi ${first}, your *${what}* on *${when}* has been cancelled. Reply *hi* to book a new time. 🙏`
    case 'reminder':
      return `⏰ *Reminder:* ${first}, your *${what}*${who} is on *${when}*.${where}\n\nWill you be able to make it?`
  }
}

async function resolveConversationId(
  db: ReturnType<typeof supabaseAdmin>,
  appt: NoticeAppointment,
): Promise<{ id: string; last_inbound_at: string | null } | null> {
  if (appt.conversation_id) {
    const { data } = await db
      .from('conversations')
      .select('id, last_inbound_at')
      .eq('id', appt.conversation_id)
      .eq('account_id', appt.account_id)
      .maybeSingle()
    if (data) return data
  }
  if (!appt.contact_id) return null
  const { data } = await db
    .from('conversations')
    .select('id, last_inbound_at')
    .eq('account_id', appt.account_id)
    .eq('contact_id', appt.contact_id)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle()
  return data ?? null
}

export async function sendNotice(args: {
  kind: NoticeKind
  appointment: NoticeAppointment
  settings: ClinicSettings
  senderUserId: string
  now?: Date
}): Promise<NoticeResult> {
  const { kind, appointment: appt, settings: s } = args
  if (!appt.contact_id) return { sent: false, reason: 'no_contact' }
  const db = supabaseAdmin()
  const conv = await resolveConversationId(db, appt)
  if (!conv) return { sent: false, reason: 'no_conversation' }

  const target = {
    accountId: appt.account_id,
    userId: args.senderUserId,
    conversationId: conv.id,
    contactId: appt.contact_id,
  }
  const now = (args.now ?? new Date()).getTime()
  const inWindow = !!conv.last_inbound_at && now - new Date(conv.last_inbound_at).getTime() < WINDOW_MS

  try {
    if (inWindow) {
      const text = noticeText(kind, appt, s)
      if (kind === 'reminder') {
        await engineSendInteractiveButtons({
          ...target,
          bodyText: text,
          buttons: [
            { id: `cb:rc:${appt.id}`, title: "👍 I'll be there" },
            { id: `cb:act:resched:${appt.id}`, title: '🕑 Reschedule' },
            { id: `cb:act:cancel:${appt.id}`, title: '✖ Cancel' },
          ],
        })
      } else {
        await engineSendText({ ...target, text })
      }
      return { sent: true, via: 'session' }
    }
    if (kind === 'reminder' && s.reminder_template_name) {
      await engineSendTemplate({
        ...target,
        templateName: s.reminder_template_name,
        language: s.reminder_template_language,
        params: [
          appt.patient_name.split(/\s+/)[0],
          appt.service_name ?? 'appointment',
          formatDateTime(new Date(appt.starts_at), s.timezone),
          s.clinic_name,
        ],
      })
      return { sent: true, via: 'template' }
    }
    return { sent: false, reason: 'outside_window' }
  } catch (err) {
    return { sent: false, reason: 'send_failed', detail: err instanceof Error ? err.message : String(err) }
  }
}

/** Load an appointment with the names a notice needs. */
export async function loadNoticeAppointment(accountId: string, id: string): Promise<NoticeAppointment | null> {
  const { data } = await supabaseAdmin()
    .from('clinic_appointments')
    .select(
      'id, account_id, contact_id, conversation_id, patient_name, starts_at, status, service:clinic_services(name), practitioner:clinic_practitioners(name)',
    )
    .eq('account_id', accountId)
    .eq('id', id)
    .maybeSingle()
  if (!data) return null
  const row = data as unknown as Omit<NoticeAppointment, 'service_name' | 'practitioner_name'> & {
    service: { name: string } | null
    practitioner: { name: string } | null
  }
  return {
    id: row.id,
    account_id: row.account_id,
    contact_id: row.contact_id,
    conversation_id: row.conversation_id,
    patient_name: row.patient_name,
    starts_at: row.starts_at,
    status: row.status,
    service_name: row.service?.name ?? null,
    practitioner_name: row.practitioner?.name ?? null,
  }
}
