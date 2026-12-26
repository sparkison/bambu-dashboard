export function formatDuration(minutes: number | null | undefined): string {
  if (minutes == null || minutes < 0) return "—"
  const total = Math.round(minutes)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m}m`
  return `${h}h ${m.toString().padStart(2, "0")}m`
}

export function formatClock(epochSeconds: number | null | undefined): string {
  if (!epochSeconds) return "—"
  const d = new Date(epochSeconds * 1000)
  const today = new Date()
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  if (d.toDateString() === today.toDateString()) return time
  const tomorrow = new Date(today)
  tomorrow.setDate(today.getDate() + 1)
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${time}`
  return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`
}

export function formatDate(epochSeconds: number | null | undefined): string {
  if (!epochSeconds) return "—"
  return new Date(epochSeconds * 1000).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

export function formatRelative(epochSeconds: number | null | undefined): string {
  if (!epochSeconds) return "never"
  const diff = Date.now() / 1000 - epochSeconds
  if (diff < 60) return "just now"
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`
  return `${Math.floor(diff / 86400)} d ago`
}

export function formatMoney(value: number | null | undefined, currency = "$"): string {
  if (value == null) return "—"
  return `${currency}${value.toFixed(2)}`
}

export function formatGrams(g: number | null | undefined): string {
  if (g == null) return "—"
  if (g >= 1000) return `${(g / 1000).toFixed(g % 1000 === 0 ? 0 : 2)} kg`
  return `${Math.round(g)} g`
}

export function formatTemp(t: number | null | undefined, target?: number | null): string {
  if (t == null) return "—"
  const cur = `${Math.round(t)}°`
  return target ? `${cur} / ${Math.round(target)}°` : cur
}

/** "#RRGGBBAA" -> CSS color. */
export function cssColor(hex: string | null | undefined): string {
  if (!hex) return "transparent"
  const h = hex.replace("#", "")
  if (h.length === 8) {
    const a = parseInt(h.slice(6, 8), 16) / 255
    if (a >= 0.99) return `#${h.slice(0, 6)}`
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
    return `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`
  }
  return `#${h}`
}

/** Short slot label like "A1" (AMS 0, slot 0) or "Ext". */
export function slotLabel(amsId: number | null | undefined, slot: number | null | undefined): string {
  if (amsId == null || slot == null) return "Ext"
  const letter = amsId < 26 ? String.fromCharCode(65 + amsId) : `HT${amsId - 127}`
  return `${letter}${slot + 1}`
}
