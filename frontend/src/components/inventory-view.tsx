import { useMutation, useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, ArrowUpDown, Lock, Package, PackageOpen, PackagePlus, Plus, Search, Trash2, Weight } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { AddSpoolDialog } from "@/components/add-spool-dialog"
import { FilamentDialog } from "@/components/filament-dialog"
import { FilamentBand, FilamentSwatch } from "@/components/filament-swatch"
import { FilamentVase } from "@/components/filament-vase"
import { HorizontalScroller } from "@/components/horizontal-scroller"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useAuth, usePrinters, useSpools } from "@/hooks/use-live"
import { api, type Spool } from "@/lib/api"
import { compareRainbow } from "@/lib/filament"
import { formatGrams, slotLabel } from "@/lib/format"
import { cn } from "@/lib/utils"

const LOW_PCT = 20

const byMaterial = (a: Group, b: Group) =>
  a.type.localeCompare(b.type) ||
  a.name.localeCompare(b.name) ||
  (a.colorName ?? "").localeCompare(b.colorName ?? "") ||
  b.grams - a.grams

const SORTS = {
  material: { label: "Material", compare: byMaterial },
  color: { label: "Color (rainbow)", compare: (a: Group, b: Group) => compareRainbow(a.colors[0], b.colors[0]) || byMaterial(a, b) },
  most: { label: "Most left", compare: (a: Group, b: Group) => b.grams - a.grams || byMaterial(a, b) },
  least: { label: "Least left", compare: (a: Group, b: Group) => a.grams - b.grams || byMaterial(a, b) },
}
type SortKey = keyof typeof SORTS

type Group = {
  key: string
  name: string
  type: string
  code: string | null
  colorName: string | null
  colors: string[]
  spools: Spool[]
  grams: number
}

function pct(s: Spool) {
  return s.total_weight ? Math.round(((s.net_weight ?? 0) / s.total_weight) * 100) : null
}

function isLow(s: Spool) {
  const p = pct(s)
  return !s.depleted && p != null && p <= LOW_PCT
}

