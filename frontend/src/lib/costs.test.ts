import { expect, it } from "vitest"

import type { CostSettings } from "@/lib/api"
import { estimateCost, hourlyRate, pricePerGram } from "@/lib/costs"

const settings = {
  currency: "$",
  electricity_rate: 0.2,
  printer_watts: 100,
  drying_watts: 50,
  drying_while_printing: false,
  printer_price: 1000,
  printer_life_hours: 5000,
  spool_price: 20,
  spool_weight: 1000,
  waste_pct: 10,
  filament_prices: { "PLA Silk+": 30, PETG: 25 },
  maintenance: [{ name: "Nozzle", cost: 30, hours: 1500 }],
} as unknown as CostSettings

it("adds up the hourly rate", () => {
  expect(hourlyRate(settings).total).toBeCloseTo(0.02 + 0.2 + 0.02)
  expect(hourlyRate({ ...settings, drying_while_printing: true }).electricity).toBeCloseTo(0.03)
})

it("prefers a price for the product over one for the material", () => {
  expect(pricePerGram(settings, "PLA Silk+", "PLA")).toBeCloseTo(0.03)
  expect(pricePerGram(settings, "PETG Basic", "PETG")).toBeCloseTo(0.025)
  expect(pricePerGram(settings, "PLA Basic", "PLA")).toBeCloseTo(0.02)
})

it("estimates a print, with waste and quantity", () => {
  const e = estimateCost(settings, 7200, [{ grams: 100, type: "PLA" }], 2)
  expect(e).toMatchObject({ grams: 200, hours: 4 })
  expect(e.filament).toBeCloseTo(4.4)
  expect(e.machine).toBeCloseTo(0.96)
})
