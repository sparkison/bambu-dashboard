import { Box } from "lucide-react"
import { useState } from "react"

import { cn } from "@/lib/utils"

/** A print's cover image, or a plain placeholder when there isn't one or it no longer loads. */
export function PrintThumbnail({ src, className }: { src?: string | null; className?: string }) {
  // Remember which URL failed, so a refreshed one is tried again
  const [failed, setFailed] = useState<string | null>(null)

  if (!src || src === failed) {
    return (
      <div
        aria-hidden
        className={cn("flex size-12 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground/50", className)}
      >
        <Box className="size-2/5" />
      </div>
    )
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(src)}
      className={cn("size-12 shrink-0 rounded-md bg-muted object-cover", className)}
    />
  )
}
