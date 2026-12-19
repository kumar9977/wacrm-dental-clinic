'use client'

import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

export interface DayBucket {
  label: string
  whatsapp: number
  desk: number
  isToday?: boolean
  future?: boolean
}

function TooltipCard({
  active,
  payload,
  label,
}: {
  active?: boolean
  payload?: { name: string; value: number; color?: string; payload?: { fill?: string } }[]
  label?: string
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-xl border border-border bg-popover px-3 py-2 text-xs shadow-xl">
      {label ? <p className="mb-1 font-semibold text-foreground">{label}</p> : null}
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 text-muted-foreground">
          <span className="size-2 rounded-full" style={{ background: p.color ?? p.payload?.fill }} />
          <span className="capitalize">{p.name === 'desk' ? 'Front desk' : p.name === 'whatsapp' ? 'WhatsApp' : p.name}</span>
          <span className="ml-auto pl-3 font-semibold text-foreground tabular-nums">{p.value}</span>
        </p>
      ))}
    </div>
  )
}

export function BookingsChart({ data }: { data: DayBucket[] }) {
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, left: -24, bottom: 0 }} barCategoryGap="22%">
          <defs>
            <linearGradient id="wa" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity={1} />
              <stop offset="100%" stopColor="#10b981" stopOpacity={0.55} />
            </linearGradient>
            <linearGradient id="desk" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.95} />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.5} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tick={{ fill: 'var(--muted-foreground)', fontSize: 10 }}
            interval="preserveStartEnd"
            minTickGap={8}
          />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted-foreground)', fontSize: 10 }} />
          <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.5 }} content={<TooltipCard />} />
          <Bar dataKey="whatsapp" stackId="a" fill="url(#wa)" radius={[0, 0, 0, 0]}>
            {data.map((d, i) => (
              <Cell key={i} fillOpacity={d.future ? 0.45 : 1} />
            ))}
          </Bar>
          <Bar dataKey="desk" stackId="a" fill="url(#desk)" radius={[5, 5, 0, 0]}>
            {data.map((d, i) => (
              <Cell key={i} fillOpacity={d.future ? 0.45 : 1} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export function ServiceDonut({ data, total }: { data: { name: string; value: number; color: string }[]; total: number }) {
  return (
    <div className="relative h-44 w-44 shrink-0">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius={52} outerRadius={78} paddingAngle={2} stroke="none" cornerRadius={4}>
            {data.map((d) => (
              <Cell key={d.name} fill={d.color} />
            ))}
          </Pie>
          <Tooltip content={<TooltipCard />} />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-semibold text-foreground tabular-nums">{total}</span>
        <span className="text-[10px] tracking-wide text-muted-foreground uppercase">visits</span>
      </div>
    </div>
  )
}
