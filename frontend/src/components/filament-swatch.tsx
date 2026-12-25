import type { CSSProperties } from "react"

import { filamentBackground, finishOf } from "@/lib/filament"
import { cssColor } from "@/lib/format"
import { cn } from "@/lib/utils"

/** A spool-like color disc. */
export function FilamentSwatch({
  colors,
  name,
  className,
  active,
  hub = true,
}: {
  colors: (string | null | undefined)[]
  /** Product name, used to pick the finish (silk shine, translucent checkerboard…). */
  name?: string | null
  className?: string
  active?: boolean
  hub?: boolean
}) {
  const finish = finishOf(name)
  const background = filamentBackground(colors, finish)
  const style: CSSProperties = { background }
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
    >
      {background && hub && (
        <span className="size-[28%] rounded-full bg-background shadow-[inset_0_1px_2px_rgb(0_0_0/0.35)] ring-1 ring-black/10 dark:ring-white/15" />
      )}
    </span>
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
