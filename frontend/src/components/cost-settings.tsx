import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Plus, RotateCcw, Trash2 } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { useCosts, useSpools } from "@/hooks/use-live"
import { api, type CostSettings } from "@/lib/api"
import { hourlyRate } from "@/lib/costs"
import { formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"

const PART_COLS = "sm:grid-cols-[minmax(0,1fr)_6rem_7rem_5rem_2.25rem]"

export function CostSettingsCard() {
  const qc = useQueryClient()
  const { data } = useCosts()
  const { data: spools } = useSpools()
  const [edited, setC] = useState<CostSettings | null>(null)
  const c = edited ?? data?.settings ?? null

  const save = useMutation({
    mutationFn: (s: CostSettings) => api.saveCosts(s),
    onSuccess: (res) => {
      qc.setQueryData(["costs"], res)
      setC(null)
      qc.invalidateQueries({ queryKey: ["tasks"] })
      toast.success("Cost settings saved")
    },
    onError: (e) => toast.error(e.message),
  })

  const productNames = useMemo(
    () => [...new Set((spools ?? []).map((s) => s.name).filter(Boolean) as string[])].sort(),
    [spools],
  )

  if (!c || !data) return null
  const rate = hourlyRate(c)
  const set = <K extends keyof CostSettings>(k: K, v: CostSettings[K]) => setC({ ...c, [k]: v })
  const cur = c.currency
  const unpriced = productNames.filter((n) => !(n in c.filament_prices))

  return (
    <Card>
      <CardHeader>
        <CardTitle>Print costs</CardTitle>
        <CardDescription>
          Each print costs grams × price per gram × (1 + waste), plus print hours × the hourly rate below.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <Section title="Electricity">
          <NumberField label={`Rate (${cur}/kWh)`} value={c.electricity_rate} step={0.0001} onChange={(v) => set("electricity_rate", v)} />
          <NumberField label="Printer draw (W)" value={c.printer_watts} onChange={(v) => set("printer_watts", v)} />
          <NumberField label="AMS drying draw (W)" value={c.drying_watts} onChange={(v) => set("drying_watts", v)} />
          <div className="col-span-2 flex items-center gap-2 lg:col-span-1 lg:pb-2">
            <Switch
              id="drying-while"
              checked={c.drying_while_printing}
              onCheckedChange={(v) => set("drying_while_printing", v)}
            />
            <Label htmlFor="drying-while">Dries while printing</Label>
          </div>
        </Section>

        <Section title="Machine">
          <NumberField label={`Purchase price (${cur})`} value={c.printer_price} onChange={(v) => set("printer_price", v)} />
          <NumberField label="Expected life (print hours)" value={c.printer_life_hours} onChange={(v) => set("printer_life_hours", v)} />
          <div className="flex flex-col gap-2">
            <Label>Currency symbol</Label>
            <Input value={c.currency} maxLength={4} onChange={(e) => set("currency", e.target.value)} />
          </div>
        </Section>

        <Section title="Filament">
          <NumberField label={`Default spool price (${cur})`} value={c.spool_price} step={0.01} onChange={(v) => set("spool_price", v)} />
          <NumberField label="Spool weight (g)" value={c.spool_weight} onChange={(v) => set("spool_weight", v)} />
          <NumberField label="Waste / failure allowance (%)" value={c.waste_pct} step={0.5} onChange={(v) => set("waste_pct", v)} />
        </Section>

        <div className="flex flex-col gap-3">
          <div>
            <h3 className="text-sm font-medium">Spool prices by filament</h3>
            <p className="text-xs text-muted-foreground">
              Override the default for specific products (e.g. PLA Silk+) or whole materials (e.g. PETG).
            </p>
          </div>
          {Object.entries(c.filament_prices).map(([name, price]) => (
            <div key={name} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
              <Input
                type="number"
                step={0.01}
                className="w-24 shrink-0"
                value={price}
                onChange={(e) => set("filament_prices", { ...c.filament_prices, [name]: Number(e.target.value) })}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${name}`}
                onClick={() => {
                  const next = { ...c.filament_prices }
                  delete next[name]
                  set("filament_prices", next)
                }}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <AddPriceRow
            suggestions={unpriced}
            onAdd={(name, price) => set("filament_prices", { ...c.filament_prices, [name]: price })}
            defaultPrice={c.spool_price}
          />
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">Wear parts & maintenance</h3>
          <div className={cn(PART_COLS, "hidden items-center gap-2 text-xs text-muted-foreground sm:grid")}>
            <span>Item</span>
            <span>Cost ({cur})</span>
            <span>Replace every (h)</span>
            <span className="text-right">Per hour</span>
            <span />
          </div>
          {c.maintenance.map((m, i) => {
            const update = (patch: Partial<typeof m>) =>
              set("maintenance", c.maintenance.map((x, j) => (j === i ? { ...x, ...patch } : x)))
            return (
              <div
                key={i}
                className={cn(PART_COLS, "grid grid-cols-2 gap-2 rounded-lg border p-3 sm:items-center sm:border-0 sm:p-0")}
              >
                <div className="col-span-2 flex gap-2 sm:contents">
                  <Input
                    aria-label="Item"
                    placeholder="Item"
                    className="min-w-0 flex-1"
                    value={m.name}
                    onChange={(e) => update({ name: e.target.value })}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Remove item"
                    className="shrink-0 sm:order-last"
                    onClick={() => set("maintenance", c.maintenance.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </Button>
                </div>
                <label className="flex flex-col gap-1 sm:contents">
                  <span className="text-xs text-muted-foreground sm:hidden">Cost ({cur})</span>
                  <Input type="number" step={0.01} value={m.cost} onChange={(e) => update({ cost: Number(e.target.value) })} />
                </label>
                <label className="flex flex-col gap-1 sm:contents">
                  <span className="text-xs text-muted-foreground sm:hidden">Replace every (h)</span>
                  <Input type="number" value={m.hours} onChange={(e) => update({ hours: Number(e.target.value) })} />
                </label>
                <span className="col-span-2 text-xs text-muted-foreground tabular-nums sm:col-span-1 sm:text-right sm:text-sm sm:text-foreground">
                  {m.hours ? formatMoney(m.cost / m.hours, cur) : "—"}
                  <span className="sm:hidden"> per print hour</span>
                </span>
              </div>
            )
          })}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => set("maintenance", [...c.maintenance, { name: "", cost: 0, hours: 1000 }])}
          >
            <Plus /> Add item
          </Button>
        </div>

        <Separator />
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Rate label="Electricity" value={rate.electricity} cur={cur} />
          <Rate label="Depreciation" value={rate.depreciation} cur={cur} />
          <Rate label="Maintenance" value={rate.maintenance} cur={cur} />
          <Rate label="Total per print hour" value={rate.total} cur={cur} strong />
        </div>
      </CardContent>
      <CardFooter className="justify-end gap-2">
        <Button variant="ghost" onClick={() => setC(data.defaults)}>
          <RotateCcw /> Reset to defaults
        </Button>
        <Button onClick={() => save.mutate(c)} disabled={save.isPending}>
          Save
        </Button>
      </CardFooter>
    </Card>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">{title}</h3>
      <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-4">{children}</div>
    </div>
  )
}

function NumberField({
  label,
  value,
  onChange,
  step = 1,
}: {
  label: string
  value: number
  onChange: (v: number) => void
  step?: number
}) {
  const id = label.replace(/\W+/g, "-").toLowerCase()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  )
}

function Rate({ label, value, cur, strong }: { label: string; value: number; cur: string; strong?: boolean }) {
  return (
    <div className="rounded-md bg-muted/50 px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={strong ? "text-lg font-semibold tabular-nums" : "font-medium tabular-nums"}>
        {cur}
        {value.toFixed(3)}
        <span className="text-xs font-normal text-muted-foreground"> /h</span>
      </div>
    </div>
  )
}

function AddPriceRow({
  suggestions,
  onAdd,
  defaultPrice,
}: {
  suggestions: string[]
  onAdd: (name: string, price: number) => void
  defaultPrice: number
}) {
  const [name, setName] = useState("")
  const [price, setPrice] = useState(defaultPrice)
  return (
    <div className="flex items-center gap-2">
      <Input
        list="filament-names"
        placeholder="e.g. PLA Silk+ or PETG"
        className="min-w-0 flex-1"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <datalist id="filament-names">
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <Input type="number" step={0.01} className="w-24 shrink-0" value={price} onChange={(e) => setPrice(Number(e.target.value))} />
      <Button
        variant="outline"
        size="icon"
        aria-label="Add price"
        className="shrink-0"
        disabled={!name.trim()}
        onClick={() => {
          onAdd(name.trim(), price)
          setName("")
        }}
      >
        <Plus />
      </Button>
    </div>
  )
}
