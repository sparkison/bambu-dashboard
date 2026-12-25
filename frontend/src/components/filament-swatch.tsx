import { cn } from "@/lib/utils"
import { cssColor } from "@/lib/format"

/** A spool-like color dot. Multi-color filaments render as a split circle. */
export function FilamentSwatch({
  colors,
  className,
  active,
}: {
  colors: (string | null | undefined)[]
  className?: string
  active?: boolean
}) {
  const list = colors.filter(Boolean).map(cssColor)
  const background =
    list.length === 0
      ? undefined
      : list.length === 1
        ? list[0]
        : `conic-gradient(${list
            .map((c, i) => `${c} ${(i / list.length) * 100}% ${((i + 1) / list.length) * 100}%`)
            .join(", ")})`

  return (
    <span
      className={cn(
        "relative inline-flex size-8 shrink-0 items-center justify-center rounded-full border shadow-inner",
        list.length === 0 && "border-dashed bg-muted",
        active && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        className,
      )}
      style={{ background }}
    >
      {list.length > 0 && <span className="size-[30%] rounded-full border bg-background/90" />}
    </span>
  )
}
