import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Download, Lock, Play, Trash2 } from "lucide-react"
import { useState } from "react"

import { PrintThumbnail } from "@/components/print-thumbnail"
import { Button } from "@/components/ui/button"
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { UnlockForm } from "@/components/unlock-form"
import { useAuth } from "@/hooks/use-live"
import { api, type Task } from "@/lib/api"
import { formatDate, formatDuration } from "@/lib/format"
import { cn } from "@/lib/utils"

/** A print's picture; with a play button on it when there's a time-lapse to watch. */
export function PrintCover({ task, className }: { task: Task; className?: string }) {
  if (!task.timelapse) return <PrintThumbnail src={task.cover} className={className} />
  const title = task.title ?? "Untitled"
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={`Watch the time-lapse of ${title}`}
          title="Watch the time-lapse"
          className={cn("group relative size-12 shrink-0 cursor-pointer rounded-md", className)}
        >
          <PrintThumbnail src={task.cover} className="size-full" />
          <span className="absolute inset-0 m-auto flex size-6 items-center justify-center rounded-full bg-black/60 text-white transition-colors group-hover:bg-black/85">
            <Play className="ml-0.5 size-3 fill-current" />
          </span>
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="pr-6">{title}</DialogTitle>
          <DialogDescription>
            {formatDate(task.start_time)} · {formatDuration(task.cost.hours * 60)}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Player task={task} title={title} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

function Player({ task, title }: { task: Task; title: string }) {
  const { locked, isLoading } = useAuth()
  const [failed, setFailed] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const qc = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api.deleteTimelapse(task.id),
    onSettled: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  })
  const url = `api/timelapses/${task.id}`

  if (isLoading) return <div className="aspect-video rounded-lg bg-black" />
  if (locked) {
    return (
      <div className="mx-auto flex w-full max-w-xs flex-col gap-3 py-6">
        <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <Lock className="size-4 shrink-0" /> Enter the dashboard password to watch.
        </p>
        <UnlockForm />
      </div>
    )
  }
  if (failed) return <p className="py-10 text-center text-sm text-muted-foreground">Couldn't play this time-lapse.</p>
  return (
    <>
      <video
        src={url}
        controls
        autoPlay
        muted
        loop
        playsInline
        onError={() => setFailed(true)}
        className="aspect-video w-full rounded-lg bg-black"
      />
      {remove.isError && <p className="text-sm text-destructive">{remove.error.message}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {confirming ? (
          <>
            <span className="mr-auto text-sm text-muted-foreground">Delete this time-lapse? This can't be undone.</span>
            <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>
              Keep
            </Button>
            <Button variant="destructive" size="sm" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Delete
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
              <Trash2 /> Delete
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href={url} download={`${title.replace(/[\\/:*?"<>|]+/g, "-")}.mp4`}>
                <Download /> Download
              </a>
            </Button>
          </>
        )}
      </div>
    </>
  )
}
