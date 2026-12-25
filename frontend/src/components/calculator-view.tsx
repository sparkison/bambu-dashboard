import { useMutation } from "@tanstack/react-query"
import { Calculator, Clock, ExternalLink, Link2, Loader2, Plus, Trash2, Weight } from "lucide-react"
import { useState } from "react"

import { FilamentSwatch } from "@/components/filament-swatch"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { useCosts } from "@/hooks/use-live"
import { api, type CostSettings, type MwModel, type MwProfile } from "@/lib/api"
import { estimateCost } from "@/lib/costs"
import { formatDuration, formatGrams, formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"

const DEFAULT_MATERIAL = "__default__"

type Row = {
  id: string
  name: string
  seconds: number
  quantity: number
  thumbnail?: string | null
  /** Imported rows carry the slicer's per-filament breakdown; manual rows have one editable filament. */
  filaments: { grams: number; type: string | null; color: string | null }[]
  material: string // manual rows: a filament_prices key, or DEFAULT_MATERIAL
  imported: boolean
}

let nextId = 0
const newId = () => `row-${++nextId}`

function manualRow(): Row {
  return {
    id: newId(),
    name: "",
    seconds: 0,
    quantity: 1,
    filaments: [{ grams: 0, type: null, color: null }],
    material: DEFAULT_MATERIAL,
    imported: false,
  }
}

function rowCost(c: CostSettings, r: Row) {
  const filaments = r.imported
    ? r.filaments
    : r.filaments.map((f) => ({ ...f, name: r.material === DEFAULT_MATERIAL ? null : r.material }))
  return estimateCost(c, r.seconds, filaments, r.quantity)
}

export function CalculatorView() {
  const { data: costs, isLoading } = useCosts()
  const [rows, setRows] = useState<Row[]>(() => [manualRow()])

  if (isLoading || !costs) return <Skeleton className="h-96 rounded-xl" />
  const c = costs.settings
  const cur = c.currency

  const update = (id: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const remove = (id: string) => setRows((rs) => rs.filter((r) => r.id !== id))
  const addRows = (added: Row[]) =>
    setRows((rs) => [...rs.filter((r) => r.imported || r.seconds > 0 || r.filaments[0]?.grams > 0 || r.name), ...added])

  const totals = rows.reduce(
    (acc, r) => {
      const e = rowCost(c, r)
      return {
        filament: acc.filament + e.filament,
        machine: acc.machine + e.machine,
        total: acc.total + e.total,
        grams: acc.grams + e.grams,
        hours: acc.hours + e.hours,
      }
    },
    { filament: 0, machine: 0, total: 0, grams: 0, hours: 0 },
  )

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[1fr_22rem]">
      <div className="flex flex-col gap-6">
        <MakerWorldImport onAdd={addRows} />

        <Card>
          <CardHeader>
            <CardTitle>Parts & plates</CardTitle>
            <CardDescription>
              Enter each plate's print time and grams from Bambu Studio (use the total including flushing).
            </CardDescription>
            <CardAction className="flex gap-2">
              {rows.length > 1 && (
                <Button variant="ghost" onClick={() => setRows([manualRow()])}>
                  Clear
                </Button>
              )}
              <Button variant="outline" onClick={() => setRows((rs) => [...rs, manualRow()])}>
                <Plus /> Add row
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="hidden grid-cols-[1fr_9rem_9rem_4.5rem_5.5rem_2.25rem] gap-2 text-xs text-muted-foreground md:grid">
              <span>Part / plate</span>
              <span>Time (h : m)</span>
              <span>Filament</span>
              <span>Qty</span>
              <span className="text-right">Cost</span>
              <span />
            </div>
            {rows.map((r) => (
              <RowEditor
                key={r.id}
                row={r}
                settings={c}
                onChange={(patch) => update(r.id, patch)}
                onRemove={() => remove(r.id)}
              />
            ))}
          </CardContent>
        </Card>
      </div>

      <Card className="xl:sticky xl:top-20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calculator className="size-5" /> Estimate
          </CardTitle>
          <CardDescription>Uses the cost settings from the Settings tab.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="text-4xl font-semibold tabular-nums">{formatMoney(totals.total, cur)}</div>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <Line label="Filament" value={formatMoney(totals.filament, cur)} />
            <Line label="Machine time" value={formatMoney(totals.machine, cur)} />
            <Line label="Filament used" value={formatGrams(totals.grams)} icon={Weight} />
            <Line label="Print time" value={formatDuration(totals.hours * 60)} icon={Clock} />
          </div>
          <Separator />
          <p className="text-xs text-muted-foreground">
            Filament includes your {c.waste_pct}% waste allowance. Machine time is {formatMoney(estimateCost(c, 3600, []).machine, cur)}
            /h (electricity, depreciation, wear parts).
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

function Line({ label, value, icon: Icon }: { label: string; value: string; icon?: typeof Clock }) {
  return (
    <div className="rounded-md bg-muted/50 px-3 py-2">
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        {Icon && <Icon className="size-3.5" />} {label}
      </div>
      <div className="font-medium tabular-nums">{value}</div>
    </div>
  )
}

function RowEditor({
  row: r,
  settings: c,
  onChange,
  onRemove,
}: {
  row: Row
  settings: CostSettings
  onChange: (patch: Partial<Row>) => void
  onRemove: () => void
}) {
  const hours = Math.floor(r.seconds / 3600)
  const minutes = Math.round((r.seconds % 3600) / 60)
  const setTime = (h: number, m: number) => onChange({ seconds: Math.max(0, h) * 3600 + Math.max(0, m) * 60 })
  const cost = rowCost(c, r)
  const materials = Object.keys(c.filament_prices)

  return (
    <div className="grid grid-cols-2 items-center gap-2 rounded-lg border p-2 md:grid-cols-[1fr_9rem_9rem_4.5rem_5.5rem_2.25rem] md:border-0 md:p-0">
      <div className="col-span-2 flex items-center gap-2 md:col-span-1">
        {r.thumbnail && <img src={r.thumbnail} alt="" className="size-9 shrink-0 rounded bg-muted object-cover" />}
        <Input placeholder="Part name (optional)" value={r.name} onChange={(e) => onChange({ name: e.target.value })} />
      </div>
      <div className="flex items-center gap-1">
        <Input
          type="number"
          min={0}
          aria-label="Hours"
          value={hours || ""}
          placeholder="0"
          onChange={(e) => setTime(Number(e.target.value), minutes)}
        />
        <span className="text-muted-foreground">:</span>
        <Input
          type="number"
          min={0}
          max={59}
          aria-label="Minutes"
          value={minutes || ""}
          placeholder="0"
          onChange={(e) => setTime(hours, Number(e.target.value))}
        />
      </div>
      {r.imported ? (
        <div className="flex h-9 min-w-0 items-center gap-2 text-sm">
          <div className="flex min-w-0 -space-x-2.5 overflow-hidden">
            {r.filaments.map((f, i) => (
              <FilamentSwatch key={i} colors={[f.color]} className="size-6" hub={false} />
            ))}
          </div>
          <span className="whitespace-nowrap tabular-nums">{formatGrams(r.filaments.reduce((s, f) => s + f.grams, 0))}</span>
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <Input
            type="number"
            min={0}
            aria-label="Grams"
            placeholder="g"
            className="w-16 shrink-0"
            value={r.filaments[0].grams || ""}
            onChange={(e) => onChange({ filaments: [{ ...r.filaments[0], grams: Math.max(0, Number(e.target.value)) }] })}
          />
          {materials.length > 0 ? (
            <Select value={r.material} onValueChange={(material) => onChange({ material })}>
              <SelectTrigger className="w-full min-w-0 px-2" aria-label="Material">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={DEFAULT_MATERIAL}>Default</SelectItem>
                {materials.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="text-xs text-muted-foreground">grams</span>
          )}
        </div>
      )}
      <div className="flex items-center gap-2 md:contents">
        <span className="text-xs text-muted-foreground md:hidden">Qty</span>
        <Input
          type="number"
          min={1}
          aria-label="Quantity"
          value={r.quantity}
          onChange={(e) => onChange({ quantity: Math.max(1, Number(e.target.value) || 1) })}
        />
      </div>
      <div className="flex items-center justify-end gap-1 md:contents">
        <span className="text-right font-medium tabular-nums">{formatMoney(cost.total, c.currency)}</span>
        <Button variant="ghost" size="icon" aria-label="Remove row" onClick={onRemove}>
          <Trash2 />
        </Button>
      </div>
    </div>
  )
}

function MakerWorldImport({ onAdd }: { onAdd: (rows: Row[]) => void }) {
  const [url, setUrl] = useState("")
  const [model, setModel] = useState<MwModel | null>(null)
  const [profileId, setProfileId] = useState<number | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())

  const load = useMutation({
    mutationFn: api.makerworld,
    onSuccess: (m) => {
      setModel(m)
      setProfileId(m.selected_profile_id)
      const p = m.profiles.find((x) => x.id === m.selected_profile_id)
      setSelected(new Set(p?.plates.map((pl) => pl.index)))
    },
  })

  const profile = model?.profiles.find((p) => p.id === profileId)

  const add = (p: MwProfile) => {
    const rows: Row[] = p.plates.length
      ? p.plates
          .filter((pl) => selected.has(pl.index))
          .map((pl) => ({
            id: newId(),
            name: p.plates.length > 1 ? `${model!.title} · ${pl.name}` : model!.title,
            seconds: pl.seconds,
            quantity: 1,
            thumbnail: pl.thumbnail,
            filaments: pl.filaments,
            material: DEFAULT_MATERIAL,
            imported: true,
          }))
      : [
          {
            id: newId(),
            name: model!.title,
            seconds: p.seconds,
            quantity: 1,
            thumbnail: p.cover,
            filaments: p.filaments,
            material: DEFAULT_MATERIAL,
            imported: true,
          },
        ]
    onAdd(rows)
    setModel(null)
    setUrl("")
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Import from MakerWorld</CardTitle>
        <CardDescription>Paste a model link to pull in each plate's print time and filament use.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (url.trim()) load.mutate(url.trim())
          }}
        >
          <div className="relative flex-1">
            <Link2 className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-8"
              placeholder="https://makerworld.com/en/models/…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={!url.trim() || load.isPending}>
            {load.isPending && <Loader2 className="animate-spin" />} Import
          </Button>
        </form>

        {load.isError && (
          <Alert variant="destructive">
            <AlertDescription>{load.error.message}</AlertDescription>
          </Alert>
        )}

        {model && profile && (
          <div className="flex flex-col gap-4 rounded-lg border p-3">
            <div className="flex items-start gap-3">
              {model.cover && <img src={model.cover} alt="" className="size-16 rounded-md bg-muted object-cover" />}
              <div className="min-w-0 flex-1">
                <a
                  href={model.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 font-medium hover:underline"
                >
                  <span className="truncate">{model.title}</span> <ExternalLink className="size-3.5 shrink-0" />
                </a>
                {model.creator && <div className="text-xs text-muted-foreground">by {model.creator}</div>}
              </div>
            </div>

            <Select
              value={String(profile.id)}
              onValueChange={(v) => {
                const p = model.profiles.find((x) => String(x.id) === v)!
                setProfileId(p.id)
                setSelected(new Set(p.plates.map((pl) => pl.index)))
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {model.profiles.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {p.title} · {formatDuration(p.seconds / 60)} · {formatGrams(p.grams)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {profile.plates.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {profile.plates.map((pl) => {
                  const on = selected.has(pl.index)
                  return (
                    <button
                      key={pl.index}
                      type="button"
                      onClick={() => {
                        const next = new Set(selected)
                        if (on) next.delete(pl.index)
                        else next.add(pl.index)
                        setSelected(next)
                      }}
                      className={cn(
                        "flex items-center gap-3 rounded-lg border p-2 text-left text-sm transition-colors",
                        on ? "border-primary bg-primary/5" : "opacity-60 hover:opacity-100",
                      )}
                      aria-pressed={on}
                    >
                      {pl.thumbnail ? (
                        <img src={pl.thumbnail} alt="" className="size-12 rounded bg-muted object-cover" />
                      ) : (
                        <div className="size-12 rounded bg-muted" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{pl.name}</div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                          {formatDuration(pl.seconds / 60)} · {formatGrams(pl.grams)}
                        </div>
                        <div className="mt-1 flex -space-x-1">
                          {pl.filaments.map((f, i) => (
                            <FilamentSwatch key={i} colors={[f.color]} className="size-5" hub={false} />
                          ))}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setModel(null)}>
                Cancel
              </Button>
              <Button onClick={() => add(profile)} disabled={profile.plates.length > 0 && selected.size === 0}>
                <Plus /> Add {profile.plates.length > 0 ? `${selected.size} plate${selected.size === 1 ? "" : "s"}` : "print"}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
