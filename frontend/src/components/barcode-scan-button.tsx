import { Camera, Loader2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { Scan } from "@/lib/barcode"

const loadDecoder = () => import("@/lib/barcode")

// Browsers only allow live camera access on HTTPS (or localhost). On plain http, e.g. a NAS on the LAN,
// fall back to taking a photo with the phone's camera app and decoding that.
const canStream = () => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia

/** Hands back what the picture held: every barcode (a box label can carry several), and a way to read
 * the printed SKU when the barcodes aren't enough. `isKnown` tells the live scanner whether it can stop
 * at the barcode, or should keep the camera open to read the SKU. */
export function BarcodeScanButton({
  onScan,
  isKnown,
}: {
  onScan: (scan: Scan) => void
  isKnown: (codes: string[]) => Promise<boolean>
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [live, setLive] = useState(false)
  const [busy, setBusy] = useState(false)

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      const { scanFile } = await loadDecoder()
      onScan(await scanFile(file)) // no barcode: the label text may still have the SKU
    } catch (e) {
      toast.error(`Couldn't read the photo: ${e instanceof Error ? e.message : e}`, { duration: 8000 })
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => {
          // the label may need reading if the barcode isn't known: load OCR while the photo is taken
          import("@/lib/ocr").then((m) => m.warmUp())
          if (canStream()) setLive(true)
          else fileRef.current?.click()
        }}
      >
        {busy ? <Loader2 className="animate-spin" /> : <Camera />} Scan
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => onFile(e.target.files?.[0])}
      />
      <Dialog open={live} onOpenChange={setLive}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Scan barcode</DialogTitle>
            <DialogDescription>Point the camera at the barcode on the box label.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {live && (
              <LiveScanner
                isKnown={isKnown}
                onScan={(scan) => {
                  setLive(false)
                  onScan(scan)
                }}
                onPhoto={() => {
                  setLive(false)
                  fileRef.current?.click()
                }}
              />
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  )
}

const READ_SECONDS = 10

function LiveScanner({
  onScan,
  onPhoto,
  isKnown,
}: {
  onScan: (scan: Scan) => void
  onPhoto: () => void
  isKnown: (codes: string[]) => Promise<boolean>
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false) // barcode found but unknown: reading the SKU
  const latest = useRef<Scan | null>(null)
  const finish = useRef<(scan: Scan) => void>(() => {})
  const handlers = useRef({ onScan, isKnown })
  useEffect(() => {
    handlers.current = { onScan, isKnown }
  }, [onScan, isKnown])

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer: number | undefined
    let stopped = false
    let deadline = 0 // set once the barcode turns out to be unknown
    finish.current = (scan) => {
      if (stopped) return
      stopped = true
      handlers.current.onScan(scan)
    }

    ;(async () => {
      try {
        const [{ scanVideo }, media] = await Promise.all([
          loadDecoder(),
          // high resolution so the small SKU text under the barcode is readable too
          navigator.mediaDevices.getUserMedia({
            video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } },
            audio: false,
          }),
        ])
        stream = media
        if (stopped || !videoRef.current) return
        videoRef.current.srcObject = media
        await videoRef.current.play()
        const tick = async () => {
          if (stopped || !videoRef.current) return
          const scan = await scanVideo(videoRef.current).catch(() => null)
          if (scan && !stopped) {
            latest.current = scan
            if (!deadline) {
              if (await handlers.current.isKnown(scan.codes).catch(() => false)) return finish.current(scan)
              deadline = Date.now() + READ_SECONDS * 1000
              setReading(true)
            }
            // A barcode decodes from a blurry frame, small text doesn't: keep trying frames until one reads.
            const sku = await scan.readSku().catch(() => null)
            if (sku || Date.now() > deadline) return finish.current({ ...scan, readSku: async () => sku })
          }
          timer = window.setTimeout(tick, scan ? 0 : 250)
        }
        tick()
      } catch (e) {
        if (!stopped) setError(e instanceof Error ? e.message : String(e))
      }
    })()

    return () => {
      stopped = true
      window.clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [])

  return (
    <div className="flex flex-col gap-3">
      <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-black">
        <video ref={videoRef} muted playsInline className="size-full object-cover" />
        <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80" />
        {reading && (
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-black/70 px-3 py-2 text-sm text-white">
            <Loader2 className="size-4 shrink-0 animate-spin" />
            New barcode: reading the SKU under it. Hold the label steady and in focus.
          </div>
        )}
      </div>
      {error && <p className="text-sm text-destructive">Camera unavailable: {error}</p>}
      {reading ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => latest.current && finish.current({ ...latest.current, readSku: async () => null, skipped: true })}
        >
          Skip, I'll pick the color
        </Button>
      ) : (
        <Button type="button" variant="ghost" size="sm" onClick={onPhoto}>
          Use a photo instead
        </Button>
      )}
    </div>
  )
}
