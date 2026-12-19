'use client'

/**
 * Browser-side data access for the clinic pages. Every read goes
 * through the user's RLS-scoped Supabase client.
 */

import { useCallback, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import {
  defaultClinicSettings,
  type ClinicAppointment,
  type ClinicBlockedTime,
  type ClinicPractitioner,
  type ClinicService,
  type ClinicSettings,
} from './types'

export interface AppointmentRow extends ClinicAppointment {
  service: Pick<ClinicService, 'id' | 'name' | 'color' | 'duration_minutes' | 'price'> | null
  practitioner: Pick<ClinicPractitioner, 'id' | 'name' | 'color' | 'title'> | null
}

export const APPOINTMENT_SELECT =
  '*, service:clinic_services(id, name, color, duration_minutes, price), practitioner:clinic_practitioners(id, name, color, title)'

export interface ClinicData {
  loading: boolean
  /** True when settings were never saved — show the setup prompt. */
  needsSetup: boolean
  settings: ClinicSettings
  services: ClinicService[]
  practitioners: ClinicPractitioner[]
  blocked: ClinicBlockedTime[]
  reload: () => Promise<void>
}

export function useClinicData(): ClinicData {
  const { accountId } = useAuth()
  const [state, setState] = useState<Omit<ClinicData, 'reload'>>({
    loading: true,
    needsSetup: false,
    settings: defaultClinicSettings(''),
    services: [],
    practitioners: [],
    blocked: [],
  })

  const reload = useCallback((): Promise<void> => {
    if (!accountId) return Promise.resolve()
    const db = createClient()
    return Promise.all([
      db.from('clinic_settings').select('*').eq('account_id', accountId).maybeSingle(),
      db.from('clinic_services').select('*').eq('account_id', accountId).order('sort_order').order('name'),
      db.from('clinic_practitioners').select('*').eq('account_id', accountId).order('sort_order').order('name'),
      db
        .from('clinic_blocked_times')
        .select('*')
        .eq('account_id', accountId)
        .gte('ends_at', new Date(Date.now() - 86_400_000).toISOString())
        .order('starts_at'),
    ]).then(([settings, services, practitioners, blocked]) => setState({
      loading: false,
      needsSetup: !settings.data,
      settings: (settings.data as ClinicSettings | null) ?? defaultClinicSettings(accountId),
      services: (services.data as ClinicService[]) ?? [],
      practitioners: (practitioners.data as ClinicPractitioner[]) ?? [],
      blocked: (blocked.data as ClinicBlockedTime[]) ?? [],
    }))
  }, [accountId])

  useEffect(() => {
    void reload()
  }, [reload])

  return { ...state, reload }
}

export async function fetchAppointments(
  accountId: string,
  from: Date,
  to: Date,
): Promise<AppointmentRow[]> {
  const { data, error } = await createClient()
    .from('clinic_appointments')
    .select(APPOINTMENT_SELECT)
    .eq('account_id', accountId)
    .lt('starts_at', to.toISOString())
    .gte('starts_at', from.toISOString())
    .order('starts_at')
    .limit(2000)
  if (error) throw error
  return (data as AppointmentRow[]) ?? []
}

/**
 * Re-run `onChange` whenever an appointment in this account changes —
 * e.g. the WhatsApp bot books a slot while the calendar is open.
 */
export function useAppointmentsRealtime(accountId: string | null, onChange: () => void): void {
  useEffect(() => {
    if (!accountId) return
    const db = createClient()
    let timer: number | null = null
    const channel = db
      .channel(`clinic-appointments-${accountId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'clinic_appointments', filter: `account_id=eq.${accountId}` },
        () => {
          if (timer) window.clearTimeout(timer)
          timer = window.setTimeout(onChange, 400)
        },
      )
      .subscribe()
    return () => {
      if (timer) window.clearTimeout(timer)
      void db.removeChannel(channel)
    }
  }, [accountId, onChange])
}

/** Ask the server to WhatsApp the patient about a change. */
export async function notifyPatient(
  appointmentId: string,
  kind: 'created' | 'rescheduled' | 'cancelled' | 'confirmed' | 'reminder',
): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(`/api/clinic/appointments/${appointmentId}/notify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind }),
  })
  if (res.ok) return { ok: true }
  const body = (await res.json().catch(() => ({}))) as { error?: string }
  return { ok: false, error: body.error ?? 'Could not send the WhatsApp message.' }
}

/** Human message for a failed appointment write. */
export function appointmentErrorMessage(error: { code?: string; message?: string } | null): string {
  if (!error) return 'Something went wrong.'
  if (error.code === '23P01') return 'That dentist already has an appointment at this time.'
  if (error.code === '42501') return "You don't have permission to change appointments."
  return error.message ?? 'Something went wrong.'
}

/**
 * Fire `appointment_*` automations for changes just saved from the
 * dashboard, without waiting for the cron. Fire-and-forget: the cron
 * drains anything this misses.
 */
export function kickClinicEvents(): void {
  void fetch('/api/clinic/events', { method: 'POST' }).catch(() => undefined)
}
