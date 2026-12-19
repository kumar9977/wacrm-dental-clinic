/**
 * Webhook adapter for the clinic booking bot.
 *
 * Builds the bot's `BotDeps` from the service-role Supabase client and
 * the shared WhatsApp engine senders, then hands the inbound message to
 * `handleClinicMessage`. Called by the WhatsApp webhook BEFORE Flows,
 * automations and the AI reply: if the clinic bot consumes a message,
 * none of those run for it.
 *
 * Never throws — a failure here must not break the webhook. On error
 * it reports `consumed: false` so the rest of the pipeline still runs.
 */

import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
  engineSendMedia,
  engineSendText,
} from '@/lib/flows/meta-send'
import { processClinicEvents } from './events'
import { handleClinicMessage, type BotDeps, type BotInput, type BotSession, type UpcomingAppointment } from './bot'
import { LIVE_STATUSES, type ClinicSettings } from './types'
import type { BusyInterval } from './slots'

export const CLINIC_REPORTS_BUCKET = 'clinic-reports'

interface DispatchArgs {
  accountId: string
  userId: string
  contactId: string
  conversationId: string
  message: BotInput
}

/** Postgres codes for "slot already taken" (exclusion / unique). */
function isConflict(code: string | undefined): boolean {
  return code === '23P01' || code === '23505'
}

export async function loadClinicSettings(accountId: string): Promise<ClinicSettings | null> {
  const { data, error } = await supabaseAdmin()
    .from('clinic_settings')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) {
    // Table missing (migration 071 not applied yet) → bot simply off.
    if (error.code !== '42P01' && error.code !== 'PGRST205') console.error('[clinic] settings load failed:', error)
    return null
  }
  return (data as ClinicSettings | null) ?? null
}

