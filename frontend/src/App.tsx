import {
  Calculator,
  CloudAlert,
  History,
  LayoutDashboard,
  Lock,
  Moon,
  Package,
  Settings,
  Sun,
} from "lucide-react"
import { useTheme } from "next-themes"
import { Tabs as TabsPrimitive } from "radix-ui"
import { useEffect, useState } from "react"

import { CalculatorView } from "@/components/calculator-view"
import { DashboardView } from "@/components/dashboard-view"
import { Footer } from "@/components/footer"
import { InventoryView } from "@/components/inventory-view"
import { PrintsView } from "@/components/prints-view"
import { RefreshButton } from "@/components/refresh-button"
import { SettingsView } from "@/components/settings-view"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useAuth, useCloud, useLivePrinters, usePrinters } from "@/hooks/use-live"
import { cn } from "@/lib/utils"

const TABS = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "inventory", label: "Inventory", icon: Package },
  { id: "prints", label: "Prints", icon: History },
  { id: "calculator", label: "Calculator", icon: Calculator },
  { id: "settings", label: "Settings", icon: Settings },
] as const
type Tab = (typeof TABS)[number]["id"]

function useHashTab(): [Tab, (t: Tab) => void] {
  const read = (): Tab => {
    const h = location.hash.replace("#", "")
    return TABS.some((t) => t.id === h) ? (h as Tab) : "dashboard"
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
  const { locked } = useAuth()
  const iconFor = (id: Tab, icon: typeof Settings) => (id === "settings" && locked ? Lock : icon)

  const busy = printers?.filter((p) => p.busy).length ?? 0
  const online = printers?.filter((p) => p.connected).length ?? 0

  useEffect(() => {
    document.title = busy ? `(${busy} printing) Bambu Dashboard` : "Bambu Dashboard"
  }, [busy])

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="min-h-svh gap-0">
      <header className="sticky top-0 z-20 border-b bg-background/80 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 max-w-screen-2xl items-center gap-6 px-4">
          <div className="flex flex-1">
            <a
              href="#dashboard"
              aria-label="Bambu Dashboard: go to the dashboard"
              className="flex items-center gap-2 rounded-md font-semibold whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <img src="/favicon.svg" alt="" className="size-7" />
              <span className="hidden sm:inline md:hidden lg:inline">Bambu Dashboard</span>
              <span className="sm:hidden">{TABS.find((t) => t.id === tab)?.label}</span>
            </a>
          </div>

          {/* Desktop tabs */}
          <TabsList className="hidden md:inline-flex">
            {TABS.map(({ id, label, icon }) => {
              const Icon = iconFor(id, icon)
              return (
                <TabsTrigger key={id} value={id}>
                  <Icon /> {label}
                </TabsTrigger>
              )
            })}
          </TabsList>

          <div className="flex flex-1 items-center justify-end gap-2 text-sm text-muted-foreground sm:gap-3">
            {cloud?.expired && (
              <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setTab("settings")}>
                <CloudAlert /> <span className="hidden lg:inline">Bambu login expired</span>
              </Button>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className={cn("size-2 rounded-full", live ? "bg-emerald-500" : "animate-pulse bg-amber-500")} />
                  {printers?.length ? `${online}/${printers.length} online` : live ? "Live" : "Connecting"}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {live ? "Receiving live updates" : "Reconnecting to the dashboard server…"}
              </TooltipContent>
            </Tooltip>
            <RefreshButton />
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

      <main className="mx-auto w-full max-w-screen-2xl px-3 py-4 sm:px-4 sm:py-6">
        <TabsContent value="dashboard">
          <DashboardView onNavigate={setTab} />
        </TabsContent>
        <TabsContent value="inventory">
          <InventoryView />
        </TabsContent>
        <TabsContent value="prints">
          <PrintsView />
        </TabsContent>
        <TabsContent value="calculator">
          <CalculatorView />
        </TabsContent>
        <TabsContent value="settings">
          <SettingsView />
        </TabsContent>
      </main>

      {/* on phones, leave room for the bottom navigation */}
      <Footer className="mt-auto pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0" />

      {/* Mobile bottom navigation */}
      <TabsPrimitive.List
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        {TABS.map(({ id, label, icon }) => {
          const Icon = iconFor(id, icon)
          return (
            <TabsPrimitive.Trigger
              key={id}
              value={id}
              className="flex flex-col items-center gap-1 py-2 text-[11px] font-medium text-muted-foreground transition-colors data-[state=active]:text-foreground"
            >
              <span className="flex h-7 w-12 items-center justify-center rounded-full transition-colors [[data-state=active]_&]:bg-muted">
                <Icon className="size-5" />
              </span>
              {label}
            </TabsPrimitive.Trigger>
          )
        })}
      </TabsPrimitive.List>
    </Tabs>
  )
}
