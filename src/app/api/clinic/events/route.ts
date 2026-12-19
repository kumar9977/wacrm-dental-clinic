import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { processClinicEvents } from '@/lib/clinic/events'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/**
 * POST — fire automations for this account's pending appointment
 * changes now, instead of waiting for the cron. The dashboard calls it
 * right after it saves an appointment. Only the caller's own account is
 * drained, and the events themselves come from the database trigger
 * (migration 073), so the caller can't inject anything.
 */
export async function POST() {
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`clinic-events:${ctx.userId}`, RATE_LIMITS.automationTrigger)
  if (!limit.success) return rateLimitResponse(limit)

  const result = await processClinicEvents({ accountId: ctx.accountId })
  return NextResponse.json(result)
}
