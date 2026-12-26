import { Lock, Maximize, RotateCw, Video, VideoOff } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { UnlockForm } from "@/components/unlock-form"
import type { Printer } from "@/lib/api"

/** Button that opens the printer's camera. Video is only fetched while the dialog is open. */
export function CameraDialog({ printer }: { printer: Printer }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Video /> Live view
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{printer.name}</DialogTitle>
          <DialogDescription>
            {printer.busy && printer.job.percent != null ? `Printing · ${printer.job.percent}%` : "Live camera"}
          </DialogDescription>
        </DialogHeader>
        <CameraView serial={printer.serial} />
      </DialogContent>
    </Dialog>
  )
}

function CameraView({ serial }: { serial: string }) {
  const img = useRef<HTMLImageElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [locked, setLocked] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [visible, setVisible] = useState(!document.hidden)

  // Don't keep streaming to a background tab.
  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener("visibilitychange", update)
    return () => document.removeEventListener("visibilitychange", update)
  }, [])

  useEffect(() => {
    if (!visible) return
    let done = false
    let url: string | null = null
    const proto = location.protocol === "https:" ? "wss" : "ws"
    const ws = new WebSocket(`${proto}://${location.host}/ws/camera/${encodeURIComponent(serial)}`)
    ws.binaryType = "blob"
    const fail = (message: string) => {
      if (done) return
      done = true
      setPlaying(false)
      setError(message)
    }
    ws.onmessage = (e) => {
      if (done) return
      if (typeof e.data === "string") {
        const msg = JSON.parse(e.data)
        setLocked(!!msg.locked)
        return fail(msg.error)
      }
      const next = URL.createObjectURL(new Blob([e.data], { type: "image/jpeg" }))
      if (img.current) img.current.src = next
      if (url) URL.revokeObjectURL(url)
      url = next
      setPlaying(true)
    }
    ws.onclose = () => fail("Lost the connection to the camera.")
    return () => {
      done = true
      ws.close()
      if (url) URL.revokeObjectURL(url)
      setPlaying(false)
    }
  }, [serial, attempt, visible])

  const retry = () => {
    setError(null)
    setLocked(false)
    setAttempt((n) => n + 1)
  }

  if (locked) {
    return (
      <div className="mx-auto flex w-full max-w-xs flex-col gap-3 py-6">
        <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <Lock className="size-4 shrink-0" /> Enter the dashboard password to watch.
        </p>
        <UnlockForm onUnlocked={retry} />
      </div>
    )
  }

  return (
    <div ref={box} className="relative flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-black">
      <img ref={img} alt="Live view inside the printer" className={playing ? "size-full object-contain" : "hidden"} />
      {error ? (
        <div className="flex max-w-md flex-col items-center gap-3 p-4 text-center text-sm text-white/80">
          <VideoOff className="size-6" />
          {error}
          <Button variant="secondary" size="sm" onClick={retry}>
            <RotateCw /> Try again
          </Button>
        </div>
      ) : (
        !playing && <div className="animate-pulse text-sm text-white/70">Connecting to the camera…</div>
      )}
      {playing && document.fullscreenEnabled && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Full screen"
          className="absolute right-2 bottom-2 bg-black/50 text-white hover:bg-black/70 hover:text-white"
          onClick={() => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen())}
        >
          <Maximize />
        </Button>
      )}
    </div>
  )
}
