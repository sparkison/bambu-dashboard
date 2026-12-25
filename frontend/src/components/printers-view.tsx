import { Printer as PrinterIcon, Settings } from "lucide-react"

import { PrinterCard } from "@/components/printer-card"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useCosts, usePrinters, useTasks } from "@/hooks/use-live"

export function PrintersView({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { data: printers, isLoading } = usePrinters()
  const { data: tasks } = useTasks()
  const { data: costs } = useCosts()
  const currency = costs?.settings.currency ?? "$"

  if (isLoading) {
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-96 rounded-xl" />
        <Skeleton className="h-96 rounded-xl" />
      </div>
    )
  }

  const visible = (printers ?? []).filter((p) => p.connected || p.error_message !== "Disabled")
  if (visible.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed p-12 text-center">
        <PrinterIcon className="size-10 text-muted-foreground" />
        <div>
          <div className="text-lg font-medium">No printers yet</div>
          <p className="text-sm text-muted-foreground">
            Connect your Bambu account or add a printer by its LAN access code.
          </p>
        </div>
        <Button onClick={onOpenSettings}>
          <Settings /> Set up printers
        </Button>
      </div>
    )
  }

  const taskById = new Map((tasks ?? []).map((t) => [t.id, t]))
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
      {visible.map((p) => (
        <PrinterCard
          key={p.serial}
          printer={p}
          task={p.job.task_id ? taskById.get(p.job.task_id) : undefined}
          currency={currency}
        />
      ))}
    </div>
  )
}
