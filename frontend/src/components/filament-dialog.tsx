import { ShoppingCart } from "lucide-react"
import type { ReactNode } from "react"

import { FilamentVase } from "@/components/filament-vase"
import { PrintThumbnail } from "@/components/print-thumbnail"
import { PrintTitle } from "@/components/print-title"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Progress } from "@/components/ui/progress"
import { useSpools, useTasks } from "@/hooks/use-live"
import type { Spool } from "@/lib/api"
import { printsUsing } from "@/lib/filament-use"
import { cssColor, formatDate, formatGrams } from "@/lib/format"

const RECENT = 3

/** One filament color in detail: its spools, prints that used it, and where to buy more. */
export function FilamentDialog({
  name,
  colorName,
  code,
  colors,
  spools,
  where,
  children,
}: {
  name: string
  colorName: string | null
  code: string | null
  colors: string[]
  spools: Spool[]
  where: (s: Spool) => string | null
  /** The button that opens it */
  children: ReactNode
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogBody className="-mt-4 pt-4">
          <FilamentVase colors={colors} name={name} className="mx-auto size-48 rounded-2xl [&>span:first-child]:blur-sm" />
          <DialogHeader className="items-center gap-1 text-center">
            <DialogTitle className="text-xl">{colorName ?? name}</DialogTitle>
            <DialogDescription>{[colorName ? name : spools[0].type, code].filter(Boolean).join(" · ")}</DialogDescription>
          </DialogHeader>
          <Details colors={colors} spools={spools} where={where} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

function Details({ colors, spools, where }: { colors: string[]; spools: Spool[]; where: (s: Spool) => string | null }) {
  const { data: tasks } = useTasks()
  const { data: inventory } = useSpools()
  const active = spools.filter((s) => !s.depleted)
  const left = active.reduce((sum, s) => sum + (s.net_weight ?? 0), 0)
  const prints = printsUsing(spools[0], tasks ?? [], inventory ?? [])
  const store = spools[0].store_url
  const hexes = colors.filter(Boolean).map((c) => cssColor(c.slice(0, 7)).toUpperCase())

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <dl className="grid grid-cols-3 gap-2">
        <Fact label="On hand" value={formatGrams(left)} />
        <Fact label="Spools" value={String(active.length)} />
        <Fact label={hexes.length > 1 ? "Colors" : "Color"} value={hexes.join(" ") || "—"} />
      </dl>

      <Section title="What's left">
        {spools.map((s) => (
          <div key={s.key} className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0">
            <div className="flex items-center gap-1.5">
              <span className="flex-1 font-medium tabular-nums">
                {s.depleted ? "Empty" : formatGrams(s.net_weight)}
                {!s.depleted && s.total_weight ? (
                  <span className="font-normal text-muted-foreground"> of {formatGrams(s.total_weight)}</span>
                ) : null}
              </span>
              {where(s) && <Badge variant="secondary">{where(s)}</Badge>}
              {s.sealed && <Badge variant="outline">Sealed</Badge>}
            </div>
            <Progress
              value={s.depleted || !s.total_weight ? 0 : ((s.net_weight ?? 0) / s.total_weight) * 100}
              className="h-1.5"
              indicatorClassName="bg-muted-foreground/50"
            />
            {s.note && <p className="text-xs text-muted-foreground">{s.note}</p>}
          </div>
        ))}
      </Section>

      {prints.length > 0 && (
        <Section title="Recent prints">
          {prints.slice(0, RECENT).map(({ task, grams }) => (
            <div key={task.id} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
              <PrintThumbnail src={task.cover} className="size-10" />
              <div className="min-w-0 flex-1">
                <PrintTitle title={task.title ?? "Untitled"} url={task.model_url} />
                <div className="text-xs text-muted-foreground">{formatDate(task.start_time)}</div>
              </div>
              <span className="text-muted-foreground tabular-nums">{formatGrams(grams)}</span>
            </div>
          ))}
        </Section>
      )}

      {store && (
        <Button asChild>
          <a href={store} target="_blank" rel="noreferrer">
            <ShoppingCart /> View in Bambu's store
          </a>
        </Button>
      )}
    </div>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium break-words tabular-nums">{value}</dd>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <div className="flex flex-col divide-y">{children}</div>
    </section>
  )
}
