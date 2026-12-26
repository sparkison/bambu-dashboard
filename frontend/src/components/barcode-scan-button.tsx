import { Camera, Loader2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

const loadDecoder = () => import("@/lib/barcode")

// Browsers only allow live camera access on HTTPS (or localhost). On plain http, e.g. a NAS on the LAN,
// fall back to taking a photo with the phone's camera app and decoding that.
const canStream = () => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia

/** Hands back every code found in the picture (a box label can carry several), most useful first. */
export function BarcodeScanButton({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [live, setLive] = useState(false)
  const [busy, setBusy] = useState(false)

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      const { detectFile } = await loadDecoder()
      const codes = await detectFile(file)
      if (codes.length) onCodes(codes)
      else toast.error("No barcode found. Try a closer, sharper photo, or type the code printed on the label.")
    } catch (e) {
      toast.error(`Couldn't read the photo: ${e instanceof Error ? e.message : e}`)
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
        onClick={() => (canStream() ? setLive(true) : fileRef.current?.click())}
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
          {live && (
            <LiveScanner
              onCodes={(codes) => {
                setLive(false)
                onCodes(codes)
              }}
              onPhoto={() => {
                setLive(false)
                fileRef.current?.click()
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

function LiveScanner({ onCodes, onPhoto }: { onCodes: (codes: string[]) => void; onPhoto: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string | null>(null)
  const done = useRef(onCodes)
  useEffect(() => {
    done.current = onCodes
  }, [onCodes])

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer: number | undefined
    let stopped = false

    ;(async () => {
      try {
        const [{ detect }, media] = await Promise.all([
          loadDecoder(),
          navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false }),
        ])
        stream = media
        if (stopped || !videoRef.current) return
        videoRef.current.srcObject = media
        await videoRef.current.play()
        const tick = async () => {
          if (stopped || !videoRef.current) return
          const codes = await detect(videoRef.current).catch(() => [] as string[])
          if (codes.length && !stopped) {
            stopped = true
            done.current(codes)
            return
          }
          timer = window.setTimeout(tick, 250)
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
      </div>
      {error && <p className="text-sm text-destructive">Camera unavailable: {error}</p>}
      <Button type="button" variant="ghost" size="sm" onClick={onPhoto}>
        Use a photo instead
      </Button>
    </div>
  )
}
