import { expect, it } from "vitest"

import type { Spool } from "@/lib/api"
import { lowSpools } from "@/lib/low-stock"

const spool = (key: string, color_name: string, net_weight: number, more: Partial<Spool> = {}) =>
  ({ key, name: "PLA Basic", color_name, colors: [], net_weight, total_weight: 1000, sealed: false, depleted: false, ...more }) as Spool
const low = (...spools: Spool[]) => lowSpools(spools).map((s) => s.key)

it("lists low spools, emptiest first", () => {
  expect(low(spool("a", "Black", 200), spool("b", "Red", 90), spool("c", "Blue", 210))).toEqual(["b", "a"])
  expect(low(spool("a", "Black", 200), spool("b", "Black", 130))).toEqual(["b", "a"])
})

it("leaves out filaments with a sealed or fuller spool in stock", () => {
  expect(low(spool("a", "Black", 130), spool("b", "Black", 1000, { sealed: true }))).toEqual([])
  expect(low(spool("a", "Black", 130), spool("b", "Black", 600))).toEqual([])
})

it("doesn't count other colors, products or used-up spools as stock", () => {
  expect(low(spool("a", "Black", 130), spool("b", "White", 1000))).toEqual(["a"])
  expect(low(spool("a", "Black", 130), spool("b", "Black", 1000, { name: "PLA Matte" }))).toEqual(["a"])
  expect(low(spool("a", "Black", 130), spool("b", "Black", 1000, { depleted: true }))).toEqual(["a"])
})
