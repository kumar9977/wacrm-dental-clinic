'use client'

import { CheckCheck, List, Phone, Video } from 'lucide-react'
import type { ClinicSettings } from '@/lib/clinic/types'

const ROWS = [
  ['📅 Book appointment', 'Pick a service, dentist and time'],
  ['🗓️ My appointments', 'View, reschedule or cancel'],
  ['📄 My reports', 'X-rays, prescriptions & treatment plans'],
  ['🕘 Hours & location', 'Opening times, address and map'],
  ['💰 Services & prices', 'Treatments we offer'],
  ['🚨 Dental emergency', 'Severe pain, swelling or injury'],
  ['👩‍⚕️ Talk to our team', 'Chat with the front desk'],
]

/** A phone mock-up showing exactly what patients see after saying "hi". */
export function WhatsAppPreview({ settings, expanded = true }: { settings: ClinicSettings; expanded?: boolean }) {
  const welcome = settings.welcome_message.replaceAll('{clinic}', settings.clinic_name || 'your clinic')
  return (
    <div className="relative mx-auto w-[300px] rounded-[2.6rem] border border-white/10 bg-zinc-900 p-2.5 shadow-2xl shadow-black/40">
      <div className="absolute top-3.5 left-1/2 z-20 h-5 w-24 -translate-x-1/2 rounded-full bg-black" />
      <div className="relative h-[580px] overflow-hidden rounded-[2.1rem] bg-[#0b141a]">
        {/* Header */}
        <div className="flex items-center gap-2.5 bg-[#202c33] px-3 pt-9 pb-2.5">
          <div className="flex size-8 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-teal-600 text-sm">🦷</div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-white">{settings.clinic_name || 'Your clinic'}</p>
            <p className="text-[10px] text-emerald-300/80">Business account</p>
          </div>
          <Video className="size-4 text-white/70" />
          <Phone className="size-4 text-white/70" />
        </div>

        {/* Chat */}
        <div
          className="flex h-full flex-col gap-2 px-3 py-3"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 20%, rgba(255,255,255,0.025) 1px, transparent 1px), radial-gradient(circle at 70% 60%, rgba(255,255,255,0.02) 1px, transparent 1px)',
            backgroundSize: '22px 22px, 30px 30px',
          }}
        >
          <span className="mx-auto rounded-md bg-[#182229] px-2 py-0.5 text-[10px] text-white/60">TODAY</span>
          <div className="ml-auto max-w-[70%] rounded-lg rounded-tr-none bg-[#005c4b] px-2.5 py-1.5 text-[13px] text-white shadow">
            hi
            <span className="ml-2 inline-flex items-center gap-0.5 align-bottom text-[9px] text-white/60">
              10:02 <CheckCheck className="size-3 text-sky-400" />
            </span>
          </div>
          <div className="max-w-[88%] overflow-hidden rounded-lg rounded-tl-none bg-[#202c33] text-white shadow">
            <div className="px-2.5 pt-2 pb-1">
              <p className="text-[13px] font-semibold">{settings.clinic_name || 'Your clinic'}</p>
              <p className="mt-1 text-[12.5px] leading-snug whitespace-pre-line text-white/90">Hi Priya! 👋{'\n'}{welcome}</p>
              <p className="mt-1 text-[10px] text-white/45">Tip: type the option number, e.g. 1</p>
            </div>
            <div className="flex items-center justify-center gap-1.5 border-t border-white/10 py-2 text-[13px] font-medium text-[#53bdeb]">
              <List className="size-3.5" /> View options
            </div>
          </div>
        </div>

        {/* Expanded list sheet */}
        {expanded ? (
          <div className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-[#202c33] pb-4 shadow-[0_-10px_30px_rgba(0,0,0,0.5)]">
            <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-white/20" />
            <p className="py-2 text-center text-[13px] font-semibold text-white">View options</p>
            <div className="max-h-[300px] overflow-hidden px-4">
              {[
                ['Appointments', ROWS.slice(0, 2)],
                ['Patient services', ROWS.slice(2, 3)],
                ['Clinic', ROWS.slice(3)],
              ].map(([title, rows]) => (
                <div key={title as string}>
                  <p className="pt-2 pb-1 text-[10px] font-medium tracking-wide text-emerald-400/90 uppercase">{title as string}</p>
                  {(rows as string[][]).map(([t, d]) => (
                    <div key={t} className="flex items-center justify-between gap-3 border-b border-white/5 py-1.5">
                      <div className="min-w-0">
                        <p className="truncate text-[12.5px] text-white">{t}</p>
                        <p className="truncate text-[10.5px] text-white/50">{d}</p>
                      </div>
                      <span className="size-3.5 shrink-0 rounded-full border-2 border-white/30" />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
