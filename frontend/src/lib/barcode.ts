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

/** Codes found in an image or video frame, most useful first (product barcodes before QR links). */
export async function detect(source: ImageBitmapSource): Promise<string[]> {
  const found = await getDetector().detect(source)
  const rank = (format: string) => (format === "qr_code" ? 2 : format === "data_matrix" ? 1 : 0)
  return found
    .sort((a, b) => rank(a.format) - rank(b.format))
    .map((b) => b.rawValue.trim())
    .filter((v) => v && !/^https?:\/\//i.test(v)) // box QR codes are links to Bambu's site
}

export async function detectFile(file: File): Promise<string[]> {
  const bitmap = await createImageBitmap(file)
  try {
    return await detect(bitmap)
  } finally {
    bitmap.close()
  }
}
