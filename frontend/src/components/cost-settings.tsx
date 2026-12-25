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
import { formatMoney } from "@/lib/format"

function hourly(c: CostSettings) {
  const watts = c.printer_watts + (c.drying_while_printing ? c.drying_watts : 0)
  const electricity = (watts / 1000) * c.electricity_rate
  const depreciation = c.printer_life_hours ? c.printer_price / c.printer_life_hours : 0
  const maintenance = c.maintenance.reduce((s, m) => s + (m.hours ? m.cost / m.hours : 0), 0)
  return { electricity, depreciation, maintenance, total: electricity + depreciation + maintenance }
}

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
  const rate = hourly(c)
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
          <div className="flex items-end gap-2 pb-2">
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
              <span className="flex-1 text-sm">{name}</span>
              <Input
                type="number"
                step={0.01}
                className="w-28"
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
          <div className="grid grid-cols-[1fr_6rem_7rem_5rem_2.25rem] items-center gap-2 text-xs text-muted-foreground">
            <span>Item</span>
            <span>Cost ({cur})</span>
            <span>Replace every (h)</span>
            <span className="text-right">Per hour</span>
            <span />
          </div>
          {c.maintenance.map((m, i) => (
            <div key={i} className="grid grid-cols-[1fr_6rem_7rem_5rem_2.25rem] items-center gap-2">
              <Input
                value={m.name}
                onChange={(e) => set("maintenance", c.maintenance.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
              />
              <Input
                type="number"
                step={0.01}
                value={m.cost}
                onChange={(e) => set("maintenance", c.maintenance.map((x, j) => (j === i ? { ...x, cost: Number(e.target.value) } : x)))}
              />
              <Input
                type="number"
                value={m.hours}
                onChange={(e) => set("maintenance", c.maintenance.map((x, j) => (j === i ? { ...x, hours: Number(e.target.value) } : x)))}
              />
              <span className="text-right text-sm tabular-nums">{m.hours ? formatMoney(m.cost / m.hours, cur) : "—"}</span>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove item"
                onClick={() => set("maintenance", c.maintenance.filter((_, j) => j !== i))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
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
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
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
        placeholder="Filament name or material"
        className="flex-1"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <datalist id="filament-names">
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <Input type="number" step={0.01} className="w-28" value={price} onChange={(e) => setPrice(Number(e.target.value))} />
      <Button
        variant="outline"
        size="icon"
        aria-label="Add price"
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
