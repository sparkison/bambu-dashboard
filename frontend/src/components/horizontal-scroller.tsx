import { ChevronLeft, ChevronRight } from "lucide-react"
import { useEffect, useRef, useState, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * One row that scrolls sideways. Ends fade out only when there's more to see in that direction.
 * On mouse/trackpad devices it also gets arrow buttons and click-and-drag scrolling; touch devices
 * keep their native swipe.
 */
export function HorizontalScroller({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null)
  const [edges, setEdges] = useState({ start: false, end: false })
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () =>
      setEdges({ start: el.scrollLeft > 2, end: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 })
    // fires once on observe, then whenever the row or its contents change size
    const resize = new ResizeObserver(update)
    resize.observe(el)
    if (contentRef.current) resize.observe(contentRef.current)
    el.addEventListener("scroll", update, { passive: true })
    return () => {
      resize.disconnect()
      el.removeEventListener("scroll", update)
    }
  }, [])

  const scrollBy = (dir: 1 | -1) => {
    const el = ref.current
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: "smooth" })
  }

  return (
    <div className={cn("group/scroller relative", className)}>
      <div
        ref={ref}
        className={cn(
          "overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          dragging ? "cursor-grabbing select-none" : "snap-x pointer-fine:cursor-grab",
        )}
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse" || e.button !== 0 || !ref.current) return
          drag.current = { x: e.clientX, left: ref.current.scrollLeft, moved: false }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !ref.current) return
          const dx = e.clientX - d.x
          if (!d.moved && Math.abs(dx) < 4) return // a click, not a drag
          if (!d.moved) {
            d.moved = true
            setDragging(true)
            ref.current.setPointerCapture(e.pointerId)
          }
          ref.current.scrollLeft = d.left - dx
        }}
        onPointerUp={() => {
          drag.current = null
          setDragging(false)
        }}
        onPointerCancel={() => {
          drag.current = null
          setDragging(false)
        }}
      >
        <div ref={contentRef} className="flex w-max gap-2 pb-1">
          {children}
        </div>
      </div>

      <Fade side="start" visible={edges.start} />
      <Fade side="end" visible={edges.end} />
      <Arrow side="start" visible={edges.start} onClick={() => scrollBy(-1)} />
      <Arrow side="end" visible={edges.end} onClick={() => scrollBy(1)} />
    </div>
  )
}

function Fade({ side, visible }: { side: "start" | "end"; visible: boolean }) {
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-y-0 w-12 from-background to-transparent transition-opacity",
        side === "start" ? "left-0 bg-linear-to-r" : "right-0 bg-linear-to-l",
        visible ? "opacity-100" : "opacity-0",
      )}
    />
  )
}

function Arrow({ side, visible, onClick }: { side: "start" | "end"; visible: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon-sm"
      tabIndex={-1} // keyboard users can scroll the row itself
      aria-label={side === "start" ? "Scroll left" : "Scroll right"}
      onClick={onClick}
      className={cn(
        "absolute inset-y-0 my-auto hidden rounded-full bg-background shadow-sm transition-opacity pointer-fine:flex",
        side === "start" ? "left-0" : "right-0",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      {side === "start" ? <ChevronLeft /> : <ChevronRight />}
    </Button>
  )
}
