import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Cloud, CloudOff, Loader2, Pencil, Plus, Radar, RefreshCw, Trash2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { CloudLoginDialog } from "@/components/cloud-login-dialog"
import { CostSettingsCard } from "@/components/cost-settings"
import { PrinterDialog, type PrinterDraft } from "@/components/printer-dialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { useCloud } from "@/hooks/use-live"
import { api, type PrinterConfig } from "@/lib/api"
import { formatDate, formatRelative } from "@/lib/format"
import { cn } from "@/lib/utils"

export function SettingsView() {
  return (
    <div className="flex flex-col gap-6">
      <AccountCard />
      <PrintersCard />
      <CostSettingsCard />
    </div>
  )
}

function AccountCard() {
  const qc = useQueryClient()
  const { data: cloud } = useCloud()
  const [loginOpen, setLoginOpen] = useState(false)

  const sync = useMutation({
    mutationFn: api.cloudSync,
    onSuccess: (s) => {
      qc.invalidateQueries()
      if (s.last_error) toast.error(s.last_error)
      else toast.success("Synced with Bambu")
    },
    onError: (e) => toast.error(e.message),
  })
  const logout = useMutation({
    mutationFn: api.cloudLogout,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cloud"] }),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {cloud?.connected ? <Cloud className="size-5" /> : <CloudOff className="size-5 text-muted-foreground" />}
          Bambu account
        </CardTitle>
        <CardDescription>
          Optional. Adds your printers automatically and syncs the filament inventory and print history from Bambu
          Studio / Handy. Live printer status always comes straight from the printer on your network.
        </CardDescription>
        <CardAction className="flex gap-2">
          {cloud?.connected ? (
            <>
              <Button variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending || cloud.syncing}>
                <RefreshCw className={cn((sync.isPending || cloud.syncing) && "animate-spin")} /> Sync now
              </Button>
              <Button variant="ghost" onClick={() => logout.mutate()}>
                Log out
              </Button>
            </>
          ) : (
            <Button onClick={() => setLoginOpen(true)}>{cloud?.expired ? "Log in again" : "Connect"}</Button>
          )}
        </CardAction>
      </CardHeader>
      {cloud && (cloud.connected || cloud.expired) && (
        <CardContent className="flex flex-col gap-3 text-sm">
          {cloud.expired && (
            <Alert variant="destructive">
              <AlertTitle>Login expired</AlertTitle>
              <AlertDescription>Bambu logins last about three months. Log in again to resume syncing.</AlertDescription>
            </Alert>
          )}
          {cloud.last_error && !cloud.expired && (
            <Alert variant="destructive">
              <AlertTitle>Last sync failed</AlertTitle>
              <AlertDescription>{cloud.last_error}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-muted-foreground">
            <span>
              Signed in as <span className="text-foreground">{cloud.email}</span>
            </span>
            <span>Last sync {formatRelative(cloud.last_sync)}</span>
            {cloud.expires_at && <span>Login valid until {formatDate(cloud.expires_at)}</span>}
          </div>
        </CardContent>
      )}
      <CloudLoginDialog open={loginOpen} onOpenChange={setLoginOpen} defaultEmail={cloud?.email} />
    </Card>
  )
}

function PrintersCard() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ["printer-config"], queryFn: api.printerConfig, refetchInterval: 10_000 })
  const [draft, setDraft] = useState<PrinterDraft | null>(null)

  const update = useMutation({
    mutationFn: api.savePrinter,
    onSuccess: () => qc.invalidateQueries(),
    onError: (e) => toast.error(e.message),
  })
  const remove = useMutation({
    mutationFn: api.deletePrinter,
    onSuccess: () => {
      qc.invalidateQueries()
      toast.success("Printer removed")
    },
    onError: (e) => toast.error(e.message),
  })

  const edit = (p: PrinterConfig) =>
    setDraft({ serial: p.serial, name: p.name ?? "", host: p.host ?? "", hasAccessCode: p.access_code, isNew: false })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Printers</CardTitle>
        <CardDescription>
          Printers on your network are found automatically when the container uses host networking.
        </CardDescription>
        <CardAction>
          <Button
            variant="outline"
            onClick={() => setDraft({ serial: "", name: "", host: "", hasAccessCode: false, isNew: true })}
          >
            <Plus /> Add printer
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {data?.printers.length === 0 && data.discovered.length === 0 && (
          <p className="text-sm text-muted-foreground">No printers yet.</p>
        )}
        {data?.printers.map((p) => (
          <div key={p.serial} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
            <span
              className={cn(
                "size-2.5 rounded-full",
                !p.enabled ? "bg-muted-foreground/40" : p.connected ? "bg-emerald-500" : "bg-amber-500",
              )}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 font-medium">
                {p.name ?? p.serial}
                {p.model && <Badge variant="secondary">{p.model}</Badge>}
                {p.source === "cloud" && <Badge variant="outline">From account</Badge>}
              </div>
              <div className="text-xs text-muted-foreground">
                {p.serial} · {p.host ?? "IP not discovered yet"}
                {!p.access_code && " · access code missing"}
                {p.error_message && ` · ${p.error_message}`}
              </div>
            </div>
            <Switch
              checked={p.enabled}
              aria-label="Enabled"
              onCheckedChange={(enabled) => update.mutate({ serial: p.serial, enabled })}
            />
            <Button variant="ghost" size="icon" aria-label="Edit" onClick={() => edit(p)}>
              <Pencil />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => remove.mutate(p.serial)}>
              {remove.isPending && remove.variables === p.serial ? <Loader2 className="animate-spin" /> : <Trash2 />}
            </Button>
          </div>
        ))}
        {data?.discovered.map((d) => (
          <div key={d.serial} className="flex items-center gap-3 rounded-lg border border-dashed p-3">
            <Radar className="size-4 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{d.name ?? d.serial}</div>
              <div className="text-xs text-muted-foreground">
                Found on network · {d.serial} · {d.host}
              </div>
            </div>
            <Button
              size="sm"
              onClick={() =>
                setDraft({ serial: d.serial, name: d.name ?? "", host: d.host, hasAccessCode: false, isNew: true })
              }
            >
              Add
            </Button>
          </div>
        ))}
      </CardContent>
      <PrinterDialog draft={draft} onOpenChange={(o) => !o && setDraft(null)} />
    </Card>
  )
}
