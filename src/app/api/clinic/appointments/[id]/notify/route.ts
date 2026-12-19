import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { loadClinicSettings } from '@/lib/clinic/dispatch'
import { loadNoticeAppointment, sendNotice, type NoticeKind } from '@/lib/clinic/notify'
import { defaultClinicSettings } from '@/lib/clinic/types'

const KINDS: NoticeKind[] = ['created', 'rescheduled', 'cancelled', 'confirmed', 'reminder']

const REASON_TEXT: Record<string, string> = {
  no_contact: 'This appointment has no linked WhatsApp contact.',
  no_conversation: 'This patient has never messaged you on WhatsApp yet.',
  outside_window:
    "WhatsApp only allows free messages within 24h of the patient's last message. Set a reminder template in Clinic setup to reach them later.",
  send_failed: 'WhatsApp rejected the message.',
}

/** POST { kind } — tell the patient about a change made in the dashboard. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const { id } = await params
  const body = (await request.json().catch(() => null)) as { kind?: string } | null
  const kind = KINDS.find((k) => k === body?.kind)
  if (!kind) return NextResponse.json({ error: 'Unknown notice kind' }, { status: 400 })

  const appointment = await loadNoticeAppointment(ctx.accountId, id)
  if (!appointment) return NextResponse.json({ error: 'Appointment not found' }, { status: 404 })
  const settings = (await loadClinicSettings(ctx.accountId)) ?? defaultClinicSettings(ctx.accountId)

  const result = await sendNotice({ kind, appointment, settings, senderUserId: ctx.userId })
  if (!result.sent) {
    return NextResponse.json(
      { sent: false, reason: result.reason, error: REASON_TEXT[result.reason], detail: result.detail },
      { status: 422 },
    )
  }
  return NextResponse.json(result)
}
