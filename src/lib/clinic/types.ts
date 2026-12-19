/**
 * Clinic booking module — shared types. Mirrors migration 071.
 */

export interface DayHours {
  closed?: boolean
  /** "HH:MM" 24h, clinic local time. */
  open?: string
  close?: string
  break_start?: string
  break_end?: string
}

/** Keys are JS weekdays as strings: "0" = Sunday … "6" = Saturday. */
export type OpeningHours = Record<string, DayHours>

export interface ClinicSettings {
  account_id: string
  clinic_name: string
  phone: string | null
  whatsapp_number: string | null
  address: string | null
  maps_url: string | null
  website_url: string | null
  timezone: string
  currency: string
  opening_hours: OpeningHours
  slot_interval_minutes: number
  min_notice_minutes: number
  booking_horizon_days: number
  auto_confirm: boolean
  bot_enabled: boolean
  bot_keywords: string[]
  welcome_message: string
  emergency_message: string
  reminders_enabled: boolean
  reminder_hours_before: number
  reminder_template_name: string | null
  reminder_template_language: string
  created_at?: string
  updated_at?: string
}

export interface ClinicService {
  id: string
  account_id: string
  name: string
  description: string | null
  duration_minutes: number
  price: number | null
  color: string
  active: boolean
  sort_order: number
}

export interface ClinicPractitioner {
  id: string
  account_id: string
  name: string
  title: string | null
  color: string
  working_days: number[]
  service_ids: string[]
  active: boolean
  sort_order: number
}

export type AppointmentStatus =
  | 'pending'
  | 'confirmed'
  | 'checked_in'
  | 'completed'
  | 'cancelled'
  | 'no_show'

export type AppointmentSource = 'whatsapp' | 'dashboard' | 'walk_in' | 'phone'

/** Statuses that hold a slot (mirror the exclusion constraint's WHERE). */
export const LIVE_STATUSES: AppointmentStatus[] = ['pending', 'confirmed', 'checked_in']

export interface ClinicAppointment {
  id: string
  account_id: string
  contact_id: string | null
  conversation_id: string | null
  service_id: string | null
  practitioner_id: string
  patient_name: string
  patient_phone: string | null
  starts_at: string
  ends_at: string
  status: AppointmentStatus
  source: AppointmentSource
  notes: string | null
  cancel_reason: string | null
  reminder_sent_at: string | null
  reschedule_count: number
  created_at: string
  updated_at: string
}

export interface ClinicBlockedTime {
  id: string
  account_id: string
  practitioner_id: string | null
  starts_at: string
  ends_at: string
  reason: string | null
}

export interface ClinicReport {
  id: string
  account_id: string
  contact_id: string
  appointment_id: string | null
  title: string
  storage_path: string
  file_name: string
  mime_type: string
  size_bytes: number
  last_sent_at: string | null
  created_at: string
}

export const DEFAULT_OPENING_HOURS: OpeningHours = {
  '0': { closed: true },
  '1': { open: '09:00', close: '18:00', break_start: '13:00', break_end: '14:00' },
  '2': { open: '09:00', close: '18:00', break_start: '13:00', break_end: '14:00' },
  '3': { open: '09:00', close: '18:00', break_start: '13:00', break_end: '14:00' },
  '4': { open: '09:00', close: '18:00', break_start: '13:00', break_end: '14:00' },
  '5': { open: '09:00', close: '18:00', break_start: '13:00', break_end: '14:00' },
  '6': { open: '09:00', close: '14:00' },
}

/** Defaults for an account that has never saved clinic settings. */
export function defaultClinicSettings(accountId: string): ClinicSettings {
  return {
    account_id: accountId,
    clinic_name: 'Our Clinic',
    phone: null,
    whatsapp_number: null,
    address: null,
    maps_url: null,
    website_url: null,
    timezone: 'UTC',
    currency: 'USD',
    opening_hours: DEFAULT_OPENING_HOURS,
    slot_interval_minutes: 30,
    min_notice_minutes: 120,
    booking_horizon_days: 14,
    auto_confirm: true,
    bot_enabled: true,
    bot_keywords: ['hi', 'hello', 'hey', 'hii', 'menu', 'start', 'book', 'appointment', 'namaste', 'hola'],
    welcome_message: 'Welcome to {clinic}! 🦷 How can we help you today?',
    emergency_message:
      'If you have severe pain, swelling or bleeding, please call us right away. A team member has been alerted and will reply here shortly.',
    reminders_enabled: true,
    reminder_hours_before: 24,
    reminder_template_name: null,
    reminder_template_language: 'en_US',
  }
}
