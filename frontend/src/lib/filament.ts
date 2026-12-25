import { cssColor } from "@/lib/format"

export type Finish = "basic" | "silk" | "matte" | "translucent" | "glow"

/** Guess the surface finish from a product name like "PLA Silk+" or "PETG Translucent". */
export function finishOf(name: string | null | undefined): Finish {
  const n = (name ?? "").toLowerCase()
  if (n.includes("silk") || n.includes("metal")) return "silk"
  if (n.includes("matte")) return "matte"
  if (n.includes("translucent") || n.includes("transparent") || n.includes("clear")) return "translucent"
  if (n.includes("glow")) return "glow"
  return "basic"
}

const CHECKER =
  "repeating-conic-gradient(rgb(0 0 0 / 0.12) 0% 25%, rgb(255 255 255 / 0.12) 0% 50%) 50% / 8px 8px"

const SHEEN: Record<Finish, string | null> = {
  silk: "radial-gradient(circle at 30% 25%, rgb(255 255 255 / 0.7), rgb(255 255 255 / 0.15) 30%, transparent 55%), linear-gradient(135deg, transparent 55%, rgb(255 255 255 / 0.25) 70%, transparent 80%)",
  basic: "radial-gradient(circle at 30% 25%, rgb(255 255 255 / 0.35), transparent 50%)",
  glow: "radial-gradient(circle at 50% 50%, rgb(255 255 255 / 0.35), transparent 65%)",
  translucent: "radial-gradient(circle at 30% 25%, rgb(255 255 255 / 0.4), transparent 50%)",
  matte: null,
}

/** CSS background for a filament: smooth gradient for multi-color, plus a finish-specific sheen. */
export function filamentBackground(colors: (string | null | undefined)[], finish: Finish = "basic"): string | undefined {
  const list = colors.filter(Boolean).map(cssColor)
  if (list.length === 0) return undefined
  const base = list.length === 1 ? `linear-gradient(${list[0]}, ${list[0]})` : `linear-gradient(135deg, ${list.join(", ")})`
  const layers = [SHEEN[finish], base]
  const translucent = finish === "translucent" || list.some((c) => c.startsWith("rgba"))
  if (translucent) layers.push(CHECKER)
  return layers.filter(Boolean).join(", ")
}
