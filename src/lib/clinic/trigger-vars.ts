/**
 * Clinic appointment triggers — the pure half (no server imports), so
 * the automation builder can use it in the browser. The outbox drain
 * lives in `./events`.
 */

import type { AutomationTriggerType } from '@/types'
import { firstName, isRealName } from './format'
import { formatDateTime, formatDayLabel, formatTime } from './time'
import type { AppointmentStatus, ClinicSettings } from './types'

export type ClinicEventType = 'booked' | 'confirmed' | 'rescheduled' | 'cancelled' | 'completed' | 'no_show'

export const CLINIC_EVENT_TRIGGER: Record<ClinicEventType, AutomationTriggerType> = {
  booked: 'appointment_booked',
  confirmed: 'appointment_confirmed',
  rescheduled: 'appointment_rescheduled',
  cancelled: 'appointment_cancelled',
  completed: 'appointment_completed',
  no_show: 'appointment_no_show',
}

export const CLINIC_TRIGGERS: AutomationTriggerType[] = Object.values(CLINIC_EVENT_TRIGGER)

export function isClinicTrigger(t: string): boolean {
  return (CLINIC_TRIGGERS as string[]).includes(t)
}

/** Variables every appointment trigger provides, for the builder hint. */
export const CLINIC_TRIGGER_VARS = [
  'first_name',
  'patient_name',
  'service',
  'dentist',
  'date',
  'time',
  'datetime',
  'previous_datetime',
  'clinic',
  'clinic_phone',
  'address',
  'maps_url',
  'website',
  'status',
  'cancel_reason',
  'appointment_id',
] as const

export interface EventAppointment {
  id: string
  account_id: string
  contact_id: string | null
  conversation_id: string | null
  patient_name: string
  starts_at: string
  status: AppointmentStatus
  cancel_reason: string | null
  service_name: string | null
  practitioner_name: string | null
}

export type ClinicProfile = Pick<
  ClinicSettings,
  'clinic_name' | 'timezone' | 'phone' | 'address' | 'maps_url' | 'website_url'
>

/** The `{{vars.*}}` an appointment trigger exposes. Pure — unit tested. */
export function appointmentVars(
  appt: EventAppointment,
  clinic: ClinicProfile,
  previousStartsAt: string | null = null,
): Record<string, string> {
  const tz = clinic.timezone || 'UTC'
  const start = new Date(appt.starts_at)
  return {
    first_name: (isRealName(appt.patient_name) && firstName(appt.patient_name)) || 'there',
    patient_name: appt.patient_name,
    service: appt.service_name ?? 'appointment',
    dentist: appt.practitioner_name ?? '',
    date: formatDayLabel(start, tz),
    time: formatTime(start, tz),
    datetime: formatDateTime(start, tz),
    previous_datetime: previousStartsAt ? formatDateTime(new Date(previousStartsAt), tz) : '',
    clinic: clinic.clinic_name,
    clinic_phone: clinic.phone ?? '',
    address: clinic.address ?? '',
    maps_url: clinic.maps_url ?? '',
    website: clinic.website_url ?? '',
    status: appt.status,
    cancel_reason: appt.cancel_reason ?? '',
    appointment_id: appt.id,
  }
}
