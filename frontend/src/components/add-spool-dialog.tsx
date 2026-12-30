import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronsUpDown, CircleCheck, CircleHelp, Loader2, Search } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { BarcodeScanButton } from "@/components/barcode-scan-button"
import type { Scan } from "@/lib/barcode"
import { FilamentSwatch } from "@/components/filament-swatch"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { api, type BarcodeResult, type ColorEntry, type ColorProduct } from "@/lib/api"
import { cn } from "@/lib/utils"

const CUSTOM = "__custom__"
const TYPES = ["PLA", "PETG", "ABS", "ASA", "TPU", "PA", "PC", "PET", "Support"]

export function AddSpoolDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add spools</DialogTitle>
          <DialogDescription>
            For filament that hasn't been loaded yet. Once it goes into an AMS, its RFID tag takes over tracking.
          </DialogDescription>
        </DialogHeader>
        {/* Rendered inside the content so every open starts with a fresh form. */}
        {open && <AddSpoolForm onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function AddSpoolForm({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient()
  const { data: products = [], isLoading } = useQuery({
    queryKey: ["filament-colors"],
    queryFn: api.filamentColors,
    staleTime: Infinity,
  })

  const [code, setCode] = useState("")
  const [result, setResult] = useState<BarcodeResult | null>(null)
  const [reading, setReading] = useState(false)
  const [productId, setProductId] = useState("")
  const [colorCode, setColorCode] = useState("")
  const [search, setSearch] = useState("")
  const [customName, setCustomName] = useState("")
  const [customType, setCustomType] = useState("PLA")
  const [customColor, setCustomColor] = useState("#ffffff")
  const [weight, setWeight] = useState(1000)
  const [quantity, setQuantity] = useState(1)
  const [sealed, setSealed] = useState(true)

  const isCustom = productId === CUSTOM || (!isLoading && products.length === 0)
  const product = products.find((p) => p.filament_id === productId)
  const allColors = useMemo(() => products.flatMap((p) => p.colors), [products])
  const color = allColors.find((c) => c.code === colorCode)
  const byType = useMemo(() => groupByType(products), [products])

  const lookup = useMutation({
    mutationFn: (codes: string[]) => api.barcode(codes),
    onSuccess: (r) => {
      setResult(r)
      setCode(r.query)
      if (r.color) {
        setProductId(r.color.filament_id)
        setColorCode(r.color.code)
        setSearch("")
        if (r.weight) setWeight(r.weight)
      }
    },
    onError: (e) => toast.error(e.message),
  })

  const runLookup = (codes: string[]) => {
    const v = codes.map((c) => c.trim()).filter(Boolean)
    if (!v.length) return
    setCode(v[0])
    lookup.mutate(v)
  }

  // Whether barcodes identify a spool on their own (an online guess doesn't count: the SKU confirms it)
  const isKnown = async (codes: string[]) => {
    const r = await api.barcode(codes)
    return !!r.color && r.source !== "UPCitemdb"
  }

  // A scanned picture: try its barcodes first; if they don't identify the spool, read the SKU printed on
  // the label (the barcode then gets remembered, so the next box of that color is instant).
  const onScan = async (scan: Scan) => {
    let r: BarcodeResult | null = null
    if (scan.codes.length) {
      setCode(scan.codes[0])
      r = await lookup.mutateAsync(scan.codes).catch(() => null)
      if (!r || (r.color && r.source !== "UPCitemdb")) return // identified (an online guess is double-checked)
    }
    setReading(true)
    try {
      const sku = await scan.readSku()
      if (sku) await lookup.mutateAsync([sku, ...scan.codes]).catch(() => null)
      else if (!scan.skipped)
        toast.error(
          scan.codes.length
            ? "Couldn't read the SKU on the label. Type it in (e.g. A06-P00), or pick the color below."
            : "No barcode or SKU found. Try a closer, sharper photo, or type the SKU from the label.",
          { duration: 10000 },
        )
    } catch (e) {
      toast.error(`Couldn't read the label: ${e instanceof Error ? e.message : e}`, { duration: 10000 })
    } finally {
      setReading(false)
    }
  }

  const name = isCustom ? customName.trim() : (product?.name ?? "")
  const ready = isCustom ? !!name : !!color && !!product

  const add = useMutation({
    mutationFn: () =>
      isCustom
        ? api.addSpools({
            name,
            type: customType,
            color: customColor.toUpperCase(),
            total_weight: weight,
            sealed,
            quantity,
          })
        : api.addSpools({
            name: product!.name,
            type: product!.type,
            color: color!.colors[0] ?? "#FFFFFFFF",
            colors: color!.colors,
            filament_id: color!.filament_id,
            color_code: color!.code,
            // an unrecognized (or only guessed) barcode is remembered for the color picked here
            barcode: result?.remember ?? null,
            total_weight: weight,
            sealed,
            quantity,
          }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["spools"] })
      const label = isCustom ? name : `${color!.name} ${product!.name}`
      toast.success(`Added ${quantity} spool${quantity > 1 ? "s" : ""} of ${label}`)
      onDone()
    },
    onError: (e) => toast.error(e.message),
  })

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) add.mutate()
      }}
    >
      {/* 1. Identify from the box */}
      <DialogBody className="gap-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="spool-code">From the box label</Label>
          <div className="flex gap-2">
            <Input
              id="spool-code"
              placeholder="Barcode, filament code (10101) or SKU"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  runLookup([code])
                }
              }}
              autoComplete="off"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Look up"
              disabled={!code.trim() || lookup.isPending || reading}
              onClick={() => runLookup([code])}
            >
              {lookup.isPending ? <Loader2 className="animate-spin" /> : <Search />}
            </Button>
            <BarcodeScanButton onScan={onScan} isKnown={isKnown} />
          </div>
          {reading ? (
            <p className="flex items-center gap-2 rounded-md bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Reading the SKU off the label…
            </p>
          ) : (
            result && <LookupResult result={result} />
          )}
        </div>

        {/* 2. Product and color */}
        <div className="flex flex-col gap-2">
          <Label>Product</Label>
          <ProductPicker
            groups={byType}
            value={isCustom ? CUSTOM : productId}
            placeholder={isLoading ? "Loading…" : "Choose a filament"}
            onChange={(v) => {
              setProductId(v)
              setColorCode("")
              setSearch("")
            }}
          />
        </div>

        {product && !isCustom && (
          <ColorPicker product={product} value={colorCode} onChange={setColorCode} search={search} onSearch={setSearch} />
        )}

        {isCustom && (
          <div className="grid grid-cols-[1fr_7rem_4.5rem] gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="spool-name">Name</Label>
              <Input
                id="spool-name"
                placeholder="e.g. eSun PLA+ Red"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label>Material</Label>
              <Select value={customType} onValueChange={setCustomType}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="spool-color">Color</Label>
              <Input
                id="spool-color"
                type="color"
                className="h-9 w-full cursor-pointer p-1"
                value={customColor}
                onChange={(e) => setCustomColor(e.target.value)}
              />
            </div>
          </div>
        )}

        {/* 3. How many */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="spool-weight">Weight (g)</Label>
            <Input
              id="spool-weight"
              type="number"
              min={1}
              value={weight}
              onChange={(e) => setWeight(Number(e.target.value))}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="spool-qty">Quantity</Label>
            <Input
              id="spool-qty"
              type="number"
              min={1}
              max={50}
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value))}
            />
          </div>
          <div className="col-span-2 flex items-center gap-2 sm:col-span-1 sm:mt-6">
            <Switch id="spool-sealed" checked={sealed} onCheckedChange={setSealed} />
            <Label htmlFor="spool-sealed">Still sealed</Label>
          </div>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || add.isPending}>
          Add {quantity > 1 ? `${quantity} spools` : "spool"}
        </Button>
      </DialogFooter>
    </form>
  )
}

