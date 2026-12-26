import type { CSSProperties } from "react"

import { filamentBackground, finishOf, textureOf } from "@/lib/filament"
import { TEXTURES } from "@/lib/filament-textures"
import { cssColor } from "@/lib/format"
import { cn } from "@/lib/utils"

/** A round color swatch. */
export function FilamentSwatch({
  colors,
  name,
  className,
  active,
}: {
  colors: (string | null | undefined)[]
  /** Product name, used to pick the finish (silk shine, translucent checkerboard…). */
  name?: string | null
  className?: string
  active?: boolean
}) {
  const finish = finishOf(name)
  const background = filamentBackground(colors, finish)
  const texture = textureOf(name)
  // the texture is shaped like the vase: zoom in to its middle to fill the circle
  const style: CSSProperties = {
    background: background && texture ? `url("${TEXTURES[texture]}") center / 200%, ${background}` : background,
  }
  if (finish === "glow" && background) style.boxShadow = `0 0 10px 1px ${cssColor(colors.find(Boolean))}`

  return (
    <span
      className={cn(
        "relative inline-flex size-8 shrink-0 items-center justify-center rounded-full",
        "shadow-[inset_0_-2px_4px_rgb(0_0_0/0.25)] ring-1 ring-black/10 dark:ring-white/20",
        !background && "border border-dashed bg-muted shadow-none ring-0",
        active && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        className,
      )}
      style={style}
    />
  )
}

/** A wide color band, for card headers. */
export function FilamentBand({
  colors,
  name,
  className,
}: {
  colors: (string | null | undefined)[]
  name?: string | null
  className?: string
}) {
  return (
    <div
      className={cn("h-full w-full", className)}
      style={{ background: filamentBackground(colors, finishOf(name) === "translucent" ? "translucent" : "matte") ?? "var(--muted)" }}
    />
  )
}
