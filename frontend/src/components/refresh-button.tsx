import { useMutation, useQueryClient } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useCloud } from "@/hooks/use-live"
import { api } from "@/lib/api"
import { formatRelative } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Fetches fresh data from the printers and the Bambu account. The server limits how often. */
export function RefreshButton() {
  const qc = useQueryClient()
  const { data: cloud } = useCloud()
  const refresh = useMutation({
    mutationFn: api.refresh,
    onSuccess: (r) => {
      qc.invalidateQueries()
      if (r.error) toast.error(r.error)
      else if (r.refreshed) toast.success("Up to date")
      else toast.info(`Just refreshed. Try again in ${r.retry_in} s.`)
    },
    onError: (e) => toast.error(e.message),
  })
  const busy = refresh.isPending || !!cloud?.syncing

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Refresh" disabled={busy} onClick={() => refresh.mutate()}>
          <RefreshCw className={cn(busy && "animate-spin")} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        Refresh now{cloud?.connected && ` · last Bambu sync ${formatRelative(cloud.last_sync)}`}
      </TooltipContent>
    </Tooltip>
  )
}