function LookupResult({ result }: { result: BarcodeResult }) {
  if (!result.color) {
    return (
      <p className="flex items-start gap-2 rounded-md bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
        <CircleHelp className="mt-0.5 size-4 shrink-0" />
        <span>
          <span className="font-medium text-foreground">{result.query}</span> isn't recognized yet
          {result.title && (
            <>
              {" "}
              (listed online as <span className="text-foreground">“{result.title}”</span>)
            </>
          )}
          . Pick the product and color below, and this code will be remembered next time.
        </span>
      </p>
    )
  }
  const c = result.color
  const guessed = result.source === "UPCitemdb"
  const extra = [
    result.refill === true ? "refill" : result.refill === false ? "with spool" : null,
    `via ${result.source}`,
    guessed ? "check the color below" : result.remember ? "barcode will be remembered" : null,
  ]
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-md px-3 py-2 text-sm",
        guessed ? "bg-amber-500/10" : "bg-emerald-500/10",
      )}
      title={result.title ?? undefined}
    >
      <FilamentSwatch colors={c.colors} name={c.product} className="size-8" />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">
          {c.name} · {c.product}
        </div>
        <div className="text-xs text-muted-foreground">{extra.filter(Boolean).join(" · ")}</div>
      </div>
      {guessed ? (
        <CircleHelp className="size-5 shrink-0 text-amber-600 dark:text-amber-400" />
      ) : (
        <CircleCheck className="size-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
      )}
    </div>
  )
}

