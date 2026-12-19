import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { CLINIC_REPORTS_BUCKET } from '@/lib/clinic/dispatch'

const MAX_BYTES = 20 * 1024 * 1024
const ALLOWED = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])

/**
 * POST multipart/form-data { file, contact_id, title, appointment_id? }
 * Stores a patient report in the private `clinic-reports` bucket. The
 * patient can then fetch it from the WhatsApp bot ("My reports"), or
 * staff can push it with POST /api/clinic/reports/:id.
 */
export async function POST(request: Request) {
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  const contactId = String(form?.get('contact_id') ?? '')
  const title = String(form?.get('title') ?? '').trim()
  const appointmentId = String(form?.get('appointment_id') ?? '') || null

  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a file to upload.' }, { status: 400 })
  if (!ALLOWED.has(file.type)) {
    return NextResponse.json({ error: 'Only PDF, JPG, PNG or WebP files can be shared.' }, { status: 400 })
  }
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'Files must be under 20 MB.' }, { status: 400 })
  if (!title || title.length > 72) {
    return NextResponse.json({ error: 'Give the report a title (up to 72 characters).' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const { data: contact } = await db
    .from('contacts')
    .select('id')
    .eq('id', contactId)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  if (!contact) return NextResponse.json({ error: 'Patient not found.' }, { status: 404 })

  const safeName = file.name.replace(/[^\w.\-]+/g, '_').slice(-80) || 'report'
  const path = `account-${ctx.accountId}/${contactId}/${randomUUID()}-${safeName}`
  const { error: upErr } = await db.storage
    .from(CLINIC_REPORTS_BUCKET)
    .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false })
  if (upErr) return NextResponse.json({ error: upErr.message }, { status: 500 })

  const { data, error } = await db
    .from('clinic_reports')
    .insert({
      account_id: ctx.accountId,
      contact_id: contactId,
      appointment_id: appointmentId,
      title,
      storage_path: path,
      file_name: safeName,
      mime_type: file.type,
      size_bytes: file.size,
      created_by: ctx.userId,
    })
    .select('*')
    .single()
  if (error) {
    await db.storage.from(CLINIC_REPORTS_BUCKET).remove([path])
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ report: data }, { status: 201 })
}
