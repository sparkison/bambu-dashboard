import { cssColor } from "@/lib/format"

export type Finish = "basic" | "silk" | "matte" | "translucent" | "glow"

export type Texture = "fiber" | "marble" | "sparkle" | "wood"

/** What's mixed into the plastic, from a product name like "PETG-CF" or "PLA Marble". */
export function textureOf(name: string | null | undefined): Texture | null {
  const n = (name ?? "").toLowerCase()
  if (/-[cg]f\b|(carbon|glass) fib/.test(n)) return "fiber"
  if (/marble|granite/.test(n)) return "marble"
  if (/sparkle|galaxy|glitter/.test(n)) return "sparkle"
  if (n.includes("wood")) return "wood"
  return null
}

/** Guess the surface finish from a product name like "PLA Silk+" or "PETG Translucent". */
export function finishOf(name: string | null | undefined): Finish {
  const n = (name ?? "").toLowerCase()
  if (n.includes("silk") || n.includes("metal")) return "silk"
  if (n.includes("matte")) return "matte"
  if (n.includes("translucent") || n.includes("transparent") || n.includes("clear")) return "translucent"
  if (n.includes("glow")) return "glow"
  const texture = textureOf(name)
  if (texture && texture !== "sparkle") return "matte"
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

/** The plain filament color, or a smooth gradient for multi-color filaments. */
export function filamentColor(colors: (string | null | undefined)[]): string | undefined {
  const list = colors.filter(Boolean).map(cssColor)
  if (list.length === 0) return undefined
  return list.length === 1 ? `linear-gradient(${list[0]}, ${list[0]})` : `linear-gradient(135deg, ${list.join(", ")})`
}

/** CSS background for a filament: smooth gradient for multi-color, plus a finish-specific sheen. */
export function filamentBackground(colors: (string | null | undefined)[], finish: Finish = "basic"): string | undefined {
  const base = filamentColor(colors)
  if (!base) return undefined
  const list = colors.filter(Boolean).map(cssColor)
  const layers = [SHEEN[finish], base]
  const translucent = finish === "translucent" || list.some((c) => c.startsWith("rgba"))
  if (translucent) layers.push(CHECKER)
  return layers.filter(Boolean).join(", ")
}

/**
 * Sort key that orders colors like a rainbow: reds, oranges, yellows, greens, blues, violets, then pinks.
 * Browns and beiges follow as their own group, then neutrals (white → gray → black). Compare keys element
 * by element.
 */
export function rainbowKey(hex: string | null | undefined): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex ?? "")
  if (!m) return [3, 0, 0] // unknown color: last
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  if (s < 0.15 || l < 0.08 || l > 0.95) return [2, -l, 0] // neutral: lightest first
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h = (h * 60 + 360) % 360
  // earthy oranges (muted or dark) read as brown/beige rather than orange
  if (h >= 15 && h <= 50 && (s < 0.5 || l < 0.35)) return [1, -l, h]
  // start the wheel at 350° so deep reds lead and pinks (330–350°) come after violet
  return [0, (h + 10) % 360, -l]
}

export function compareRainbow(a: string | null | undefined, b: string | null | undefined): number {
  const ka = rainbowKey(a)
  const kb = rainbowKey(b)
  return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2]
}
