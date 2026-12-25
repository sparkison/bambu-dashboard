import type { CostSettings } from "@/lib/api"

/** Machine cost per print hour (mirrors backend/app/costs.py). */
export function hourlyRate(c: CostSettings) {
  const watts = c.printer_watts + (c.drying_while_printing ? c.drying_watts : 0)
  const electricity = (watts / 1000) * c.electricity_rate
  const depreciation = c.printer_life_hours ? c.printer_price / c.printer_life_hours : 0
  const maintenance = c.maintenance.reduce((s, m) => s + (m.hours ? m.cost / m.hours : 0), 0)
  return { electricity, depreciation, maintenance, total: electricity + depreciation + maintenance }
}

/** Price per gram, using an override for the filament name or material if one is set. */
export function pricePerGram(c: CostSettings, ...keys: (string | null | undefined)[]) {
  const override = keys.map((k) => (k ? c.filament_prices[k] : undefined)).find((p) => p != null && p > 0)
  const spoolPrice = override ?? c.spool_price
  return c.spool_weight ? spoolPrice / c.spool_weight : 0
}

export type EstimateFilament = { grams: number; type?: string | null; name?: string | null }

export function estimateCost(c: CostSettings, seconds: number, filaments: EstimateFilament[], quantity = 1) {
  const waste = 1 + c.waste_pct / 100
  const filament = filaments.reduce((s, f) => s + f.grams * pricePerGram(c, f.name, f.type) * waste, 0) * quantity
  const machine = (seconds / 3600) * hourlyRate(c).total * quantity
  const grams = filaments.reduce((s, f) => s + f.grams, 0) * quantity
  return { filament, machine, total: filament + machine, grams, hours: (seconds / 3600) * quantity }
}
