import { ExternalLink } from "lucide-react"

import { cn } from "@/lib/utils"

/** A print's name, linked to its MakerWorld page when it came from there. */
export function PrintTitle({ title, url, className }: { title: string; url?: string | null; className?: string }) {
  if (!url) {
    return (
      <div className={cn("truncate font-medium", className)} title={title}>
        {title}
      </div>
    )
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      title={`${title} · open on MakerWorld`}
      className={cn("flex w-fit max-w-full items-center gap-1.5 font-medium underline-offset-4 hover:underline", className)}
    >
      <span className="truncate">{title}</span>
      <ExternalLink aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    </a>
  )
}
