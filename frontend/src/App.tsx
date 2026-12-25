import { CloudAlert, History, Moon, Package, Printer, Settings, Sun } from "lucide-react"
import { useTheme } from "next-themes"
import { useEffect, useState } from "react"

import { InventoryView } from "@/components/inventory-view"
import { PrintersView } from "@/components/printers-view"
import { PrintsView } from "@/components/prints-view"
import { SettingsView } from "@/components/settings-view"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useCloud, useLivePrinters, usePrinters } from "@/hooks/use-live"
import { cn } from "@/lib/utils"

const TABS = ["printers", "inventory", "prints", "settings"] as const
type Tab = (typeof TABS)[number]

function useHashTab(): [Tab, (t: Tab) => void] {
  const read = () => {
    const h = location.hash.replace("#", "") as Tab
    return TABS.includes(h) ? h : "printers"
  }
  const [tab, setTab] = useState<Tab>(read)
  useEffect(() => {
    const onHash = () => setTab(read())
    window.addEventListener("hashchange", onHash)
    return () => window.removeEventListener("hashchange", onHash)
  }, [])
  return [tab, (t) => (location.hash = t)]
}

export default function App() {
  const live = useLivePrinters()
  const [tab, setTab] = useHashTab()
  const { data: printers } = usePrinters()
  const { data: cloud } = useCloud()
  const { resolvedTheme, setTheme } = useTheme()

  const busy = printers?.filter((p) => p.busy).length ?? 0
  const online = printers?.filter((p) => p.connected).length ?? 0

  useEffect(() => {
    document.title = busy ? `(${busy} printing) Bambu Dashboard` : "Bambu Dashboard"
  }, [busy])

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="min-h-svh gap-0">
      <header className="sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <div className="flex items-center gap-2 font-semibold">
            <Printer className="size-5 text-emerald-600" />
            Bambu Dashboard
          </div>
          <TabsList>
            <TabsTrigger value="printers">
              <Printer /> Printers
            </TabsTrigger>
            <TabsTrigger value="inventory">
              <Package /> Inventory
            </TabsTrigger>
            <TabsTrigger value="prints">
              <History /> Prints
            </TabsTrigger>
            <TabsTrigger value="settings">
              <Settings /> Settings
            </TabsTrigger>
          </TabsList>
          <div className="ml-auto flex items-center gap-3 text-sm text-muted-foreground">
            {cloud?.expired && (
              <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setTab("settings")}>
                <CloudAlert /> Bambu login expired
              </Button>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="flex items-center gap-1.5">
                  <span className={cn("size-2 rounded-full", live ? "bg-emerald-500" : "bg-amber-500 animate-pulse")} />
                  {printers?.length ? `${online}/${printers.length} online` : live ? "Live" : "Connecting"}
                </span>
              </TooltipTrigger>
              <TooltipContent>{live ? "Receiving live updates" : "Reconnecting to the dashboard server…"}</TooltipContent>
            </Tooltip>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle theme"
              onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
            >
              {resolvedTheme === "dark" ? <Sun /> : <Moon />}
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-screen-2xl px-4 py-6">
        <TabsContent value="printers">
          <PrintersView onOpenSettings={() => setTab("settings")} />
        </TabsContent>
        <TabsContent value="inventory">
          <InventoryView />
        </TabsContent>
        <TabsContent value="prints">
          <PrintsView />
        </TabsContent>
        <TabsContent value="settings">
          <SettingsView />
        </TabsContent>
      </main>
    </Tabs>
  )
}
