export type Tray = {
  slot: number | null
  ams_id: number | null
  empty: boolean
  type?: string
  name?: string
  code?: string | null
  color_name?: string | null
  filament_id?: string | null
  color?: string | null
  colors?: string[]
  remain?: number | null
  total_grams?: number | null
  grams_left?: number | null
  uuid?: string | null
  bambu?: boolean
  nozzle_temp?: [number | null, number | null]
  active?: boolean
}

export type AmsUnit = {
  id: number | null
  humidity: number | null
  humidity_level: number | null
  temp: number | null
  drying: boolean
  dry_minutes_left: number
  trays: Tray[]
}

export type PrinterState =
  | "RUNNING" | "PAUSE" | "PREPARE" | "SLICING" | "FINISH" | "FAILED" | "IDLE" | "UNKNOWN"

export type Printer = {
  serial: string
  name: string
  model: string | null
  host: string | null
  connected: boolean
  last_update: number | null
  has_data: boolean
  state: PrinterState
  busy: boolean
  stage: string | null
  job: {
    name: string | null
    task_id: string | null
    /** MakerWorld page of the model being printed */
    model_url: string | null
    percent: number | null
    remaining_min: number | null
    eta: number | null
    layer: number | null
    total_layers: number | null
  }
  temps: {
    nozzle: number | null
    nozzle_target: number | null
    bed: number | null
    bed_target: number | null
    chamber: number | null
  }
  speed: string | null
  /** null: this model can't share its camera on the LAN */
  camera: "on" | "off" | null
  wifi: string | null
  error: number | null
  hms_count: number
  ams: AmsUnit[]
  external: Tray[]
  error_message: string | null
}

export type PrinterConfig = {
  serial: string
  name: string | null
  host: string | null
  access_code: boolean
  model: string | null
  source: "manual" | "cloud"
  enabled: boolean
  connected: boolean
  error_message: string | null
}

export type DiscoveredPrinter = {
  serial: string
  host: string
  name: string | null
  model: string | null
  firmware: string | null
}

export type Spool = {
  key: string
  source: "cloud" | "local" | "manual"
  rfid: string | null
  filament_id: string | null
  tray_id_name: string | null
  color_name: string | null
  /** Page in Bambu's online store */
  store_url: string | null
  vendor: string | null
  type: string | null
  name: string | null
  color: string | null
  colors: string[]
  net_weight: number | null
  total_weight: number | null
  in_printer: boolean
  printer_serial: string | null
  ams_id: number | null
  slot_id: number | null
  depleted: boolean
  sealed: boolean
  note: string | null
  updated_at: number | null
}

export type TaskCost = {
  running: boolean
  hours: number
  grams: number
  filament: number
  machine: number
  total: number
}

export type Task = {
  id: string
  printer_serial: string | null
  title: string | null
  plate: string | null
  cover: string | null
  model_title: string | null
  model_url: string | null
  timelapse: boolean
  status: number | null
  start_time: number | null
  end_time: number | null
  est_seconds: number | null
  weight: number | null
  filaments: {
    filament_id: string | null
    name: string | null
    type: string | null
    color: string | null
    color_name?: string | null
    grams: number
  }[]
  cost: TaskCost
}

export type MaintenanceItem = { name: string; cost: number; hours: number }

export type CostSettings = {
  currency: string
  electricity_rate: number
  printer_watts: number
  drying_watts: number
  drying_while_printing: boolean
  printer_price: number
  printer_life_hours: number
  spool_price: number
  spool_weight: number
  waste_pct: number
  maintenance: MaintenanceItem[]
  filament_prices: Record<string, number>
}

export type CostsResponse = {
  settings: CostSettings
  hourly: { electricity: number; depreciation: number; maintenance: number; total: number }
  defaults: CostSettings
}

export type CloudStatus = {
  connected: boolean
  expired: boolean
  email: string | null
  expires_at: number | null
  last_sync: number | null
  last_error: string | null
  syncing: boolean
  pending: "verify_code" | "tfa" | null
}

export type MwFilament = { type: string | null; color: string | null; grams: number }

export type MwPlate = {
  index: number
  name: string
  thumbnail: string | null
  seconds: number
  grams: number
  filaments: MwFilament[]
}

export type MwProfile = {
  id: number
  title: string
  cover: string | null
  seconds: number
  grams: number
  needs_ams: boolean
  filaments: MwFilament[]
  plates: MwPlate[]
}

