import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { loadNoticeAppointment, sendNotice } from '@/lib/clinic/notify'
import { processClinicEvents } from '@/lib/clinic/events'
import type { ClinicSettings } from '@/lib/clinic/types'

/**
 * Appointment reminders.
 *
 * Finds live appointments starting within each clinic's
 * `reminder_hours_before` window that haven't been reminded yet and
 * sends a WhatsApp reminder (interactive buttons inside the 24h window,
 * the configured template outside it). Each appointment is claimed with
 * a conditional UPDATE first, so overlapping cron runs never double-send.
 *
 * It also drains the appointment-events outbox (migration 073), firing
 * any `appointment_*` automations the bot or dashboard didn't already.
 *
 * Auth: `x-cron-secret: $AUTOMATION_CRON_SECRET`, same as the other
 * cron endpoints. Run every 1–5 minutes.
 */

const MAX_PER_RUN = 200

function authorized(request: Request): boolean | null {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return null
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const want = Buffer.from(expected)
  return supplied.length === want.length && timingSafeEqual(supplied, want)
}

export async function GET(request: Request) {
  const auth = authorized(request)
  if (auth === null) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const db = supabaseAdmin()
  const now = new Date()
  const events = await processClinicEvents({ now })

  const { data: clinics, error } = await db
    .from('clinic_settings')
    .select('*')
    .eq('reminders_enabled', true)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const results = { checked: 0, sent: 0, skipped: 0, failed: 0, details: [] as unknown[], events }

  for (const clinic of (clinics ?? []) as ClinicSettings[]) {
    const until = new Date(now.getTime() + clinic.reminder_hours_before * 3_600_000)
    const { data: due } = await db
      .from('clinic_appointments')
      .select('id')
      .eq('account_id', clinic.account_id)
      .in('status', ['pending', 'confirmed'])
      .is('reminder_sent_at', null)
      .gt('starts_at', now.toISOString())
      .lte('starts_at', until.toISOString())
      .order('starts_at')
      .limit(MAX_PER_RUN)
    if (!due?.length) continue

    const { data: config } = await db
      .from('whatsapp_config')
      .select('user_id')
      .eq('account_id', clinic.account_id)
      .maybeSingle()
    if (!config?.user_id) continue

    for (const { id } of due) {
      results.checked++
      // Claim first: only one run can flip reminder_sent_at from NULL.
      const { data: claimed } = await db
        .from('clinic_appointments')
        .update({ reminder_sent_at: now.toISOString() })
        .eq('id', id)
        .is('reminder_sent_at', null)
        .select('id')
      if (!claimed?.length) continue

      const appt = await loadNoticeAppointment(clinic.account_id, id)
      if (!appt) continue
      const result = await sendNotice({
        kind: 'reminder',
        appointment: appt,
        settings: clinic,
        senderUserId: config.user_id,
        now,
      })
      if (result.sent) {
        results.sent++
      } else if (result.reason === 'send_failed') {
        results.failed++
        // Release the claim so the next run retries.
        await db.from('clinic_appointments').update({ reminder_sent_at: null }).eq('id', id)
        results.details.push({ id, reason: result.reason, detail: result.detail })
      } else {
        results.skipped++
        results.details.push({ id, reason: result.reason })
      }
    }
  }

  return NextResponse.json(results)
}
