import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { toast } from "sonner"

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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { api } from "@/lib/api"

export type PrinterDraft = {
  serial: string
  name: string
  host: string
  hasAccessCode: boolean
  isNew: boolean
}

export function PrinterDialog({
  draft,
  onOpenChange,
}: {
  draft: PrinterDraft | null
  onOpenChange: (o: boolean) => void
}) {
  return (
    <Dialog open={!!draft} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{draft?.isNew ? "Add printer" : "Edit printer"}</DialogTitle>
          <DialogDescription>
            On the printer: Settings → Network (or LAN Only) shows the IP address and access code. LAN Only mode
            does not need to be on.
          </DialogDescription>
        </DialogHeader>
        {draft && <PrinterForm key={`${draft.serial}-${draft.isNew}`} draft={draft} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function PrinterForm({ draft, onDone }: { draft: PrinterDraft; onDone: () => void }) {
  const qc = useQueryClient()
  const [serial, setSerial] = useState(draft.serial)
  const [name, setName] = useState(draft.name)
  const [host, setHost] = useState(draft.host)
  const [code, setCode] = useState("")

  const save = useMutation({
    mutationFn: () =>
      api.savePrinter({
        serial,
        name: name || undefined,
        host: host || undefined,
        access_code: code || undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries()
      toast.success(draft.isNew ? "Printer added" : "Printer saved")
      onDone()
    },
    onError: (e) => toast.error(e.message),
  })

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
    >
      <DialogBody>
        <div className="flex flex-col gap-2">
          <Label htmlFor="p-serial">Serial number</Label>
          <Input id="p-serial" required disabled={!draft.isNew} value={serial} onChange={(e) => setSerial(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="p-name">Name</Label>
            <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="p-host">IP address</Label>
            <Input id="p-host" placeholder="Auto-discovered" value={host} onChange={(e) => setHost(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="p-code">Access code</Label>
          <Input
            id="p-code"
            autoComplete="off"
            placeholder={draft.hasAccessCode ? "Unchanged" : "8 characters"}
            required={!draft.hasAccessCode}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          Save
        </Button>
      </DialogFooter>
    </form>
  )
}
