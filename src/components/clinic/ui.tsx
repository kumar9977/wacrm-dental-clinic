'use client'

import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import type { AppointmentStatus } from '@/lib/clinic/types'
import { STATUS_LABEL } from '@/lib/clinic/format'

export function PageHeader({
  icon,
  eyebrow,
  title,
  description,
  actions,
}: {
  icon?: ReactNode
  eyebrow?: string
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex items-start gap-3">
        {icon ? (
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/25 to-primary/5 text-primary ring-1 ring-primary/20">
            {icon}
          </div>
        ) : null}
        <div className="min-w-0">
          {eyebrow ? (
            <p className="text-[11px] font-semibold tracking-[0.14em] text-primary uppercase">{eyebrow}</p>
          ) : null}
          <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">{title}</h1>
          {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

const STATUS_STYLE: Record<AppointmentStatus, string> = {
  pending: 'bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25',
  confirmed: 'bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25',
  checked_in: 'bg-violet-500/12 text-violet-600 dark:text-violet-300 ring-violet-500/25',
  completed: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25',
  cancelled: 'bg-muted text-muted-foreground ring-border line-through decoration-1',
  no_show: 'bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25',
}

const STATUS_DOT: Record<AppointmentStatus, string> = {
  pending: 'bg-amber-500',
  confirmed: 'bg-sky-500',
  checked_in: 'bg-violet-500',
  completed: 'bg-emerald-500',
  cancelled: 'bg-muted-foreground',
  no_show: 'bg-rose-500',
}

export function StatusBadge({ status, className }: { status: AppointmentStatus; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset',
        STATUS_STYLE[status],
        className,
      )}
    >
      <span className={cn('size-1.5 rounded-full', STATUS_DOT[status])} />
      {status === 'pending' ? 'Pending' : STATUS_LABEL[status]}
    </span>
  )
}

export function SourceBadge({ source }: { source: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    whatsapp: { label: 'WhatsApp', cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' },
    dashboard: { label: 'Front desk', cls: 'bg-muted text-muted-foreground' },
    walk_in: { label: 'Walk-in', cls: 'bg-muted text-muted-foreground' },
    phone: { label: 'Phone', cls: 'bg-muted text-muted-foreground' },
  }
  const m = map[source] ?? map.dashboard
  return <span className={cn('rounded-md px-1.5 py-0.5 text-[10px] font-medium', m.cls)}>{m.label}</span>
}

export function StatTile({
  label,
  value,
  hint,
  icon,
  tone = 'primary',
  children,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon: ReactNode
  tone?: 'primary' | 'sky' | 'emerald' | 'amber' | 'rose'
  children?: ReactNode
}) {
  const tones = {
    primary: 'from-primary/20 text-primary',
    sky: 'from-sky-500/20 text-sky-500',
    emerald: 'from-emerald-500/20 text-emerald-500',
    amber: 'from-amber-500/20 text-amber-500',
    rose: 'from-rose-500/20 text-rose-500',
  }
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-border bg-card p-4 transition-colors hover:border-primary/30">
      <div
        className={cn(
          'pointer-events-none absolute -top-10 -right-10 size-32 rounded-full bg-gradient-to-br to-transparent opacity-60 blur-2xl',
          tones[tone],
        )}
      />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <p className="mt-2 text-3xl leading-none font-semibold tracking-tight text-foreground tabular-nums">{value}</p>
          {hint ? <p className="mt-2 text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        <div
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br to-transparent ring-1 ring-border',
            tones[tone],
          )}
        >
          {icon}
        </div>
      </div>
      {children ? <div className="relative mt-3">{children}</div> : null}
    </div>
  )
}

export function Panel({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section className={cn('flex flex-col rounded-2xl border border-border bg-card', className)}>
      {title || action ? (
        <header className="flex items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
          <div className="min-w-0">
            {title ? <h2 className="text-sm font-semibold text-foreground">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
          </div>
          {action}
        </header>
      ) : null}
      <div className={cn('flex-1 p-5', bodyClassName)}>{children}</div>
    </section>
  )
}

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <span className="text-xs font-medium text-foreground">{label}</span>
      {children}
      {hint ? <span className="text-[11px] text-muted-foreground">{hint}</span> : null}
    </label>
  )
}

export const inputClass =
  'h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-3 text-sm text-foreground shadow-xs outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-50 dark:bg-input/30'

export function NativeSelect({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <select className={cn(inputClass, 'appearance-none bg-[length:16px] pr-8', selectChevron, className)} {...props}>
      {children}
    </select>
  )
}

const selectChevron =
  "bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")] bg-[position:right_0.6rem_center] bg-no-repeat"

export function Initials({ name, color, size = 'md' }: { name: string; color?: string; size?: 'sm' | 'md' | 'lg' }) {
  const letters = name
    .replace(/^(dr\.?|mr\.?|mrs\.?|ms\.?)\s+/i, '')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')
  const sizes = { sm: 'size-7 text-[10px]', md: 'size-9 text-xs', lg: 'size-12 text-sm' }
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white', sizes[size])}
      style={{ background: color ? `linear-gradient(135deg, ${color}, ${color}aa)` : undefined }}
    >
      {letters || '?'}
    </span>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">{icon}</div>
      <div>
        <p className="text-sm font-medium text-foreground">{title}</p>
        {description ? <p className="mt-1 max-w-sm text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {action}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-lg bg-muted', className)} />
}
