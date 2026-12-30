import { useQueryClient } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { Alert, AlertDescription } from "@/components/ui/alert"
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

type Step = "credentials" | "verify_code" | "tfa"

export function CloudLoginDialog({
  open,
  onOpenChange,
  defaultEmail,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  defaultEmail?: string | null
}) {
  const qc = useQueryClient()
  const [step, setStep] = useState<Step>("credentials")
  const [email, setEmail] = useState(defaultEmail ?? "")
  const [password, setPassword] = useState("")
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = () => {
    setStep("credentials")
    setPassword("")
    setCode("")
    setError(null)
  }

  const finish = (status: string) => {
    if (status === "ok") {
      toast.success("Connected to Bambu account. Syncing printers, spools and history…")
      qc.invalidateQueries()
      onOpenChange(false)
      reset()
      // the first sync runs in the background; refresh again once it's likely done
      setTimeout(() => qc.invalidateQueries(), 8000)
    } else {
      setStep(status as Step)
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = step === "credentials" ? await api.cloudLogin(email, password) : await api.cloudVerify(code)
      finish(res.status)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o)
        if (!o) reset()
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Connect Bambu account</DialogTitle>
          <DialogDescription>
            {step === "credentials"
              ? "Used to sync your printers, filament inventory and print history. Your password isn't stored, only the login token Bambu issues."
              : step === "verify_code"
                ? `Bambu emailed a verification code to ${email}.`
                : "Enter the code from your authenticator app."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="contents">
          <DialogBody>
            {step === "credentials" ? (
              <>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="bambu-email">Email</Label>
                  <Input
                    id="bambu-email"
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="bambu-password">Password</Label>
                  <Input
                    id="bambu-password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              </>
            ) : (
              <div className="flex flex-col gap-2">
                <Label htmlFor="bambu-code">Code</Label>
                <Input
                  id="bambu-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>
            )}
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </DialogBody>
          <DialogFooter>
            {step !== "credentials" && (
              <Button type="button" variant="ghost" onClick={reset}>
                Start over
              </Button>
            )}
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {step === "credentials" ? "Log in" : "Verify"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
