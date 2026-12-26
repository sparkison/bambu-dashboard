import {
  AlertTriangle,
  CalendarClock,
  CircleDollarSign,
  Clock,
  Droplets,
  Flame,
  Gauge,
  Layers,
  Printer as PrinterIcon,
  Thermometer,
  Box,
  WifiOff,
  Wind,
} from "lucide-react"

import { CameraDialog } from "@/components/camera-dialog"
import { FilamentVase } from "@/components/filament-vase"
import { PrintThumbnail } from "@/components/print-thumbnail"
import { PrintTitle } from "@/components/print-title"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardAction } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { AmsUnit, Printer, Task, Tray } from "@/lib/api"
import { formatClock, formatDuration, formatGrams, formatMoney, formatTemp, slotLabel } from "@/lib/format"
import { cn } from "@/lib/utils"

const STATUS: Record<string, { label: string; className: string }> = {
  RUNNING: { label: "Printing", className: "bg-blue-500/15 text-blue-700 dark:text-blue-300" },
  PREPARE: { label: "Preparing", className: "bg-blue-500/15 text-blue-700 dark:text-blue-300" },
  SLICING: { label: "Slicing", className: "bg-blue-500/15 text-blue-700 dark:text-blue-300" },
  PAUSE: { label: "Paused", className: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  FINISH: { label: "Free", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  IDLE: { label: "Free", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  FAILED: { label: "Free · last print failed", className: "bg-red-500/15 text-red-700 dark:text-red-300" },
}

function statusOf(p: Printer) {
  if (!p.connected) return { label: "Offline", className: "bg-muted text-muted-foreground" }
  return STATUS[p.state] ?? { label: "Unknown", className: "bg-muted text-muted-foreground" }
}

export function PrinterCard({
  printer: p,
  task,
  currency,
  wide = false,
}: {
  printer: Printer
  task?: Task
  currency: string
  /** Side-by-side layout (job left, AMS right) for when a printer has the full width. */
  wide?: boolean
}) {
  const status = statusOf(p)
  const hasSpools = p.ams.length > 0 || p.external.length > 0

  // Wide: the external spool sits beside the AMS slots (one row) instead of on a row of its own.
  const sideBySide = wide && p.ams.length > 0 && p.external.length > 0
  const spools = (
    <div className={cn("flex flex-col gap-4", sideBySide && "lg:grid lg:grid-cols-[minmax(0,4fr)_minmax(0,1fr)] lg:content-start lg:gap-2")}>
      {p.ams.length > 0 && (
        <div className="flex flex-col gap-4">
          {p.ams.map((unit) => (
            <AmsSection key={unit.id} unit={unit} count={p.ams.length} />
          ))}
        </div>
      )}
      {p.external.length > 0 && (
        <div className="flex flex-col gap-2">
          <div
            className={cn("text-xs font-medium tracking-wide text-muted-foreground uppercase", sideBySide && "lg:text-right")}
          >
            {sideBySide ? "External" : "External spool"}
          </div>
          <div className={cn("grid grid-cols-2 gap-2 sm:grid-cols-4", sideBySide && "lg:grid-cols-1", sideBySide && p.ams.length === 1 && "lg:flex-1")}>
            {p.external.map((t, i) => (
              <SlotTile key={i} tray={t} label="Ext" />
            ))}
          </div>
        </div>
      )}
    </div>
  )

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <PrinterIcon className="size-5 text-muted-foreground" />
          {p.name}
        </CardTitle>
        <CardDescription>{[p.model, p.host].filter(Boolean).join(" · ") || p.serial}</CardDescription>
        <CardAction className="flex items-center gap-2">
          {p.connected && p.camera && <CameraDialog printer={p} />}
          <Badge className={cn("h-6 px-2.5 text-xs", status.className)}>{status.label}</Badge>
        </CardAction>
      </CardHeader>

      <CardContent>
        {!p.connected ? (
          <div className="flex items-start gap-3 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            <WifiOff className="mt-0.5 size-4 shrink-0" />
            <span>{p.error_message ?? "Connecting to printer…"}</span>
          </div>
        ) : (
          <div className={cn("grid grid-cols-1 gap-4", wide && hasSpools && "lg:grid-cols-[minmax(17rem,1fr)_minmax(0,2.6fr)] lg:gap-8")}>
            <div className="flex flex-col gap-4">
              <JobSection printer={p} task={task} currency={currency} active={p.busy} />
              {p.error ? (
                <div className="flex items-center gap-2 rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
                  <AlertTriangle className="size-4" /> Printer reported error code {p.error}
                </div>
              ) : null}
              <Temps printer={p} />
            </div>
            {hasSpools && (
              <>
                <Separator className={cn(wide && "lg:hidden")} />
                {spools}
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function JobSection({
  printer: p,
  task,
  currency,
  active,
}: {
  printer: Printer
  task?: Task
  currency: string
  active: boolean
}) {
  const percent = p.job.percent ?? 0
  // Prints of a ready-made profile are named after its settings ("0.16mm layer, 2 walls"); show the model's name
  const modelTitle = task?.model_title
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        {task?.cover && <PrintThumbnail src={task.cover} className="size-16 rounded-lg" />}
        <div className="min-w-0 flex-1">
          <div className="text-xs text-muted-foreground">{active ? "Now printing" : "Last job"}</div>
          <PrintTitle title={modelTitle ?? p.job.name ?? "No recent job"} url={p.job.model_url} />
          {modelTitle && p.job.name && modelTitle !== p.job.name && (
            <div className="truncate text-xs text-muted-foreground" title={p.job.name}>
              {p.job.name}
            </div>
          )}
        </div>
        {active && <div className="text-3xl font-semibold tabular-nums">{percent}%</div>}
      </div>

      {active && (
        <>
          <Progress
            value={percent}
            className="h-2"
            indicatorClassName={p.state === "PAUSE" ? "bg-amber-500" : "bg-blue-500"}
          />
          {p.stage && <div className="text-sm text-muted-foreground">{p.stage}</div>}
          <div className="grid grid-cols-3 gap-2 text-sm">
            <Stat icon={Clock} label="Time left" value={formatDuration(p.job.remaining_min)} />
            <Stat icon={CalendarClock} label="Done at" value={formatClock(p.job.eta)} />
            <Stat
              icon={Layers}
              label="Layer"
              value={p.job.total_layers ? `${p.job.layer ?? 0} / ${p.job.total_layers}` : "—"}
            />
          </div>
        </>
      )}

      {task && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <CircleDollarSign className="size-4" />
          <span>
            {active ? "Estimated cost" : "Cost"}{" "}
            <span className="font-medium text-foreground">{formatMoney(task.cost.total, currency)}</span>
            {" · "}
            {formatGrams(task.cost.grams)}
          </span>
        </div>
      )}
    </div>
  )
}

function Stat({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-md bg-muted/50 px-2.5 py-2">
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <Icon className="size-3.5" /> {label}
      </span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  )
}

function Temps({ printer: p }: { printer: Printer }) {
  const items = [
    { icon: Flame, label: "Nozzle", value: formatTemp(p.temps.nozzle, p.temps.nozzle_target) },
    { icon: Box, label: "Bed", value: formatTemp(p.temps.bed, p.temps.bed_target) },
    { icon: Thermometer, label: "Chamber", value: formatTemp(p.temps.chamber) },
  ]
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
      {items.map(({ icon: Icon, label, value }) => (
        <Tooltip key={label}>
          <TooltipTrigger asChild>
            <span className="flex items-center gap-1 tabular-nums">
              <Icon className="size-4" /> {value}
            </span>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}
      {p.speed && (
        <span className="flex items-center gap-1">
          <Gauge className="size-4" /> {p.speed}
        </span>
      )}
    </div>
  )
}

function AmsSection({ unit, count }: { unit: AmsUnit; count: number }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="font-medium tracking-wide uppercase">
          {count > 1 ? `AMS ${slotLabel(unit.id, 0).replace(/\d+$/, "")}` : "AMS"}
        </span>
        <span className="flex items-center gap-3">
          {unit.drying && (
            <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
              <Wind className="size-3.5" /> Drying · {formatDuration(unit.dry_minutes_left)}
            </span>
          )}
          {unit.humidity != null && (
            <span className="flex items-center gap-1">
              <Droplets className="size-3.5" /> {unit.humidity}%
            </span>
          )}
          {unit.temp != null && (
            <span className="flex items-center gap-1">
              <Thermometer className="size-3.5" /> {unit.temp.toFixed(1)}°
            </span>
          )}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {unit.trays.map((t) => (
          <SlotTile key={t.slot} tray={t} label={slotLabel(unit.id, t.slot)} />
        ))}
      </div>
    </div>
  )
}

function SlotTile({ tray: t, label }: { tray: Tray; label: string }) {
  if (t.empty) {
    return (
      <div className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-2 text-xs text-muted-foreground">
        <span className="font-medium">{label}</span>
        <span>Empty</span>
      </div>
    )
  }
  const remain = t.remain
  const low = remain != null && remain <= 15
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className={cn(
            "flex min-h-24 flex-col gap-2.5 rounded-lg border p-2.5 text-xs transition-colors",
            t.active && "border-primary bg-primary/5",
          )}
        >
          <div className="flex items-center gap-2.5">
            <FilamentVase colors={t.colors ?? [t.color]} name={t.name} className="size-12" active={t.active} />
            <div className="min-w-0">
              <div className="font-medium text-muted-foreground">{label}</div>
              <div className="truncate text-sm leading-tight font-medium" title={t.color_name ?? t.name}>
                {t.color_name ?? t.name}
              </div>
              {t.color_name && <div className="truncate text-muted-foreground">{t.name}</div>}
            </div>
          </div>
          <div className="mt-auto flex flex-col gap-1">
            {remain != null ? (
              <>
                <Progress value={remain} className="h-1.5" indicatorClassName="bg-muted-foreground/50" />
                <span className={cn("tabular-nums text-muted-foreground", low && "text-amber-700 dark:text-amber-400")}>
                  {t.grams_left != null ? formatGrams(t.grams_left) : `${remain}%`}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">{t.bambu ? "Reading…" : "Unknown amount"}</span>
            )}
          </div>
        </div>
      </TooltipTrigger>
      <TooltipContent>
        <div className="flex flex-col gap-0.5">
          <span className="font-medium">
            {[t.name, t.color_name].filter(Boolean).join(" · ")} {t.code ? `(${t.code})` : ""}
          </span>
          {remain != null && <span>{remain}% remaining</span>}
          {t.nozzle_temp?.[0] != null && (
            <span>
              Nozzle {t.nozzle_temp[0]}–{t.nozzle_temp[1]}°C
            </span>
          )}
          {t.active && <span>Currently feeding</span>}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}
