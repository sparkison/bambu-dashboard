import { expect, it } from "vitest"

import type { Spool, Task } from "@/lib/api"
import { printsUsing } from "@/lib/filament-use"

const task = (id: string, used: number, filaments: [string | null, string, string, number][]) =>
  ({
    id,
    cost: { grams: used },
    filaments: filaments.map(([filament_id, type, color, grams]) => ({ filament_id, type, color, grams })),
  }) as unknown as Task
const spool = (name: string, filament_id: string, color: string) =>
  ({ name, filament_id, type: "PLA", color, colors: [color] }) as unknown as Spool

const orange = spool("PLA Basic", "GFA00", "#FF9016FF")
const tasks = [
  task("both", 100, [["GFA00", "PLA", "#ff9016FF", 60], ["GFA00", "PLA", "#000000FF", 40]]),
  task("failed halfway", 25, [["GFA00", "PLA", "#FF9016FF", 50]]),
  task("other product", 30, [["GFA01", "PLA", "#FF9016FF", 30]]),
  task("no product", 10, [[null, "PLA", "#FF9016FF", 10]]),
  task("other material", 10, [[null, "PETG", "#FF9016FF", 10]]),
]
const found = (inventory: Spool[]) => printsUsing(orange, tasks, inventory).map((p) => [p.task.id, p.grams])

it("finds the prints that used a filament", () => {
  expect(found([orange])).toEqual([["both", 60], ["failed halfway", 25], ["no product", 10]])
})

it("skips prints without a product when two products share the color", () => {
  expect(found([orange, spool("PLA Matte", "GFA01", "#FF9016FF")])).toEqual([["both", 60], ["failed halfway", 25]])
})
