// Text recognition for box labels, with Tesseract.js. Loaded only when a label needs reading; its worker,
// WebAssembly core and English model (~7 MB, cached by the browser) are served by this app from /ocr.
import { createWorker, PSM, type Worker } from "tesseract.js"

const base = () => new URL(`${import.meta.env.BASE_URL}ocr`, window.location.href).href

let worker: Promise<Worker> | null = null

function getWorker() {
  worker ??= (async () => {
    const w = await createWorker("eng", 1, {
      workerPath: `${base()}/worker.min.js`,
      corePath: base(),
      langPath: base(),
      workerBlobURL: false,
    })
    await w.setParameters({
      tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.",
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    })
    return w
  })().catch((e) => {
    worker = null
    throw e
  })
  return worker
}

/** Start loading the OCR engine early (e.g. while the camera opens), so a later read is quick. */
export function warmUp() {
  getWorker().catch(() => {})
}

export async function readText(image: HTMLCanvasElement): Promise<string> {
  const w = await getWorker()
  const { data } = await w.recognize(image)
  return data.text
}
