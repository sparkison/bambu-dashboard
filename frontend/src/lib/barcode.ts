// Barcode decoding in the browser. Loaded on demand (the decoder is a ~1 MB WebAssembly module, served
// from this app rather than a CDN so it works offline on a LAN).
import { BarcodeDetector, setZXingModuleOverrides } from "barcode-detector/ponyfill"
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url"

setZXingModuleOverrides({
  locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path),
})

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code", "data_matrix"] as const

let detector: BarcodeDetector | null = null
function getDetector() {
  detector ??= new BarcodeDetector({ formats: [...FORMATS] })
  return detector
}

type Box = { x: number; y: number; width: number; height: number }

/** What one picture held: its barcodes, and a way to read the printed SKU off the label if needed. */
export type Scan = {
  codes: string[]
  /** OCR the label (near the barcode when there is one) for an SKU like "A06-P00". Slow: ~1-3 s. */
  readSku: () => Promise<string | null>
  /** the person chose to pick the color themselves rather than wait for the SKU */
  skipped?: boolean
}

type Found = Awaited<ReturnType<BarcodeDetector["detect"]>>

const isUseful = (b: Found[number]) => !!b.rawValue.trim() && !/^https?:\/\//i.test(b.rawValue.trim())

function analyze(found: Found, source: ImageBitmap | HTMLVideoElement, w: number, h: number, wholeFrame = true): Scan {
  const rank = (format: string) => (format === "qr_code" ? 2 : format === "data_matrix" ? 1 : 0)
  const useful = found
    .filter(isUseful) // box QR codes are links to Bambu's site
    .sort((a, b) => rank(a.format) - rank(b.format))
  // The SKU is printed right by the barcode (on Bambu boxes: under it, left aligned). Read a band around
  // the barcode first, then the whole picture if that finds nothing.
  const box = useful[0]?.boundingBox
  const crops = [
    ...(box ? [labelCrop(source, w, h, box, "below"), labelCrop(source, w, h, box, "around")] : []),
    ...(wholeFrame || !box ? [labelCrop(source, w, h)] : []),
  ]
  return {
    codes: useful.map((b) => b.rawValue.trim()),
    readSku: async () => {
      for (const crop of crops) {
        const sku = await readSku(crop)
        if (sku) return sku
      }
      return null
    },
  }
}

function labelCrop(source: CanvasImageSource, w: number, h: number, box?: Box, area?: "below" | "around") {
  let r: Box = { x: 0, y: 0, width: w, height: h }
  if (box) {
    // sized from the barcode's width: a 1D barcode's reported height can be just the rows it was read on.
    // "below" leaves out the bars, which OCR otherwise turns into junk letters.
    const bw = box.width
    const x = Math.max(0, box.x - bw * 0.2)
    const top = area === "below" ? box.y + box.height * 0.9 : box.y - bw * 0.25
    const bottom = box.y + box.height + bw * (area === "below" ? 0.3 : 0.6)
    const y = Math.max(0, top)
    r = { x, y, width: Math.min(w, box.x + bw * 1.2) - x, height: Math.min(h, bottom) - y }
  }
  // OCR wants text ~30 px tall: enlarge small crops (webcam frames), shrink huge ones (phone photos)
  const scale = Math.min(4, (box ? 1600 : 2000) / r.width)
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(r.width * scale)
  canvas.height = Math.round(r.height * scale)
  const ctx = canvas.getContext("2d")!
  ctx.imageSmoothingQuality = "high"
  ctx.filter = "grayscale(1) contrast(1.4)"
  ctx.drawImage(source, r.x, r.y, r.width, r.height, 0, 0, canvas.width, canvas.height)
  return canvas
}

async function readSku(canvas: HTMLCanvasElement): Promise<string | null> {
  const { readText } = await import("@/lib/ocr")
  const text = await readText(canvas)
  const sku = findSku(text)
  console.debug("[label OCR]", { sku, text, crop: `${canvas.width}x${canvas.height}` })
  return sku
}

const DIGIT: Record<string, string> = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", B: "8" }
const digits = (s: string) => s.replace(/[OQDILZSB]/g, (c) => DIGIT[c])

/** Bambu's SKU in OCR'd text ("A06-P00-1.75-1000-SPL-US" -> "A06-P00"), forgiving O/0 and I/1 mix-ups. */
export function findSku(text: string): string | null {
  const t = text.toUpperCase().replace(/[–—_]/g, "-")
  // no check on what comes before: labels print "SKU: A06-...", which OCR may glue on as "UA06-..."
  const re = /([A-Z])([0-9OQDILZSB]{2})\s?-\s?([A-Z])([0-9OQDILZSB]{1,3})(?=[\s.-]|$)/g
  const hits = [...t.matchAll(re)].map((m) => ({
    sku: `${m[1]}${digits(m[2])}-${m[3]}${digits(m[4])}`,
    // the full SKU continues with the diameter: prefer those matches
    sure: /^\s?-\s?1\s?[.,]\s?75/.test(t.slice(m.index! + m[0].length)),
  }))
  return (hits.find((h) => h.sure) ?? hits[0])?.sku ?? null
}

export async function scanFile(file: File): Promise<Scan> {
  const bitmap = await createImageBitmap(file)
  try {
    return analyze(await getDetector().detect(bitmap), bitmap, bitmap.width, bitmap.height)
  } finally {
    bitmap.close()
  }
}

/** Codes in the current video frame (null: keep looking); the frame is kept for reading the label. Only
 * the area by the barcode is read: a live scanner retries on later (sharper) frames instead. */
export async function scanVideo(video: HTMLVideoElement): Promise<Scan | null> {
  const found = await getDetector().detect(video)
  return found.some(isUseful) ? analyze(found, video, video.videoWidth, video.videoHeight, false) : null
}
