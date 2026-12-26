import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Cloud, CloudOff, Loader2, Lock, LockOpen, Pencil, Plus, Radar, RefreshCw, Trash2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { CloudLoginDialog } from "@/components/cloud-login-dialog"
import { CostSettingsCard } from "@/components/cost-settings"
import { PrinterDialog, type PrinterDraft } from "@/components/printer-dialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { useAuth, useCloud } from "@/hooks/use-live"
import { api, type PrinterConfig } from "@/lib/api"
import { formatDate, formatRelative } from "@/lib/format"
import { cn } from "@/lib/utils"

export function SettingsView() {
  const qc = useQueryClient()
  const { locked, required, isLoading } = useAuth()
  const lock = useMutation({
    mutationFn: api.lock,
    onSuccess: (s) => {
      qc.setQueryData(["auth"], s)
      toast.success("Settings locked")
    },
  })

  if (isLoading) return null
  if (locked) return <UnlockCard />

  return (
    <div className="flex flex-col gap-6">
      {required && (
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-2 text-sm text-muted-foreground">
          <span className="flex items-center gap-2">
            <LockOpen className="size-4 shrink-0" /> Settings are unlocked in this browser.
          </span>
          <Button variant="outline" size="sm" onClick={() => lock.mutate()}>
            <Lock /> Lock
          </Button>
        </div>
      )}
      <AccountCard />
      <PrintersCard />
      <CostSettingsCard />
    </div>
  )
}

function UnlockCard() {
  const qc = useQueryClient()
  const [password, setPassword] = useState("")
  const unlock = useMutation({
    mutationFn: () => api.unlock(password),
    onSuccess: (s) => {
      qc.setQueryData(["auth"], s)
      setPassword("")
    },
  })

  return (
    <Card className="mx-auto w-full max-w-sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Lock className="size-5" /> Settings are locked
        </CardTitle>
        <CardDescription>Enter the admin password to change printers, costs or the Bambu account.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (password) unlock.mutate()
          }}
        >
          <Input
            type="password"
            autoComplete="current-password"
            placeholder="Password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {unlock.isError && <p className="text-sm text-destructive">{unlock.error.message}</p>}
          <Button type="submit" disabled={!password || unlock.isPending}>
            {unlock.isPending && <Loader2 className="animate-spin" />} Unlock
          </Button>
        </form>
      </CardContent>
    </Card>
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
      <CardHeader className="max-sm:has-data-[slot=card-action]:grid-cols-1">
        <CardTitle className="flex items-center gap-2">
          {cloud?.connected ? <Cloud className="size-5" /> : <CloudOff className="size-5 text-muted-foreground" />}
          Bambu account
        </CardTitle>
        <CardDescription>
          Optional. Adds your printers automatically and syncs the filament inventory and print history from Bambu
          Studio / Handy. Live printer status always comes straight from the printer on your network.
        </CardDescription>
        <CardAction className="flex flex-wrap gap-2 col-start-1 row-start-3 mt-2 justify-self-start sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:justify-self-end">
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
      <CardHeader className="max-sm:has-data-[slot=card-action]:grid-cols-1">
        <CardTitle>Printers</CardTitle>
        <CardDescription>
          Printers on your network are found automatically when the container uses host networking.
        </CardDescription>
        <CardAction className="col-start-1 row-start-3 mt-2 justify-self-start sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:justify-self-end">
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
          <div key={p.serial} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border p-3">
            <span
              className={cn(
                "size-2.5 rounded-full",
                !p.enabled ? "bg-muted-foreground/40" : p.connected ? "bg-emerald-500" : "bg-amber-500",
              )}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                {p.name ?? p.serial}
                {p.model && <Badge variant="secondary">{p.model}</Badge>}
                {p.source === "cloud" && <Badge variant="outline">From account</Badge>}
              </div>
              <div className="text-xs break-words text-muted-foreground">
                {p.serial} · {p.host ?? "IP not discovered yet"}
                {!p.access_code && " · access code missing"}
                {p.error_message && ` · ${p.error_message}`}
              </div>
            </div>
            {/* phones: controls on their own line under the printer details */}
            <div className="flex w-full items-center gap-1 border-t pt-2 sm:w-auto sm:border-0 sm:pt-0">
              <label className="mr-auto flex items-center gap-2 text-sm text-muted-foreground sm:mr-1">
                <Switch
                  checked={p.enabled}
                  onCheckedChange={(enabled) => update.mutate({ serial: p.serial, enabled })}
                />
                <span className="sm:sr-only">Enabled</span>
              </label>
              <Button variant="ghost" size="icon" aria-label="Edit" onClick={() => edit(p)}>
                <Pencil />
              </Button>
              <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => remove.mutate(p.serial)}>
                {remove.isPending && remove.variables === p.serial ? <Loader2 className="animate-spin" /> : <Trash2 />}
              </Button>
            </div>
          </div>
        ))}
        {data?.discovered.map((d) => (
          <div key={d.serial} className="flex items-center gap-3 rounded-lg border border-dashed p-3">
            <Radar className="size-4 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{d.name ?? d.serial}</div>
              <div className="text-xs break-words text-muted-foreground">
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
