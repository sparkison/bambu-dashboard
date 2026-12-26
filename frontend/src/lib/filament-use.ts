import type { Spool, Task } from "@/lib/api"

const rgb = (c: string | null | undefined) => (c ?? "").slice(0, 7).toUpperCase()

/**
 * Prints that used this spool's filament, newest first, with the grams each one took.
 *
 * Bambu often reports only a material and color ("PLA", black). Those prints count only when no other
 * product in the inventory has the same material and color, so they aren't credited to the wrong one.
 */
export function printsUsing(spool: Spool, tasks: Task[], inventory: Spool[]) {
  const color = rgb(spool.colors[0] ?? spool.color)
  const unique = !inventory.some(
    (s) => s.type === spool.type && s.name !== spool.name && rgb(s.colors[0] ?? s.color) === color,
  )
  return tasks.flatMap((task) => {
    const planned = task.filaments.reduce((sum, f) => sum + f.grams, 0)
    const share = task.filaments
      .filter(
        (f) =>
          rgb(f.color) === color && (f.filament_id ? f.filament_id === spool.filament_id : unique && f.type === spool.type),
      )
      .reduce((sum, f) => sum + f.grams, 0)
    // a failed or running print has only used part of what was planned
    return color && share > 0 ? [{ task, grams: (share / planned) * task.cost.grams }] : []
  })
}
