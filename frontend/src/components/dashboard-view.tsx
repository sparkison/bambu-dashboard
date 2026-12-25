import {
  AlertTriangle,
  ArrowUpRight,
  Calculator,
  CircleDollarSign,
  Clock,
  Package,
  Printer as PrinterIcon,
  Settings,
} from "lucide-react"
import { memo, useMemo, useState } from "react"
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts"

import { FilamentSwatch } from "@/components/filament-swatch"
import { PrinterCard } from "@/components/printer-card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart"
import { Skeleton } from "@/components/ui/skeleton"
import { useCosts, usePrinters, useSpools, useTasks } from "@/hooks/use-live"
import type { Spool, Task } from "@/lib/api"
import { formatDate, formatDuration, formatGrams, formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"

export type NavTarget = "inventory" | "prints" | "calculator" | "settings"

const DAYS = 30
const LOW_PCT = 20
const DAY = 86400

function dayKey(epoch: number) {
  const d = new Date(epoch * 1000)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function spoolPct(s: Spool) {
  return s.total_weight ? ((s.net_weight ?? 0) / s.total_weight) * 100 : null
}

export function DashboardView({ onNavigate }: { onNavigate: (t: NavTarget) => void }) {
  const { data: printers, isLoading } = usePrinters()
  const { data: tasks = [] } = useTasks()
  const { data: spools = [] } = useSpools()
  const { data: costs } = useCosts()
  const cur = costs?.settings.currency ?? "$"
  const [now] = useState(() => Date.now() / 1000)

  const stats = useMemo(() => {
    const start = new Date(now * 1000)
    start.setDate(1)
    start.setHours(0, 0, 0, 0)
    const month = tasks.filter((t) => (t.start_time ?? 0) >= start.getTime() / 1000)
    const active = spools.filter((s) => !s.depleted)
    return {
      monthCost: month.reduce((s, t) => s + t.cost.total, 0),
      monthPrints: month.length,
      monthHours: month.reduce((s, t) => s + t.cost.hours, 0),
      success: month.length ? (month.filter((t) => t.status !== 3).length / month.length) * 100 : null,
      grams: active.reduce((s, x) => s + (x.net_weight ?? 0), 0),
      spoolCount: active.length,
      low: active
        .filter((s) => (spoolPct(s) ?? 100) <= LOW_PCT)
        .sort((a, b) => (spoolPct(a) ?? 0) - (spoolPct(b) ?? 0)),
    }
  }, [tasks, spools, now])

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-80 rounded-xl" />
      </div>
    )
  }

  const visible = (printers ?? []).filter((p) => p.connected || p.error_message !== "Disabled")
  const taskById = new Map(tasks.map((t) => [t.id, t]))
  const single = visible.length === 1

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatLink
          icon={CircleDollarSign}
          label="Spent this month"
          value={formatMoney(stats.monthCost, cur)}
          detail={`${stats.monthPrints} print${stats.monthPrints === 1 ? "" : "s"}`}
          onClick={() => onNavigate("prints")}
        />
        <StatLink
          icon={Clock}
          label="Print time this month"
          value={formatDuration(stats.monthHours * 60)}
          detail={stats.success != null ? `${Math.round(stats.success)}% successful` : "No prints yet"}
          onClick={() => onNavigate("prints")}
        />
        <StatLink
          icon={Package}
          label="Filament on hand"
          value={formatGrams(stats.grams)}
          detail={
            stats.low.length ? (
              <span className="flex items-center gap-1 text-red-600 dark:text-red-400">
                <AlertTriangle className="size-3.5" /> {stats.low.length} running low
              </span>
            ) : (
              `${stats.spoolCount} spools`
            )
          }
          onClick={() => onNavigate("inventory")}
        />
        <StatLink
          icon={Calculator}
          label="Cost calculator"
          value="Estimate"
          detail="Paste a MakerWorld link"
          onClick={() => onNavigate("calculator")}
        />
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed p-12 text-center">
          <PrinterIcon className="size-10 text-muted-foreground" />
          <div>
            <div className="text-lg font-medium">No printers yet</div>
            <p className="text-sm text-muted-foreground">
              Connect your Bambu account or add a printer by its LAN access code.
            </p>
          </div>
          <Button onClick={() => onNavigate("settings")}>
            <Settings /> Set up printers
          </Button>
        </div>
      ) : (
        <div className={cn("grid items-start gap-4", !single && "xl:grid-cols-2")}>
          {visible.map((p) => (
            <PrinterCard
              key={p.serial}
              printer={p}
              task={p.job.task_id ? taskById.get(p.job.task_id) : undefined}
              currency={cur}
              wide={single}
            />
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <DailyCostChart tasks={tasks} now={now} currency={cur} className="lg:col-span-2" />
        <MaterialChart tasks={tasks} now={now} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <RecentPrints tasks={tasks} currency={cur} onMore={() => onNavigate("prints")} />
        <RunningLow spools={stats.low} onMore={() => onNavigate("inventory")} />
      </div>
    </div>
  )
}

function StatLink({
  icon: Icon,
  label,
  value,
  detail,
  onClick,
}: {
  icon: typeof Clock
  label: string
  value: string
  detail: React.ReactNode
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-col gap-3 rounded-xl border bg-card p-4 text-left shadow-xs transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <div className="flex items-center justify-between text-muted-foreground">
        <span className="flex items-center gap-2 text-xs font-medium sm:text-sm">
          <Icon className="size-4" /> {label}
        </span>
        <ArrowUpRight className="size-4 opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{detail}</div>
    </button>
  )
}

const costConfig = { cost: { label: "Cost", color: "var(--chart-1)" } } satisfies ChartConfig

const DailyCostChart = memo(function DailyCostChart({
  tasks,
  now,
  currency,
  className,
}: {
  tasks: Task[]
  now: number
  currency: string
  className?: string
}) {
  const data = useMemo(() => {
    const days = Array.from({ length: DAYS }, (_, i) => {
      const t = now - (DAYS - 1 - i) * DAY
      return { key: dayKey(t), epoch: t, cost: 0, prints: 0, grams: 0 }
    })
    const byKey = new Map(days.map((d) => [d.key, d]))
    for (const t of tasks) {
      const d = t.start_time ? byKey.get(dayKey(t.start_time)) : undefined
      if (!d) continue
      d.cost += t.cost.total
      d.prints += 1
      d.grams += t.cost.grams
    }
    return days.map((d) => ({ ...d, cost: Math.round(d.cost * 100) / 100 }))
  }, [tasks, now])

  const total = data.reduce((s, d) => s + d.cost, 0)

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>Daily print cost</CardTitle>
        <CardDescription>
          Last {DAYS} days · {formatMoney(total, currency)} total
        </CardDescription>
      </CardHeader>
      <CardContent>
        {tasks.length === 0 ? (
          <EmptyChart />
        ) : (
          <ChartContainer config={costConfig} className="aspect-auto h-56 w-full">
            <BarChart data={data} margin={{ left: 0, right: 0, top: 8 }} barCategoryGap={2}>
              <CartesianGrid vertical={false} strokeOpacity={0.5} />
              <XAxis
                dataKey="epoch"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                minTickGap={24}
                tickFormatter={(v: number) =>
                  new Date(v * 1000).toLocaleDateString([], { month: "short", day: "numeric" })
                }
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={44}
                tickFormatter={(v: number) => `${currency}${v}`}
                allowDecimals={false}
              />
              <ChartTooltip
                cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                content={({ active, payload }) => {
                  const d = active && payload?.[0]?.payload
                  if (!d) return null
                  return (
                    <div className="rounded-lg border bg-background px-3 py-2 text-xs shadow-md">
                      <div className="font-medium">
                        {new Date(d.epoch * 1000).toLocaleDateString([], {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                        })}
                      </div>
                      <div className="mt-1 text-muted-foreground">
                        {d.prints ? (
                          <>
                            <span className="font-medium text-foreground tabular-nums">
                              {formatMoney(d.cost, currency)}
                            </span>{" "}
                            · {d.prints} print{d.prints === 1 ? "" : "s"} · {formatGrams(d.grams)}
                          </>
                        ) : (
                          "No prints"
                        )}
                      </div>
                    </div>
                  )
                }}
              />
              <Bar dataKey="cost" fill="var(--color-cost)" radius={[4, 4, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  )
})

const gramsConfig = { grams: { label: "Filament", color: "var(--chart-1)" } } satisfies ChartConfig

const MaterialChart = memo(function MaterialChart({ tasks, now }: { tasks: Task[]; now: number }) {
  const data = useMemo(() => {
    const totals = new Map<string, number>()
    for (const t of tasks) {
      if (!t.start_time || t.start_time < now - DAYS * DAY) continue
      const lineTotal = t.filaments.reduce((s, f) => s + f.grams, 0)
      // scale per-filament grams to the task's costed grams (failed prints only count what printed)
      const scale = lineTotal ? t.cost.grams / lineTotal : 0
      for (const f of t.filaments) {
        const key = f.type ?? f.name ?? "Other"
        totals.set(key, (totals.get(key) ?? 0) + f.grams * scale)
      }
    }
    const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1])
    const top = sorted.slice(0, 5).map(([material, grams]) => ({ material, grams: Math.round(grams) }))
    const rest = sorted.slice(5).reduce((s, [, g]) => s + g, 0)
    if (rest > 0) top.push({ material: "Other", grams: Math.round(rest) })
    return top
  }, [tasks, now])

  return (
    <Card>
      <CardHeader>
        <CardTitle>Filament by material</CardTitle>
        <CardDescription>Last {DAYS} days</CardDescription>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <EmptyChart />
        ) : (
          <ChartContainer config={gramsConfig} className="aspect-auto w-full" style={{ height: Math.max(120, data.length * 40) }}>
            <BarChart data={data} layout="vertical" margin={{ left: 0, right: 56 }} barCategoryGap={8}>
              <YAxis
                dataKey="material"
                type="category"
                tickLine={false}
                axisLine={false}
                width={72}
                tickMargin={4}
              />
              <XAxis type="number" hide />
              <ChartTooltip
                cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                content={({ active, payload }) => {
                  const d = active && payload?.[0]?.payload
                  if (!d) return null
                  return (
                    <div className="rounded-lg border bg-background px-3 py-2 text-xs shadow-md">
                      <span className="font-medium">{d.material}</span> · {formatGrams(d.grams)}
                    </div>
                  )
                }}
              />
              <Bar dataKey="grams" fill="var(--color-grams)" radius={[0, 4, 4, 0]} maxBarSize={24} isAnimationActive={false}>
                <LabelList
                  dataKey="grams"
                  position="right"
                  offset={8}
                  className="fill-foreground"
                  fontSize={12}
                  formatter={(v) => formatGrams(Number(v))}
                />
              </Bar>
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  )
})

function EmptyChart() {
  return (
    <div className="flex h-40 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
      Print history appears here once your Bambu account is connected.
    </div>
  )
}

function RecentPrints({ tasks, currency, onMore }: { tasks: Task[]; currency: string; onMore: () => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent prints</CardTitle>
        <CardAction>
          <Button variant="ghost" size="sm" onClick={onMore}>
            View all <ArrowUpRight />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col">
        {tasks.length === 0 && <p className="text-sm text-muted-foreground">No prints yet.</p>}
        {tasks.slice(0, 5).map((t) => (
          <div key={t.id} className="flex items-center gap-3 border-b py-2.5 first:pt-0 last:border-0 last:pb-0">
            {t.cover ? (
              <img src={t.cover} alt="" loading="lazy" className="size-10 shrink-0 rounded-md bg-muted object-cover" />
            ) : (
              <div className="size-10 shrink-0 rounded-md bg-muted" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{t.title ?? "Untitled"}</div>
              <div className="text-xs text-muted-foreground tabular-nums">
                {formatDate(t.start_time)} · {formatDuration(t.cost.hours * 60)}
              </div>
            </div>
            {t.cost.running ? (
              <Badge className="bg-blue-500/15 text-blue-700 dark:text-blue-300">Printing</Badge>
            ) : t.status === 3 ? (
              <Badge className="bg-red-500/15 text-red-700 dark:text-red-300">Failed</Badge>
            ) : null}
            <span className="w-14 text-right text-sm font-medium tabular-nums">{formatMoney(t.cost.total, currency)}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

function RunningLow({ spools, onMore }: { spools: Spool[]; onMore: () => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Running low</CardTitle>
        <CardDescription>Spools at {LOW_PCT}% or less</CardDescription>
        <CardAction>
          <Button variant="ghost" size="sm" onClick={onMore}>
            Inventory <ArrowUpRight />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {spools.length === 0 && <p className="text-sm text-muted-foreground">Nothing running low.</p>}
        {spools.slice(0, 5).map((s) => {
          const pct = spoolPct(s) ?? 0
          return (
            <div key={s.key} className="flex items-center gap-3">
              <FilamentSwatch colors={s.colors} name={s.name} className="size-8" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-medium">
                    {s.color_name ?? s.name}
                    {s.color_name && <span className="font-normal text-muted-foreground"> · {s.name}</span>}
                  </span>
                  <span className="text-red-600 tabular-nums dark:text-red-400">{formatGrams(s.net_weight)}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-red-500" style={{ width: `${Math.max(2, pct)}%` }} />
                </div>
              </div>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
