import { Calculator, ChevronLeft, ChevronRight, CircleDollarSign, Clock, History, Weight, X } from "lucide-react"
import { useMemo, useState } from "react"

import { FilamentSwatch } from "@/components/filament-swatch"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useCloud, useCosts, usePrinters, useTasks } from "@/hooks/use-live"
import type { Task } from "@/lib/api"
import { formatDate, formatDuration, formatGrams, formatMoney } from "@/lib/format"

const PAGE_SIZE = 25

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

function summarize(list: Task[]) {
  return list.reduce(
    (acc, t) => ({
      cost: acc.cost + t.cost.total,
      filament: acc.filament + t.cost.filament,
      machine: acc.machine + t.cost.machine,
      grams: acc.grams + t.cost.grams,
      hours: acc.hours + t.cost.hours,
      failed: acc.failed + (t.status === 3 ? 1 : 0),
    }),
    { cost: 0, filament: 0, machine: 0, grams: 0, hours: 0, failed: 0 },
  )
}

type CheckState = boolean | "indeterminate"

function checkState(selectedCount: number, total: number): CheckState {
  if (!total || !selectedCount) return false
  return selectedCount === total ? true : "indeterminate"
}

export function PrintsView() {
  const { data: tasks, isLoading } = useTasks()
  const { data: costs } = useCosts()
  const { data: cloud } = useCloud()
  const { data: printers } = usePrinters()
  const currency = costs?.settings.currency ?? "$"
  const [period, setPeriod] = useState("month")
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [calcOpen, setCalcOpen] = useState(false)
  const [now] = useState(() => Date.now() / 1000)

  const printerNames = new Map((printers ?? []).map((p) => [p.serial, p.name]))

  const filtered = useMemo(() => {
    const list = tasks ?? []
    if (period === "all") return list
    const key = period === "month" ? monthKey(now) : null
    const cutoff = period === "30d" ? now - 30 * 86400 : 0
    return list.filter((t) => t.start_time && (key ? monthKey(t.start_time) === key : t.start_time >= cutoff))
  }, [tasks, period, now])

  const totals = summarize(filtered)
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const current = Math.min(page, pageCount - 1)
  const rows = filtered.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)

  // Only count selections that are still in the filtered list (tasks can disappear after a sync).
  const selectedTasks = filtered.filter((t) => selected.has(t.id))
  const pageSelected = rows.filter((t) => selected.has(t.id)).length
  const pageState = checkState(pageSelected, rows.length)
  const allSelected = filtered.length > 0 && selectedTasks.length === filtered.length

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const togglePage = (on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev)
      for (const t of rows) {
        if (on) next.add(t.id)
        else next.delete(t.id)
      }
      return next
    })

  const selectAll = () => setSelected(new Set(filtered.map((t) => t.id)))
  const clearSelection = () => setSelected(new Set())

  const changePeriod = (v: string) => {
    setPeriod(v)
    setPage(0)
    clearSelection()
  }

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

  const subtitle = (t: Task) =>
    [t.plate, (printers?.length ?? 0) > 1 ? printerNames.get(t.printer_serial ?? "") : null].filter(Boolean).join(" · ")

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">{filtered.length} prints</h2>
        <Select value={period} onValueChange={changePeriod}>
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

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          No prints in this period.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {selectedTasks.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-sm">
              <span className="font-medium tabular-nums">{selectedTasks.length} selected</span>
              {pageState === true && !allSelected && (
                <>
                  <span className="hidden text-muted-foreground sm:inline">· All {rows.length} on this page.</span>
                  <Button variant="link" size="sm" className="h-auto px-1" onClick={selectAll}>
                    Select all {filtered.length} prints
                  </Button>
                </>
              )}
              {allSelected && filtered.length > rows.length && (
                <Button variant="link" size="sm" className="h-auto px-1" onClick={clearSelection}>
                  Deselect all prints
                </Button>
              )}
              <div className="ml-auto flex items-center gap-1">
                <Button size="sm" onClick={() => setCalcOpen(true)}>
                  <Calculator /> Calculate
                </Button>
                <Button size="sm" variant="ghost" onClick={clearSelection} aria-label="Clear selection">
                  <X />
                </Button>
              </div>
            </div>
          )}

          {/* Phones: compact list */}
          <Card className="gap-0 py-0 md:hidden">
            <label className="flex items-center gap-3 border-b px-3 py-2 text-sm text-muted-foreground">
              <Checkbox checked={pageState} onCheckedChange={(v) => togglePage(v === true)} />
              Select page
            </label>
            {rows.map((t) => (
              <label
                key={t.id}
                data-state={selected.has(t.id) ? "selected" : undefined}
                className="flex items-center gap-3 border-b p-3 last:border-0 data-[state=selected]:bg-muted/50"
              >
                <Checkbox checked={selected.has(t.id)} onCheckedChange={(v) => toggle(t.id, v === true)} />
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
              </label>
            ))}
          </Card>

          <Card className="hidden py-0 md:flex">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10 pl-4">
                    <Checkbox
                      checked={pageState}
                      onCheckedChange={(v) => togglePage(v === true)}
                      aria-label="Select all prints on this page"
                    />
                  </TableHead>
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
                {rows.map((t) => (
                  <TableRow key={t.id} data-state={selected.has(t.id) ? "selected" : undefined}>
                    <TableCell className="pl-4">
                      <Checkbox
                        checked={selected.has(t.id)}
                        onCheckedChange={(v) => toggle(t.id, v === true)}
                        aria-label={`Select ${t.title ?? "print"}`}
                      />
                    </TableCell>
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
                      <div className="truncate text-xs text-muted-foreground">{subtitle(t)}</div>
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
                                {[f.name ?? f.type ?? "Filament", f.color_name].filter(Boolean).join(" · ")} · {formatGrams(f.grams)}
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
                          Filament {formatMoney(t.cost.filament, currency)} · Machine{" "}
                          {formatMoney(t.cost.machine, currency)}
                        </TooltipContent>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
            <span className="tabular-nums">
              {current * PAGE_SIZE + 1}–{current * PAGE_SIZE + rows.length} of {filtered.length}
            </span>
            {pageCount > 1 && (
              <div className="flex items-center gap-2">
                <span className="tabular-nums">
                  Page {current + 1} of {pageCount}
                </span>
                <Button
                  variant="outline"
                  size="icon-sm"
                  disabled={current === 0}
                  onClick={() => setPage(current - 1)}
                  aria-label="Previous page"
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  disabled={current >= pageCount - 1}
                  onClick={() => setPage(current + 1)}
                  aria-label="Next page"
                >
                  <ChevronRight />
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <SelectionDialog open={calcOpen} onOpenChange={setCalcOpen} tasks={selectedTasks} currency={currency} />
    </div>
  )
}

type FilamentTotal = { key: string; name: string; color: string | null; grams: number }

function SelectionDialog({
  open,
  onOpenChange,
  tasks,
  currency,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tasks: Task[]
  currency: string
}) {
  const sum = summarize(tasks)

  // Per-filament grams, scaled the same way the cost is (failed prints only count what they used).
  const byFilament = new Map<string, FilamentTotal>()
  for (const t of tasks) {
    const raw = t.filaments.reduce((a, f) => a + f.grams, 0)
    const scale = raw > 0 ? t.cost.grams / raw : 0
    for (const f of t.filaments) {
      const name = [f.name ?? f.type ?? "Unknown filament", f.color_name].filter(Boolean).join(" · ")
      const key = `${name}|${(f.color ?? "").toLowerCase()}`
      const entry = byFilament.get(key) ?? { key, name, color: f.color, grams: 0 }
      entry.grams += f.grams * scale
      byFilament.set(key, entry)
    }
  }
  const filaments = [...byFilament.values()].filter((f) => f.grams > 0).sort((a, b) => b.grams - a.grams)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {tasks.length} {tasks.length === 1 ? "print" : "prints"} selected
          </DialogTitle>
          <DialogDescription>
            {sum.failed > 0
              ? `Includes ${sum.failed} failed ${sum.failed === 1 ? "print" : "prints"}, counted for the time they ran.`
              : "Totals for the selected prints."}
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg bg-muted/50 p-4">
          <div className="text-xs text-muted-foreground">Total cost</div>
          <div className="text-3xl font-semibold tabular-nums">{formatMoney(sum.cost, currency)}</div>
          <div className="mt-1 text-sm text-muted-foreground tabular-nums">
            Filament {formatMoney(sum.filament, currency)} · Machine {formatMoney(sum.machine, currency)}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <MiniStat icon={Clock} label="Print time" value={formatDuration(sum.hours * 60)} />
          <MiniStat icon={Weight} label="Filament used" value={formatGrams(sum.grams)} />
        </div>

        {filaments.length > 0 && (
          <>
            <Separator />
            <div className="flex max-h-56 flex-col gap-2 overflow-y-auto">
              {filaments.map((f) => (
                <div key={f.key} className="flex items-center gap-3 text-sm">
                  <FilamentSwatch colors={[f.color]} name={f.name} className="size-5" hub={false} />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="text-muted-foreground tabular-nums">{formatGrams(f.grams)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function MiniStat({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border p-3">
      <Icon className="size-4 text-muted-foreground" />
      <div>
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="font-semibold tabular-nums">{value}</div>
      </div>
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
