import type { OpeningHours } from './types'

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function formatPrice(price: number | null | undefined, currency: string): string | null {
  if (price == null) return null
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      maximumFractionDigits: Number.isInteger(price) ? 0 : 2,
    }).format(price)
  } catch {
    return `${price} ${currency}`
  }
}

/** "9:00 AM" from "09:00". */
export function prettyClock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  const suffix = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`
}

function dayLine(h: OpeningHours[string] | undefined): string {
  if (!h || h.closed || !h.open || !h.close) return 'Closed'
  return `${prettyClock(h.open)} – ${prettyClock(h.close)}`
}

/**
 * Groups consecutive days with identical hours, Monday first:
 *   ["Mon–Fri: 9:00 AM – 6:00 PM", "Sat: 9:00 AM – 2:00 PM", "Sun: Closed"]
 */
export function summarizeHours(hours: OpeningHours): string[] {
  const order = [1, 2, 3, 4, 5, 6, 0]
  const groups: { from: number; to: number; line: string }[] = []
  for (const d of order) {
    const line = dayLine(hours[String(d)])
    const last = groups.at(-1)
    if (last && last.line === line) last.to = d
    else groups.push({ from: d, to: d, line })
  }
  return groups.map((g) =>
    g.from === g.to
      ? `${DAY_SHORT[g.from]}: ${g.line}`
      : `${DAY_SHORT[g.from]}–${DAY_SHORT[g.to]}: ${g.line}`,
  )
}

/** Clip to Meta's per-field limits without breaking surrogate pairs. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const chars = Array.from(text)
  let out = ''
  for (const c of chars) {
    if ((out + c).length > max - 1) break
    out += c
  }
  return `${out}…`
}

export function firstName(name: string | null | undefined): string | null {
  if (!name) return null
  const words = name.trim().split(/\s+/).filter(Boolean)
  // "Dr. Priya Rao" → "Dr. Priya", not "Dr."
  if (words.length > 1 && /^(dr|mr|mrs|ms|miss|prof|sri|smt)\.?$/i.test(words[0])) return `${words[0]} ${words[1]}`
  return words[0] || null
}

/** A contact "name" that's really just their phone number isn't a name. */
export function isRealName(name: string | null | undefined): name is string {
  if (!name) return false
  const t = name.trim()
  if (t.length < 2) return false
  return !/^[+\d][\d\s()-]*$/.test(t)
}

export const STATUS_LABEL: Record<string, string> = {
  pending: 'Awaiting confirmation',
  confirmed: 'Confirmed',
  checked_in: 'Checked in',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
}