function ColorPicker({
  product,
  value,
  onChange,
  search,
  onSearch,
}: {
  product: ColorProduct
  value: string
  onChange: (code: string) => void
  search: string
  onSearch: (s: string) => void
}) {
  const q = search.trim().toLowerCase()
  const colors = q
    ? product.colors.filter((c) => [c.name, c.code, c.color_code].some((v) => v?.toLowerCase().includes(q)))
    : product.colors
  const selected = product.colors.find((c) => c.code === value)
  const gridRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (value) gridRef.current?.querySelector(`[data-color="${value}"]`)?.scrollIntoView({ block: "nearest" })
  }, [value, product.filament_id])

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <Label>
          Color
          {selected && <span className="font-normal text-muted-foreground"> · {selected.name}</span>}
        </Label>
        {product.colors.length > 8 && (
          <Input
            placeholder="Filter colors"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            className="h-8 w-40"
          />
        )}
      </div>
      <div ref={gridRef} className="grid max-h-52 grid-cols-3 gap-1.5 overflow-y-auto rounded-md border p-1.5 sm:grid-cols-4">
        {colors.map((c) => (
          <ColorButton key={c.code} color={c} product={product.name} active={c.code === value} onClick={() => onChange(c.code)} />
        ))}
        {colors.length === 0 && (
          <p className="col-span-full p-3 text-center text-sm text-muted-foreground">No colors match.</p>
        )}
      </div>
    </div>
  )
}

function ColorButton({
  color,
  product,
  active,
  onClick,
}: {
  color: ColorEntry
  product: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      data-color={color.code}
      onClick={onClick}
      aria-pressed={active}
      title={`${color.name} (${color.code})`}
      className={cn(
        "flex flex-col items-center gap-1 rounded-md p-2 text-center text-xs transition-colors hover:bg-muted",
        active && "bg-primary/10 ring-2 ring-primary",
      )}
    >
      <FilamentSwatch colors={color.colors} name={product} className="size-9" />
      <span className="line-clamp-2 leading-tight">{color.name}</span>
    </button>
  )
}

function ProductPicker({
  groups,
  value,
  placeholder,
  onChange,
}: {
  groups: [string, ColorProduct[]][]
  value: string
  placeholder: string
  onChange: (filamentId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const selected = groups.flatMap(([, list]) => list).find((p) => p.filament_id === value)
  const label = value === CUSTOM ? "Not listed / other brand" : selected?.name
  const pick = (v: string) => {
    onChange(v)
    setOpen(false)
  }

  return (
    // modal: the list is portaled outside the dialog, whose scroll lock would otherwise swallow the wheel
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
        >
          <span className={cn("truncate", !label && "text-muted-foreground")}>{label ?? placeholder}</span>
          <ChevronsUpDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-0">
        <Command>
          <CommandInput placeholder="Search products…" />
          <CommandList className="max-h-72">
            <CommandEmpty>No product found.</CommandEmpty>
            {groups.map(([type, list]) => (
              <CommandGroup key={type} heading={type}>
                {list.map((p) => (
                  <CommandItem
                    key={p.filament_id}
                    value={p.filament_id}
                    keywords={[p.name, p.type]}
                    onSelect={() => pick(p.filament_id)}
                    data-checked={value === p.filament_id}
                  >
                    <span className="flex-1 truncate">{p.name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {p.colors.length} {p.colors.length === 1 ? "color" : "colors"}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            <CommandGroup heading="Other">
              <CommandItem value={CUSTOM} keywords={["other", "not listed", "brand", "custom"]} onSelect={() => pick(CUSTOM)}
                data-checked={value === CUSTOM}
              >
                <span className="flex-1">Not listed / other brand…</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function groupByType(products: ColorProduct[]): [string, ColorProduct[]][] {
  const map = new Map<string, ColorProduct[]>()
  for (const p of products) {
    if (p.name.startsWith("Support for")) continue
    map.set(p.type, [...(map.get(p.type) ?? []), p])
  }
  return [...map.entries()]
}
