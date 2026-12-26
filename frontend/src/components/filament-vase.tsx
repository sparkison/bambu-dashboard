import type { CSSProperties } from "react"

import basic from "@/assets/vase/basic.png"
import mask from "@/assets/vase/mask.png"
import matte from "@/assets/vase/matte.png"
import silk from "@/assets/vase/silk.png"
import { filamentColor, finishOf, textureOf, type Finish } from "@/lib/filament"
import { TEXTURES } from "@/lib/filament-textures"
import { cssColor } from "@/lib/format"
import { cn } from "@/lib/utils"

const SHADING: Record<Finish, string> = { basic, matte, silk, translucent: silk, glow: basic }

/**
 * A twisted vase "printed" in the filament, showing how light falls on it at different angles.
 * The shape is pre-rendered by scripts/render-vase.mjs and tinted here. Best at 44px and up; use
 * FilamentSwatch for anything smaller.
 */
export function FilamentVase({
  colors,
  name,
  className,
  active,
}: {
  colors: (string | null | undefined)[]
  /** Product name, used to pick the finish (silk shine, matte…) and texture (carbon fiber, marble…). */
  name?: string | null
  className?: string
  active?: boolean
}) {
  const finish = finishOf(name)
  const texture = textureOf(name)
  const color = filamentColor(colors)
  const layers = [texture && color && TEXTURES[texture], SHADING[finish]].filter(Boolean)
  const vase: CSSProperties = {
    background: `${layers.map((src) => `url("${src}") center / 100% 100%`).join(", ")}, ${color ?? "linear-gradient(var(--muted), var(--muted))"}`,
    maskImage: `url("${mask}")`,
    maskSize: "100% 100%",
    opacity: finish === "translucent" ? 0.75 : undefined,
  }

  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-16 shrink-0 items-center justify-center rounded-lg",
        "bg-linear-to-b from-neutral-100 to-neutral-200 ring-1 ring-black/5 dark:from-neutral-600 dark:to-neutral-700 dark:ring-white/10",
        !color && "border border-dashed bg-none ring-0",
        active && "ring-2 ring-primary ring-offset-2 ring-offset-background dark:ring-primary",
        className,
      )}
    >
      {/* contact shadow on the "table" */}
      <span className="absolute bottom-[6%] h-[10%] w-[62%] rounded-full bg-black/35 blur-[2px]" />
      <span
        className="relative size-[82%]"
        style={finish === "glow" && color ? { filter: `drop-shadow(0 0 5px ${cssColor(colors.find(Boolean))})` } : undefined}
      >
        <span className="block size-full" style={vase} />
      </span>
    </span>
  )
}
