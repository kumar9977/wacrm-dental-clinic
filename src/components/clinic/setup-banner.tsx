'use client'

import Link from 'next/link'
import { ArrowRight, Sparkles } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'

export function SetupBanner() {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-primary/30 bg-gradient-to-r from-primary/15 via-primary/5 to-transparent p-5">
      <div className="pointer-events-none absolute -top-16 -right-10 size-48 rounded-full bg-primary/20 blur-3xl" />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Sparkles className="size-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">Finish setting up your clinic</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Add your hours, services and dentists. Patients can then book themselves on WhatsApp.
            </p>
          </div>
        </div>
        <Link href="/clinic/setup" className={buttonVariants({ size: 'lg' })}>
          Open clinic setup <ArrowRight />
        </Link>
      </div>
    </div>
  )
}
