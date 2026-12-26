import type { Spool } from "@/lib/api"

/** A spool at or below this share of its full weight is running low. */
export const LOW_PCT = 20

export function spoolPct(s: Spool): number | null {
  return s.total_weight ? Math.round(((s.net_weight ?? 0) / s.total_weight) * 100) : null
}

/** Same for every spool of one product and color. */
export function filamentKey(s: Spool): string {
  return `${s.name}|${s.color_name ?? s.tray_id_name ?? s.colors.join(",")}`
}

/** Spools running low with no fuller or sealed spool of the same filament to take over, emptiest first. */
export function lowSpools(spools: Spool[]): Spool[] {
  const active = spools.filter((s) => !s.depleted)
  const isLow = (s: Spool) => !s.sealed && (spoolPct(s) ?? 100) <= LOW_PCT
  const stocked = new Set(active.filter((s) => s.sealed || (spoolPct(s) ?? 0) > LOW_PCT).map(filamentKey))
  return active
    .filter((s) => isLow(s) && !stocked.has(filamentKey(s)))
    .sort((a, b) => (spoolPct(a) ?? 0) - (spoolPct(b) ?? 0))
}