export type MwModel = {
  id: number
  title: string
  cover: string | null
  url: string
  creator: string | null
  profiles: MwProfile[]
  selected_profile_id: number | null
}

export type AuthStatus = { required: boolean; authenticated: boolean }

/** One Bambu color, keyed by its 5-digit filament code ("10101"). */
export type ColorEntry = {
  code: string
  filament_id: string
  product: string
  color_code: string | null
  name: string
  colors: string[]
}

export type ColorProduct = { filament_id: string; name: string; type: string; colors: ColorEntry[] }

export type BarcodeResult = {
  query: string
  source: "filament code" | "SKU" | "remembered" | "barcode" | "UPCitemdb" | null
  color: ColorEntry | null
  refill: boolean | null
  weight: number | null
  /** barcode to save with the color picked when adding (it was unknown, or only guessed online) */
  remember: string | null
  /** product title from the online lookup, when it was consulted and listed the code */
  title: string | null
}

export type CatalogItem = {
  filamentVendor: string
  filamentType: string
  filamentName: string
  filamentId: string
  isSupport: boolean
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  })
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`
    try {
      const body = await res.json()
      if (body.detail) message = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail)
    } catch {
      /* not JSON */
    }
    throw new Error(message)
  }
  return res.json()
}

const json = (body: unknown) => JSON.stringify(body)

/** A live connection next to this page, wherever that is */
export function socketUrl(path: string) {
  const url = new URL(path, location.href.split("#")[0])
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  return url.href
}

export const api = {
  printers: () => request<Printer[]>("api/printers"),
  printerConfig: () =>
    request<{ printers: PrinterConfig[]; discovered: DiscoveredPrinter[] }>("api/printers/config"),
  savePrinter: (p: Partial<Omit<PrinterConfig, "access_code">> & { serial: string; access_code?: string }) =>
    request("api/printers", { method: "POST", body: json(p) }),
  deletePrinter: (serial: string) => request(`api/printers/${serial}`, { method: "DELETE" }),

  spools: () => request<Spool[]>("api/spools"),
  addSpools: (s: {
    name: string
    type: string
    color: string
    colors?: string[]
    filament_id?: string | null
    tray_id_name?: string | null
    color_code?: string | null
    barcode?: string | null
    total_weight: number
    net_weight?: number | null
    sealed: boolean
    quantity: number
    note?: string | null
  }) => request("api/spools", { method: "POST", body: json(s) }),
  deleteSpool: (key: string) => request(`api/spools/${encodeURIComponent(key)}`, { method: "DELETE" }),
  deleteTimelapse: (taskId: string) => request(`api/timelapses/${taskId}`, { method: "DELETE" }),
  catalog: () => request<CatalogItem[]>("api/catalog"),
  filamentColors: () => request<ColorProduct[]>("api/filament-colors"),
  barcode: (codes: string[]) =>
    request<BarcodeResult>(`api/barcode?${codes.map((c) => `code=${encodeURIComponent(c)}`).join("&")}`),

  tasks: () => request<Task[]>("api/tasks?limit=2000"),
  costs: () => request<CostsResponse>("api/costs"),
  saveCosts: (c: CostSettings) => request<CostsResponse>("api/costs", { method: "PUT", body: json(c) }),

  auth: () => request<AuthStatus>("api/auth"),
  unlock: (password: string) => request<AuthStatus>("api/auth/login", { method: "POST", body: json({ password }) }),
  lock: () => request<AuthStatus>("api/auth/logout", { method: "POST" }),

  makerworld: (url: string) => request<MwModel>(`api/makerworld?url=${encodeURIComponent(url)}`),

  cloud: () => request<CloudStatus>("api/cloud"),
  cloudLogin: (email: string, password: string) =>
    request<{ status: "ok" | "verify_code" | "tfa" }>("api/cloud/login", {
      method: "POST",
      body: json({ email, password }),
    }),
  cloudVerify: (code: string) =>
    request<{ status: "ok" | "verify_code" | "tfa" }>("api/cloud/verify", { method: "POST", body: json({ code }) }),
  cloudLogout: () => request("api/cloud/logout", { method: "POST" }),
  refresh: () =>
    request<{ refreshed: boolean; retry_in: number; error: string | null }>("api/refresh", { method: "POST" }),
  cloudSync: () => request<CloudStatus>("api/cloud/sync", { method: "POST" }),
}
