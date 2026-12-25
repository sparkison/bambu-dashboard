import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { toast } from "sonner"

import { FilamentSwatch } from "@/components/filament-swatch"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { api } from "@/lib/api"

const CUSTOM = "__custom__"
const TYPES = ["PLA", "PETG", "ABS", "ASA", "TPU", "PA", "PC", "PET", "Support"]

export function AddSpoolDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const { data: catalog = [] } = useQuery({ queryKey: ["catalog"], queryFn: api.catalog, enabled: open })
  const [product, setProduct] = useState<string>("")
  const [customName, setCustomName] = useState("")
  const [customType, setCustomType] = useState("PLA")
  const [color, setColor] = useState("#ffffff")
  const [weight, setWeight] = useState(1000)
  const [quantity, setQuantity] = useState(1)
  const [sealed, setSealed] = useState(true)

  const item = catalog.find((c) => c.filamentId === product)
  const isCustom = product === CUSTOM || catalog.length === 0
  const name = isCustom ? customName.trim() : item?.filamentName ?? ""
  const type = isCustom ? customType : item?.filamentType ?? ""

  const add = useMutation({
    mutationFn: () =>
      api.addSpools({
        name,
        type,
        color: color.toUpperCase(),
        filament_id: isCustom ? null : product,
        total_weight: weight,
        sealed,
        quantity,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["spools"] })
      toast.success(`Added ${quantity} spool${quantity > 1 ? "s" : ""} of ${name}`)
      onOpenChange(false)
      setQuantity(1)
    },
    onError: (e) => toast.error(e.message),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add spools</DialogTitle>
          <DialogDescription>
            For filament that hasn't been loaded yet. Once it goes into an AMS, its RFID tag takes over tracking.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (name) add.mutate()
          }}
        >
          {catalog.length > 0 && (
            <div className="flex flex-col gap-2">
              <Label>Product</Label>
              <Select value={product} onValueChange={setProduct}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Choose a filament" />
                </SelectTrigger>
                <SelectContent>
                  {catalog
                    .filter((c) => !c.isSupport)
                    .map((c) => (
                      <SelectItem key={c.filamentId} value={c.filamentId}>
                        {c.filamentName}
                      </SelectItem>
                    ))}
                  <SelectItem value={CUSTOM}>Other…</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {isCustom && (
            <div className="grid grid-cols-[1fr_8rem] gap-3">
              <div className="flex flex-col gap-2">
                <Label htmlFor="spool-name">Name</Label>
                <Input
                  id="spool-name"
                  placeholder="e.g. PLA Matte"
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
            </div>
          )}
          <div className="grid grid-cols-3 gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="spool-color">Color</Label>
              <div className="flex items-center gap-2">
                <FilamentSwatch colors={[color]} className="size-9" />
                <Input
                  id="spool-color"
                  type="color"
                  className="h-9 w-full cursor-pointer p-1"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
              </div>
            </div>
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
          </div>
          <div className="flex items-center gap-2">
            <Switch id="spool-sealed" checked={sealed} onCheckedChange={setSealed} />
            <Label htmlFor="spool-sealed">Still sealed</Label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name || add.isPending}>
              Add {quantity > 1 ? `${quantity} spools` : "spool"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
