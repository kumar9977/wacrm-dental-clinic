import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { engineSendMedia } from '@/lib/flows/meta-send'
import { CLINIC_REPORTS_BUCKET } from '@/lib/clinic/dispatch'

type Params = { params: Promise<{ id: string }> }

async function loadReport(accountId: string, id: string) {
  const { data } = await supabaseAdmin()
    .from('clinic_reports')
    .select('*')
    .eq('account_id', accountId)
    .eq('id', id)
    .maybeSingle()
  return data
}

/** GET — redirect to a short-lived signed URL to view / download. */
export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await getCurrentAccount()
    const { id } = await params
    const report = await loadReport(ctx.accountId, id)
    if (!report) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data } = await supabaseAdmin()
      .storage.from(CLINIC_REPORTS_BUCKET)
      .createSignedUrl(report.storage_path, 300)
    if (!data?.signedUrl) return NextResponse.json({ error: 'File missing' }, { status: 404 })
    return NextResponse.redirect(data.signedUrl)
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST — send the report to the patient on WhatsApp as a document. */
export async function POST(_request: Request, { params }: Params) {
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const { id } = await params
  const db = supabaseAdmin()
  const report = await loadReport(ctx.accountId, id)
  if (!report) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const { data: conv } = await db
    .from('conversations')
    .select('id, last_inbound_at')
    .eq('account_id', ctx.accountId)
    .eq('contact_id', report.contact_id)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle()
  if (!conv) {
    return NextResponse.json({ error: 'This patient has never messaged you on WhatsApp yet.' }, { status: 422 })
  }
  if (!conv.last_inbound_at || Date.now() - new Date(conv.last_inbound_at).getTime() > 24 * 3_600_000) {
    return NextResponse.json(
      {
        error:
          "Outside WhatsApp's 24-hour window. The patient can still get it anytime: they say hi and tap \"My reports\".",
      },
      { status: 422 },
    )
  }

  const { data: signed } = await db.storage.from(CLINIC_REPORTS_BUCKET).createSignedUrl(report.storage_path, 3600)
  if (!signed?.signedUrl) return NextResponse.json({ error: 'File missing' }, { status: 404 })
  try {
    await engineSendMedia({
      accountId: ctx.accountId,
      userId: ctx.userId,
      conversationId: conv.id,
      contactId: report.contact_id,
      kind: report.mime_type === 'application/pdf' ? 'document' : 'image',
      link: signed.signedUrl,
      filename: report.file_name,
      caption: report.title,
    })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Send failed' }, { status: 502 })
  }
  await db.from('clinic_reports').update({ last_sent_at: new Date().toISOString() }).eq('id', id)
  return NextResponse.json({ sent: true })
}

/** DELETE — remove the report row and its file. */
export async function DELETE(_request: Request, { params }: Params) {
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const { id } = await params
  const report = await loadReport(ctx.accountId, id)
  if (!report) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const db = supabaseAdmin()
  await db.storage.from(CLINIC_REPORTS_BUCKET).remove([report.storage_path])
  await db.from('clinic_reports').delete().eq('id', id).eq('account_id', ctx.accountId)
  return NextResponse.json({ deleted: true })
}
