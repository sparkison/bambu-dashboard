import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"

import { api, type Printer } from "@/lib/api"

/** Subscribes to live printer updates over a WebSocket and keeps the "printers" query fresh. */
export function useLivePrinters() {
  const qc = useQueryClient()
  const [live, setLive] = useState(false)

  useEffect(() => {
    let ws: WebSocket | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    let ping: ReturnType<typeof setInterval> | undefined
    let closed = false

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws"
      ws = new WebSocket(`${proto}://${location.host}/ws`)
      ws.onopen = () => {
        setLive(true)
        ping = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send("ping"), 25_000)
      }
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data)
        if (msg.type === "printers") qc.setQueryData<Printer[]>(["printers"], msg.printers)
      }
      ws.onclose = () => {
        setLive(false)
        clearInterval(ping)
        if (!closed) retry = setTimeout(connect, 3000)
      }
    }
    connect()
    return () => {
      closed = true
      clearTimeout(retry)
      clearInterval(ping)
      ws?.close()
    }
  }, [qc])

  return live
}

export function usePrinters() {
  return useQuery({ queryKey: ["printers"], queryFn: api.printers, staleTime: Infinity })
}

export function useCloud() {
  return useQuery({ queryKey: ["cloud"], queryFn: api.cloud, refetchInterval: 30_000 })
}

export function useTasks() {
  return useQuery({ queryKey: ["tasks"], queryFn: api.tasks, refetchInterval: 120_000 })
}

export function useSpools() {
  return useQuery({ queryKey: ["spools"], queryFn: api.spools, refetchInterval: 60_000 })
}

export function useCosts() {
  return useQuery({ queryKey: ["costs"], queryFn: api.costs })
}

/** Whether settings are password-protected, and whether this browser has unlocked them. */
export function useAuth() {
  const q = useQuery({ queryKey: ["auth"], queryFn: api.auth, staleTime: 60_000 })
  const locked = !!q.data?.required && !q.data.authenticated
  return { ...q, locked, required: !!q.data?.required }
}
