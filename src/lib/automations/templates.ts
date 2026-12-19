import type {
  AutomationStepConfig,
  AutomationStepType,
  AutomationTriggerConfig,
  AutomationTriggerType,
} from '@/types'
import { getT } from '@/lib/i18n/translate'

export type TemplateSlug =
  | 'welcome_message'
  | 'out_of_office'
  | 'lead_qualifier'
  | 'follow_up_reminder'
  | 'clinic_review_request'
  | 'clinic_aftercare'
  | 'clinic_no_show_followup'
  | 'clinic_tag_patients'

export interface TemplateStepSeed {
  step_type: AutomationStepType
  step_config: AutomationStepConfig
  branch?: 'yes' | 'no' | null
  /** Index (within this seed list) of the Condition parent, if nested. */
  parent_index?: number | null
}

export interface AutomationTemplateDefinition {
  slug: TemplateSlug
  name: string
  description: string
  trigger_type: AutomationTriggerType
  trigger_config: AutomationTriggerConfig
  steps: TemplateStepSeed[]
}

const t = getT('StarterAutomations')

/**
 * Automation variables for the clinic template texts. The catalogue
 * uses plain ICU placeholders (`{first_name}`); the literal
 * `{{vars.first_name}}` the engine interpolates is passed in as a value,
 * since braces are ICU syntax.
 */
const CLINIC_VARS = {
  first_name: '{{vars.first_name}}',
  clinic: '{{vars.clinic}}',
  service: '{{vars.service}}',
  time: '{{vars.time}}',
}

/** Comma-separated keyword list from the catalogue → trimmed array. */
function keywords(key: string): string[] {
  return t(key)
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
}

export const AUTOMATION_TEMPLATES: Record<TemplateSlug, AutomationTemplateDefinition> = {
  welcome_message: {
    slug: 'welcome_message',
    name: t('welcome_message.name'),
    description: t('welcome_message.description'),
    // first_inbound_message (added in PR #33) catches both brand-new
    // contacts AND manually-added/imported contacts on their first-ever
    // reply, which is what a user setting up a "welcome" automation
    // almost always wants. new_contact_created would miss the
    // manually-imported case.
    trigger_type: 'first_inbound_message',
    trigger_config: {},
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text: t('welcome_message.text'),
        },
      },
      {
        step_type: 'add_tag',
        step_config: { tag_id: '' },
      },
    ],
  },
  out_of_office: {
    slug: 'out_of_office',
    name: t('out_of_office.name'),
    description: t('out_of_office.description'),
    trigger_type: 'new_message_received',
    trigger_config: {},
    steps: [
      {
        step_type: 'condition',
        step_config: {
          subject: 'time_of_day',
          operand: '18:00-09:00',
        },
      },
      {
        step_type: 'send_message',
        step_config: {
          text: t('out_of_office.text'),
        },
        parent_index: 0,
        branch: 'yes',
      },
    ],
  },
  lead_qualifier: {
    slug: 'lead_qualifier',
    name: t('lead_qualifier.name'),
    description: t('lead_qualifier.description'),
    trigger_type: 'keyword_match',
    trigger_config: {
      keywords: keywords('lead_qualifier.keywords'),
      match_type: 'contains',
    },
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text: t('lead_qualifier.text'),
        },
      },
      {
        step_type: 'wait',
        step_config: { amount: 10, unit: 'minutes' },
      },
      {
        step_type: 'assign_conversation',
        step_config: { mode: 'round_robin' },
      },
    ],
  },
  follow_up_reminder: {
    slug: 'follow_up_reminder',
    name: t('follow_up_reminder.name'),
    description: t('follow_up_reminder.description'),
    trigger_type: 'new_message_received',
    trigger_config: {},
    steps: [
      {
        step_type: 'wait',
        step_config: { amount: 1, unit: 'days' },
      },
      {
        step_type: 'send_message',
        step_config: {
          text: t('follow_up_reminder.text'),
        },
      },
    ],
  },
  // ── Dental clinic (appointment triggers, migration 073) ──────────
  clinic_review_request: {
    slug: 'clinic_review_request',
    name: t('clinic_review_request.name'),
    description: t('clinic_review_request.description'),
    trigger_type: 'appointment_completed',
    trigger_config: {},
    steps: [
      {
        step_type: 'wait',
        step_config: { amount: 2, unit: 'hours' },
      },
      {
        step_type: 'send_message',
        step_config: {
          text: t('clinic_review_request.text', CLINIC_VARS),
        },
      },
    ],
  },
  clinic_aftercare: {
    slug: 'clinic_aftercare',
    name: t('clinic_aftercare.name'),
    description: t('clinic_aftercare.description'),
    trigger_type: 'appointment_completed',
    trigger_config: {},
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text: t('clinic_aftercare.text', CLINIC_VARS),
        },
      },
    ],
  },
  clinic_no_show_followup: {
    slug: 'clinic_no_show_followup',
    name: t('clinic_no_show_followup.name'),
    description: t('clinic_no_show_followup.description'),
    trigger_type: 'appointment_no_show',
    trigger_config: {},
    steps: [
      {
        step_type: 'send_message',
        step_config: {
          text: t('clinic_no_show_followup.text', CLINIC_VARS),
        },
      },
    ],
  },
  clinic_tag_patients: {
    slug: 'clinic_tag_patients',
    name: t('clinic_tag_patients.name'),
    description: t('clinic_tag_patients.description'),
    trigger_type: 'appointment_booked',
    trigger_config: {},
    steps: [
      {
        step_type: 'add_tag',
        step_config: { tag_id: '' },
      },
    ],
  },
}

export function getTemplate(slug: string): AutomationTemplateDefinition | null {
  return AUTOMATION_TEMPLATES[slug as TemplateSlug] ?? null
}
