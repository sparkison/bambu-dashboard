import { CircleDollarSign, Clock, History, Weight } from "lucide-react"
import { useMemo, useState } from "react"

import { FilamentSwatch } from "@/components/filament-swatch"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useCloud, useCosts, usePrinters, useTasks } from "@/hooks/use-live"
import type { Task } from "@/lib/api"
import { formatDate, formatDuration, formatGrams, formatMoney } from "@/lib/format"

const PAGE = 50

function statusBadge(t: Task) {
  if (t.cost.running) return <Badge className="bg-blue-500/15 text-blue-700 dark:text-blue-300">Printing</Badge>
  if (t.status === 2) return <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">Finished</Badge>
  if (t.status === 3) return <Badge className="bg-red-500/15 text-red-700 dark:text-red-300">Failed</Badge>
  return <Badge variant="secondary">Unknown</Badge>
}

function monthKey(epoch: number) {
  const d = new Date(epoch * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
}

export function PrintsView() {
  const { data: tasks, isLoading } = useTasks()
  const { data: costs } = useCosts()
  const { data: cloud } = useCloud()
  const { data: printers } = usePrinters()
  const currency = costs?.settings.currency ?? "$"
  const [period, setPeriod] = useState("month")
  const [shown, setShown] = useState(PAGE)
  const [now] = useState(() => Date.now() / 1000)

  const printerNames = new Map((printers ?? []).map((p) => [p.serial, p.name]))

  const filtered = useMemo(() => {
    const list = tasks ?? []
    if (period === "all") return list
    const key = period === "month" ? monthKey(now) : null
    const cutoff = period === "30d" ? now - 30 * 86400 : 0
    return list.filter((t) => t.start_time && (key ? monthKey(t.start_time) === key : t.start_time >= cutoff))
  }, [tasks, period, now])

  const totals = filtered.reduce(
    (acc, t) => ({
      cost: acc.cost + t.cost.total,
      grams: acc.grams + t.cost.grams,
      hours: acc.hours + t.cost.hours,
      failed: acc.failed + (t.status === 3 ? 1 : 0),
    }),
    { cost: 0, grams: 0, hours: 0, failed: 0 },
  )

  if (isLoading) return <Skeleton className="h-96 rounded-xl" />

  if (!tasks?.length) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-12 text-center">
        <History className="size-10 text-muted-foreground" />
        <div className="text-lg font-medium">No print history</div>
        <p className="max-w-md text-sm text-muted-foreground">
          {cloud?.connected
            ? "Your history will appear after the next sync."
            : "Print history comes from your Bambu account. Connect it in Settings to see costs for every print."}
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">{filtered.length} prints</h2>
        <Select value={period} onValueChange={(v) => { setPeriod(v); setShown(PAGE) }}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="month">This month</SelectItem>
            <SelectItem value="30d">Last 30 days</SelectItem>
            <SelectItem value="all">All time</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat icon={CircleDollarSign} label="Total cost" value={formatMoney(totals.cost, currency)} />
        <Stat icon={Weight} label="Filament used" value={formatGrams(totals.grams)} />
        <Stat icon={Clock} label="Print time" value={formatDuration(totals.hours * 60)} />
        <Stat
          icon={History}
          label="Success rate"
          value={filtered.length ? `${Math.round(((filtered.length - totals.failed) / filtered.length) * 100)}%` : "—"}
        />
      </div>

      {/* Phones: compact list */}
      <Card className="gap-0 py-0 md:hidden">
        {filtered.slice(0, shown).map((t) => (
          <div key={t.id} className="flex items-center gap-3 border-b p-3 last:border-0">
            {t.cover ? (
              <img src={t.cover} alt="" loading="lazy" className="size-12 shrink-0 rounded-md bg-muted object-cover" />
            ) : (
              <div className="size-12 shrink-0 rounded-md bg-muted" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{t.title ?? "Untitled"}</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="flex -space-x-1.5">
                  {t.filaments.map((f, i) => (
                    <FilamentSwatch key={i} colors={[f.color]} name={f.name} className="size-4" hub={false} />
                  ))}
                </span>
                <span className="truncate tabular-nums">
                  {formatDate(t.start_time)} · {formatDuration(t.cost.hours * 60)} · {formatGrams(t.cost.grams)}
                </span>
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className="text-sm font-medium tabular-nums">{formatMoney(t.cost.total, currency)}</span>
              {statusBadge(t)}
            </div>
          </div>
        ))}
      </Card>

      <Card className="hidden py-0 md:flex">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16" />
              <TableHead>Print</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Time</TableHead>
              <TableHead>Filament</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Cost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.slice(0, shown).map((t) => (
              <TableRow key={t.id}>
                <TableCell>
                  {t.cover ? (
                    <img src={t.cover} alt="" loading="lazy" className="size-12 rounded-md bg-muted object-cover" />
                  ) : (
                    <div className="size-12 rounded-md bg-muted" />
                  )}
                </TableCell>
                <TableCell className="max-w-64">
                  <div className="truncate font-medium" title={t.title ?? undefined}>
                    {t.title ?? "Untitled"}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {[t.plate, (printers?.length ?? 0) > 1 ? printerNames.get(t.printer_serial ?? "") : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </TableCell>
                <TableCell className="text-muted-foreground">{formatDate(t.start_time)}</TableCell>
                <TableCell className="tabular-nums">{formatDuration(t.cost.hours * 60)}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <div className="flex -space-x-1.5">
                      {t.filaments.map((f, i) => (
                        <Tooltip key={i}>
                          <TooltipTrigger asChild>
                            <span>
                              <FilamentSwatch colors={[f.color]} name={f.name} className="size-6" hub={false} />
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>
                            {f.name ?? f.type ?? "Filament"} · {formatGrams(f.grams)}
                          </TooltipContent>
                        </Tooltip>
                      ))}
                    </div>
                    <span className="text-muted-foreground tabular-nums">{formatGrams(t.cost.grams)}</span>
                  </div>
                </TableCell>
                <TableCell>{statusBadge(t)}</TableCell>
                <TableCell className="text-right">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="font-medium tabular-nums">{formatMoney(t.cost.total, currency)}</span>
                    </TooltipTrigger>
                    <TooltipContent>
                      Filament {formatMoney(t.cost.filament, currency)} · Machine {formatMoney(t.cost.machine, currency)}
                    </TooltipContent>
                  </Tooltip>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      {filtered.length > shown && (
        <Button variant="outline" className="self-center" onClick={() => setShown((s) => s + PAGE)}>
          Show more
        </Button>
      )}
    </div>
  )
}

function Stat({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: string }) {
  return (
    <Card className="py-4">
      <CardContent className="flex items-center gap-3 px-4">
        <div className="rounded-lg bg-muted p-2">
          <Icon className="size-5" />
        </div>
        <div>
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className="text-xl font-semibold tabular-nums">{value}</div>
        </div>
      </CardContent>
    </Card>
  )
}