export function InventoryView() {
  const { data: spools, isLoading } = useSpools()
  const { data: printers } = usePrinters()
  const [query, setQuery] = useState("")
  const [material, setMaterial] = useState("all")
  const [loadedOnly, setLoadedOnly] = useState(false)
  const [showEmpty, setShowEmpty] = useState(false)
  const [sort, setSortState] = useState<SortKey>(() => {
    const saved = localStorage.getItem("inventory-sort")
    return saved && saved in SORTS ? (saved as SortKey) : "color"
  })
  const setSort = (v: string) => {
    setSortState(v as SortKey)
    localStorage.setItem("inventory-sort", v)
  }
  const [adding, setAdding] = useState(false)
  const { locked } = useAuth()

  const printerNames = new Map((printers ?? []).map((p) => [p.serial, p.name]))
  const multiplePrinters = (printers?.length ?? 0) > 1

  const materials = useMemo(
    () => [...new Set((spools ?? []).map((s) => s.type).filter(Boolean) as string[])].sort(),
    [spools],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (spools ?? []).filter((s) => {
      if (!showEmpty && s.depleted) return false
      if (loadedOnly && !s.in_printer) return false
      if (material !== "all" && s.type !== material) return false
      if (q && ![s.name, s.type, s.tray_id_name, s.color, s.color_name].some((v) => v?.toLowerCase().includes(q))) return false
      return true
    })
  }, [spools, query, material, loadedOnly, showEmpty])

  const groups = useMemo(() => {
    const map = new Map<string, Group>()
    for (const s of filtered) {
      const key = `${s.name}|${s.color_name ?? s.tray_id_name ?? s.colors.join(",")}`
      const g = map.get(key) ?? {
        key,
        name: s.name ?? s.type ?? "Unknown",
        type: s.type ?? "",
        code: s.tray_id_name,
        colorName: s.color_name,
        colors: s.colors.length ? s.colors : [s.color ?? ""],
        spools: [],
        grams: 0,
      }
      g.spools.push(s)
      g.grams += s.depleted ? 0 : (s.net_weight ?? 0)
      map.set(key, g)
    }
    const list = [...map.values()]
    list.forEach((g) => g.spools.sort((a, b) => Number(b.in_printer) - Number(a.in_printer) || (b.net_weight ?? 0) - (a.net_weight ?? 0)))
    return list.sort(SORTS[sort].compare)
  }, [filtered, sort])

  const active = (spools ?? []).filter((s) => !s.depleted)
  const low = active.filter(isLow).sort((a, b) => (pct(a) ?? 0) - (pct(b) ?? 0))
  const totalGrams = active.reduce((sum, s) => sum + (s.net_weight ?? 0), 0)

  if (isLoading) return <Skeleton className="h-96 rounded-xl" />

  const where = (s: Spool) =>
    s.in_printer
      ? `${multiplePrinters ? `${printerNames.get(s.printer_serial ?? "") ?? "Printer"} ` : ""}${slotLabel(s.ams_id, s.slot_id)}`
      : null

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard icon={Package} label="Spools" value={String(active.length)} />
        <StatCard icon={Weight} label="Filament on hand" value={formatGrams(totalGrams)} />
        <StatCard icon={PackageOpen} label="Loaded" value={String(active.filter((s) => s.in_printer).length)} />
        <StatCard icon={AlertTriangle} label={`Low (≤${LOW_PCT}%)`} value={String(low.length)} warn={low.length > 0} />
      </div>

      {low.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">Running low</h2>
          <HorizontalScroller>
            {low.map((s) => (
              <div
                key={s.key}
                className="flex shrink-0 snap-start items-center gap-2 rounded-full border py-1 pr-3 pl-1 text-sm whitespace-nowrap"
              >
                <FilamentSwatch colors={s.colors} name={s.name} className="size-7" />
                <span className="font-medium">{[s.color_name, s.name].filter(Boolean).join(" · ")}</span>
                <span className="text-amber-700 tabular-nums dark:text-amber-400">{formatGrams(s.net_weight)}</span>
                {where(s) && <Badge variant="outline">{where(s)}</Badge>}
              </div>
            ))}
          </HorizontalScroller>
        </section>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search name, material, color code…"
            className="pl-8"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <Select value={material} onValueChange={setMaterial}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All materials</SelectItem>
            {materials.map((m) => (
              <SelectItem key={m} value={m}>
                {m}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={setSort}>
          <SelectTrigger className="w-44" aria-label="Sort">
            <span className="flex items-center gap-2">
              <ArrowUpDown className="size-4 text-muted-foreground" />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(SORTS) as SortKey[]).map((k) => (
              <SelectItem key={k} value={k}>
                {SORTS[k].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex h-9 items-center gap-2">
          <Switch id="loaded-only" checked={loadedOnly} onCheckedChange={setLoadedOnly} />
          <Label htmlFor="loaded-only">Loaded only</Label>
        </div>
        <div className="flex h-9 items-center gap-2">
          <Switch id="show-empty" checked={showEmpty} onCheckedChange={setShowEmpty} />
          <Label htmlFor="show-empty">Show used up</Label>
        </div>
        {locked ? (
          // Settings are locked (ADMIN_PASSWORD): say so rather than hiding the button
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline" className="ml-auto" onClick={() => (location.hash = "settings")}>
                <Lock /> Add spools
              </Button>
            </TooltipTrigger>
            <TooltipContent>Locked. Unlock in Settings to add or remove spools.</TooltipContent>
          </Tooltip>
        ) : (
          <Button className="ml-auto" onClick={() => setAdding(true)}>
            <Plus /> Add spools
          </Button>
        )}
      </div>

      {groups.length === 0 ? (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          {spools?.length
            ? "No spools match your filters."
            : "No spools yet. Connect your Bambu account in Settings, load a spool into the AMS, or add one by hand."}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {groups.map((g) => (
            <GroupCard key={g.key} group={g} where={where} editable={!locked} />
          ))}
        </div>
      )}

      <AddSpoolDialog open={adding} onOpenChange={setAdding} />
    </div>
  )
}

function StatCard({ icon: Icon, label, value, warn }: { icon: typeof Package; label: string; value: string; warn?: boolean }) {
  return (
    <Card className="py-4">
      <CardContent className="flex items-center gap-3 px-4">
        <div className={cn("rounded-lg bg-muted p-2", warn && "bg-amber-500/10 text-amber-700 dark:text-amber-400")}>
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

function GroupCard({
  group: g,
  where,
  editable,
}: {
  group: Group
  where: (s: Spool) => string | null
  editable: boolean
}) {
  const qc = useQueryClient()
  const remove = useMutation({
    mutationFn: (s: Spool) => api.deleteSpool(s.key),
    onSuccess: (_, s) => {
      qc.invalidateQueries({ queryKey: ["spools"] })
      toast.success("Spool removed", s.source === "manual" ? { action: { label: "Undo", onClick: () => restore.mutate(s) } } : undefined)
    },
    onError: (e) => toast.error(e.message),
  })
  const restore = useMutation({
    mutationFn: (s: Spool) =>
      api.addSpools({
        name: s.name ?? g.name,
        type: s.type ?? g.type,
        color: s.color ?? "#FFFFFFFF",
        colors: s.colors,
        filament_id: s.filament_id,
        tray_id_name: s.tray_id_name,
        total_weight: s.total_weight ?? 1000,
        net_weight: s.net_weight,
        note: s.note,
        sealed: s.sealed,
        quantity: 1,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["spools"] }),
    onError: (e) => toast.error(e.message),
  })
  const addOne = useMutation({
    mutationFn: () => {
      const s = g.spools[0]
      return api.addSpools({
        name: g.name,
        type: g.type,
        color: g.colors[0] || "#FFFFFFFF",
        colors: g.colors.filter(Boolean),
        filament_id: s?.filament_id,
        tray_id_name: g.code,
        total_weight: s?.total_weight ?? 1000,
        sealed: true,
        quantity: 1,
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["spools"] })
      toast.success(`Added a sealed spool of ${[g.colorName, g.name].filter(Boolean).join(" ")}`)
    },
    onError: (e) => toast.error(e.message),
  })
  const count = g.spools.filter((s) => !s.depleted).length

  return (
    <Card className="gap-3 overflow-hidden pt-0 pb-4">
      <FilamentBand colors={g.colors} name={g.name} className="h-2.5" />
      <CardContent className="flex flex-col gap-3 px-4">
        <div className="flex items-center gap-3">
          <FilamentDialog
            name={g.name}
            colorName={g.colorName}
            code={g.code}
            colors={g.colors}
            spools={g.spools}
            where={where}
          >
            <button
              title="Show details"
              className="group flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <FilamentVase colors={g.colors} name={g.name} className="size-16 transition-transform group-hover:scale-105" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium underline-offset-4 group-hover:underline">
                  {g.colorName ?? g.name}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {[g.colorName ? g.name : g.type, g.code].filter(Boolean).join(" · ")}
                </span>
              </span>
            </button>
          </FilamentDialog>
          <div className="text-right">
            <div className="font-semibold tabular-nums">{formatGrams(g.grams)}</div>
            <div className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
              {count} spool{count === 1 ? "" : "s"}
              {editable && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="-mr-1 text-muted-foreground"
                      disabled={addOne.isPending}
                      onClick={() => addOne.mutate()}
                      aria-label="Add a sealed spool of this filament"
                    >
                      <PackagePlus />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Add a sealed spool</TooltipContent>
                </Tooltip>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          {g.spools.map((s) => {
            const p = pct(s)
            const location = where(s)
            return (
              <div key={s.key} className="flex items-center gap-2 text-xs">
                <Progress
                  value={s.depleted ? 0 : (p ?? 0)}
                  className="h-1.5 flex-1"
                  indicatorClassName="bg-muted-foreground/50"
                />
                <span
                  className={cn(
                    "w-14 text-right text-muted-foreground tabular-nums",
                    isLow(s) && "text-amber-700 dark:text-amber-400",
                  )}
                >
                  {s.depleted ? "empty" : formatGrams(s.net_weight)}
                </span>
                <div className="flex w-20 items-center justify-end gap-1.5">
                  {location && <Badge variant="secondary">{location}</Badge>}
                  {s.sealed && <Badge variant="outline">Sealed</Badge>}
                  {editable && s.source !== "cloud" && !location && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          className="-m-1.5 p-1.5 text-muted-foreground transition-colors hover:text-destructive"
                          onClick={() => remove.mutate(s)}
                          aria-label="Remove spool"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>Remove</TooltipContent>
                    </Tooltip>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