export async function dispatchInboundToClinicBot(args: DispatchArgs): Promise<{ consumed: boolean }> {
  try {
    const settings = await loadClinicSettings(args.accountId)
    if (!settings || !settings.bot_enabled) return { consumed: false }

    const db = supabaseAdmin()
    const { data: contact } = await db
      .from('contacts')
      .select('id, name, phone')
      .eq('id', args.contactId)
      .eq('account_id', args.accountId)
      .maybeSingle()
    if (!contact) return { consumed: false }

    const target = {
      accountId: args.accountId,
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
    }
    const scope = { account_id: args.accountId, contact_id: args.contactId }

    const deps: BotDeps = {
      now: () => new Date(),
      settings,
      contact: { id: contact.id, name: contact.name, phone: contact.phone },
      send: {
        text: async (text) => void (await engineSendText({ ...target, text })),
        buttons: async (bodyText, buttons, opts) =>
          void (await engineSendInteractiveButtons({
            ...target,
            bodyText,
            buttons,
            headerText: opts?.header,
            footerText: opts?.footer,
          })),
        list: async (bodyText, buttonLabel, sections, opts) =>
          void (await engineSendInteractiveList({
            ...target,
            bodyText,
            buttonLabel,
            sections,
            headerText: opts?.header,
            footerText: opts?.footer,
          })),
        document: async (link, filename, caption) =>
          void (await engineSendMedia({ ...target, kind: 'document', link, filename, caption })),
      },

      services: async () => {
        const { data } = await db.from('clinic_services').select('*').eq('account_id', args.accountId)
        return data ?? []
      },
      practitioners: async () => {
        const { data } = await db.from('clinic_practitioners').select('*').eq('account_id', args.accountId)
        return data ?? []
      },
      busy: async (from, to, excludeId) => {
        let q = db
          .from('clinic_appointments')
          .select('id, practitioner_id, starts_at, ends_at')
          .eq('account_id', args.accountId)
          .in('status', LIVE_STATUSES)
          .lt('starts_at', to.toISOString())
          .gt('ends_at', from.toISOString())
        if (excludeId) q = q.neq('id', excludeId)
        const [{ data: appts }, { data: blocks }] = await Promise.all([
          q,
          db
            .from('clinic_blocked_times')
            .select('practitioner_id, starts_at, ends_at')
            .eq('account_id', args.accountId)
            .lt('starts_at', to.toISOString())
            .gt('ends_at', from.toISOString()),
        ])
        const toBusy = (r: { practitioner_id: string | null; starts_at: string; ends_at: string }): BusyInterval => ({
          practitioner_id: r.practitioner_id,
          start: new Date(r.starts_at),
          end: new Date(r.ends_at),
        })
        return [...(appts ?? []).map(toBusy), ...(blocks ?? []).map(toBusy)]
      },

      getSession: async () => {
        const { data } = await db
          .from('clinic_bot_sessions')
          .select('state, data, invalid_count, updated_at')
          .match(scope)
          .maybeSingle()
        return (data as BotSession | null) ?? null
      },
      saveSession: async (s) => {
        const { error } = await db
          .from('clinic_bot_sessions')
          .upsert({ ...scope, ...s, updated_at: new Date().toISOString() })
        if (error) throw error
      },
      clearSession: async () => {
        await db.from('clinic_bot_sessions').delete().match(scope)
      },

      upcoming: async () => {
        const { data } = await db
          .from('clinic_appointments')
          .select(
            'id, starts_at, ends_at, status, service_id, practitioner_id, patient_name, service:clinic_services(name), practitioner:clinic_practitioners(name)',
          )
          .match(scope)
          .in('status', LIVE_STATUSES)
          .gt('starts_at', new Date().toISOString())
          .order('starts_at')
          .limit(10)
        return (data ?? []).map((r) => {
          const row = r as unknown as UpcomingAppointment & {
            service: { name: string } | null
            practitioner: { name: string } | null
          }
          return {
            id: row.id,
            starts_at: row.starts_at,
            ends_at: row.ends_at,
            status: row.status,
            service_id: row.service_id,
            service_name: row.service?.name ?? null,
            practitioner_id: row.practitioner_id,
            practitioner_name: row.practitioner?.name ?? 'our dentist',
            patient_name: row.patient_name,
          }
        })
      },
      createAppointment: async (input) => {
        const { data, error } = await db
          .from('clinic_appointments')
          .insert({
            ...scope,
            conversation_id: args.conversationId,
            service_id: input.service_id,
            practitioner_id: input.practitioner_id,
            patient_name: input.patient_name,
            patient_phone: contact.phone,
            starts_at: input.starts_at.toISOString(),
            ends_at: input.ends_at.toISOString(),
            status: input.status,
            source: 'whatsapp',
          })
          .select('id')
          .single()
        if (error) {
          if (isConflict(error.code)) return { ok: false, reason: 'conflict' }
          console.error('[clinic] create appointment failed:', error)
          return { ok: false, reason: 'error' }
        }
        return { ok: true, id: data.id }
      },
      rescheduleAppointment: async (id, input) => {
        const { data: current } = await db
          .from('clinic_appointments')
          .select('reschedule_count')
          .match({ ...scope, id })
          .maybeSingle()
        if (!current) return { ok: false, reason: 'error' }
        const { error } = await db
          .from('clinic_appointments')
          .update({
            practitioner_id: input.practitioner_id,
            starts_at: input.starts_at.toISOString(),
            ends_at: input.ends_at.toISOString(),
            reminder_sent_at: null,
            reschedule_count: (current.reschedule_count ?? 0) + 1,
          })
          .match({ ...scope, id })
          .in('status', LIVE_STATUSES)
        if (error) {
          if (isConflict(error.code)) return { ok: false, reason: 'conflict' }
          console.error('[clinic] reschedule failed:', error)
          return { ok: false, reason: 'error' }
        }
        return { ok: true, id }
      },
      cancelAppointment: async (id) => {
        const { data, error } = await db
          .from('clinic_appointments')
          .update({ status: 'cancelled', cancel_reason: 'Cancelled by patient on WhatsApp' })
          .match({ ...scope, id })
          .in('status', LIVE_STATUSES)
          .select('id')
        return !error && (data?.length ?? 0) > 0
      },
      confirmAttendance: async (id) => {
        const { data: row } = await db
          .from('clinic_appointments')
          .select('status')
          .match({ ...scope, id })
          .in('status', LIVE_STATUSES)
          .maybeSingle()
        if (!row) return false
        if (row.status !== 'pending') return true
        const { error } = await db
          .from('clinic_appointments')
          .update({ status: 'confirmed' })
          .match({ ...scope, id, status: 'pending' })
        return !error
      },

      reports: async () => {
        const { data } = await db
          .from('clinic_reports')
          .select('id, title, created_at')
          .match(scope)
          .order('created_at', { ascending: false })
          .limit(10)
        return data ?? []
      },
      reportFile: async (id) => {
        const { data: row } = await db
          .from('clinic_reports')
          .select('id, title, file_name, storage_path')
          .match({ ...scope, id })
          .maybeSingle()
        if (!row) return null
        const { data: signed } = await db.storage
          .from(CLINIC_REPORTS_BUCKET)
          .createSignedUrl(row.storage_path, 60 * 60)
        if (!signed?.signedUrl) return null
        await db.from('clinic_reports').update({ last_sent_at: new Date().toISOString() }).eq('id', id)
        return { url: signed.signedUrl, file_name: row.file_name, title: row.title }
      },

      updateContactName: async (name) => {
        await db.from('contacts').update({ name }).eq('id', args.contactId).eq('account_id', args.accountId)
      },
      handoff: async () => {
        await db
          .from('conversations')
          .update({ status: 'pending', updated_at: new Date().toISOString() })
          .eq('id', args.conversationId)
          .eq('account_id', args.accountId)
      },
    }

    const result = await handleClinicMessage(deps, args.message)
    // A booking / reschedule / cancel the bot just made has queued an
    // appointment event; fire its automations now rather than at the
    // next cron tick. Never throws.
    await processClinicEvents({ accountId: args.accountId })
    return result
  } catch (err) {
    console.error('[clinic] bot dispatch failed:', err)
    return { consumed: false }
  }
}
