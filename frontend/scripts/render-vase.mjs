// Renders the twisted vase used by <FilamentVase> as color-neutral images, so the browser can tint it
// with any filament color. Run by hand after changing the shape or lighting: node scripts/render-vase.mjs
//
// mask.png        white + alpha: the silhouette
// <finish>.png    gray + alpha, drawn over the flat filament color: darkens it in shadow, adds white highlights
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { crc32, deflateSync } from "node:zlib"

const OUT = path.resolve(import.meta.dirname, "../src/assets/vase")
const SIZE = 256
const SS = 4 // supersampling
const N = SIZE * SS
const HEIGHT = 1.88 // the image spans -1..1 both ways
const LOBES = 5
const TWIST = 2.3 // radians, bottom to top
const STEPS = 2400

const mix = (a, b, t) => a + (b - a) * t
const clamp = (x) => Math.min(1, Math.max(0, x))
const smooth = (t) => t * t * (3 - 2 * t)
const norm = (v) => {
  const l = Math.hypot(...v)
  return v.map((x) => x / l)
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** Body radius at height t (0 = bottom, 1 = top): narrow ends, wide belly. */
const body = (t) => mix(0.44, 0.96, Math.sin(Math.PI * t) ** 0.85)

/** One blade: a broad rising face, a flat rim, then a steep drop into the groove. */
function blade(u) {
  if (u < 0.66) return mix(0.76, 1, smooth(u / 0.66))
  if (u < 0.84) return 1
  return mix(1, 0.76, smooth((u - 0.84) / 0.16))
}

function point(theta, t) {
  const u = ((((theta - TWIST * t) * LOBES) / (2 * Math.PI)) % 1 + 1) % 1
  const b = blade(u)
  const r = body(t) * b
  return { p: [r * Math.sin(theta), (t - 0.5) * HEIGHT, r * Math.cos(theta)], groove: (b - 0.76) / 0.24 }
}

const KEY = norm([0.6, 0.6, 0.65])
const RIM = norm([-0.9, 0.25, 0.3])
const HALF = norm([KEY[0], KEY[1], KEY[2] + 1])
const RIM_HALF = norm([RIM[0], RIM[1], RIM[2] + 1])

// k multiplies the filament color, h is white light added on top
const FINISHES = {
  basic: (d, r, s, rs) => ({ k: 0.42 + 0.56 * d + 0.1 * r, h: 0.04 + 0.11 * d + 0.05 * r + 0.2 * s ** 14 + 0.08 * rs ** 14 }),
  matte: (d, r) => ({ k: 0.5 + 0.47 * d + 0.08 * r, h: 0.04 + 0.08 * d + 0.04 * r }),
  silk: (d, r, s, rs) => ({ k: 0.3 + 0.66 * d + 0.18 * r, h: 0.03 + 0.07 * d + 0.6 * s ** 16 + 0.35 * rs ** 10 }),
}

function render() {
  const names = Object.keys(FINISHES)
  const cover = new Float64Array(SIZE * SIZE)
  const sums = Object.fromEntries(names.map((n) => [n, { k: new Float64Array(SIZE * SIZE), h: new Float64Array(SIZE * SIZE) }]))
  const depth = new Float64Array(N)
  const angle = new Float64Array(N)

  for (let row = 0; row < N; row++) {
    const y = 1 - (2 * (row + 0.5)) / N
    const t = y / HEIGHT + 0.5
    if (t < 0 || t > 1) continue
    // Seen side-on, each row is one horizontal slice: keep the outline point nearest the viewer per column.
    depth.fill(-Infinity)
    let prev = point(0, t).p
    for (let i = 1; i <= STEPS; i++) {
      const th = (i / STEPS) * 2 * Math.PI
      const cur = point(th, t).p
      const a = ((prev[0] + 1) / 2) * N - 0.5
      const b = ((cur[0] + 1) / 2) * N - 0.5
      for (let c = Math.max(0, Math.ceil(Math.min(a, b))); c <= Math.min(N - 1, Math.floor(Math.max(a, b))); c++) {
        const f = a === b ? 0 : (c - a) / (b - a)
        const z = mix(prev[2], cur[2], f)
        if (z > depth[c]) {
          depth[c] = z
          angle[c] = th - ((1 - f) / STEPS) * 2 * Math.PI
        }
      }
      prev = cur
    }
    for (let c = 0; c < N; c++) {
      if (depth[c] === -Infinity) continue
      const th = angle[c]
      const e = 0.004
      const [p1, p2, q1, q2] = [point(th - e, t).p, point(th + e, t).p, point(th, t - e).p, point(th, t + e).p]
      const du = [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]]
      const dv = [q2[0] - q1[0], q2[1] - q1[1], q2[2] - q1[2]]
      let n = norm([dv[1] * du[2] - dv[2] * du[1], dv[2] * du[0] - dv[0] * du[2], dv[0] * du[1] - dv[1] * du[0]])
      if (n[2] < 0) n = n.map((x) => -x)
      const ao = mix(0.6, 1, point(th, t).groove) * mix(0.75, 1, clamp(t * 2.5))
      const args = [
        clamp(dot(n, KEY)) * ao,
        clamp(dot(n, RIM)) * ao,
        clamp(dot(n, HALF)) * ao,
        clamp(dot(n, RIM_HALF)) * ao,
      ]
      const px = Math.floor(row / SS) * SIZE + Math.floor(c / SS)
      cover[px]++
      for (const name of names) {
        const { k, h } = FINISHES[name](...args)
        sums[name].k[px] += clamp(k)
        sums[name].h[px] += h
      }
    }
  }

  const mask = Buffer.alloc(SIZE * SIZE * 2)
  for (let i = 0; i < cover.length; i++) {
    mask[i * 2] = 255
    mask[i * 2 + 1] = Math.round((255 * cover[i]) / (SS * SS))
  }
  const images = { mask }
  for (const name of names) {
    const buf = Buffer.alloc(SIZE * SIZE * 2)
    for (let i = 0; i < cover.length; i++) {
      if (!cover[i]) continue
      const k = sums[name].k[i] / cover[i]
      const h = sums[name].h[i] / cover[i]
      const alpha = clamp(Math.max(1 - k, h)) // color * (1 - alpha) + gray * alpha = color * k + h
      buf[i * 2] = Math.round(255 * clamp(h / alpha))
      buf[i * 2 + 1] = Math.round(255 * alpha)
    }
    images[name] = bleed(buf)
  }
  return images
}

/** Extend the shading a few pixels past the silhouette, so scaling it down doesn't leave a bright outline. */
function bleed(buf) {
  for (let pass = 0; pass < 6; pass++) {
    const src = Buffer.from(buf)
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const i = (y * SIZE + x) * 2
        if (src[i + 1]) continue
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const [nx, ny] = [x + dx, y + dy]
          if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue
          const j = (ny * SIZE + nx) * 2
          if (!src[j + 1]) continue
          buf[i] = src[j]
          buf[i + 1] = src[j + 1]
          break
        }
      }
    }
  }
  return buf
}

/** Minimal 8-bit gray + alpha PNG. */
function png(pixels) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(SIZE, 0)
  head.writeUInt32BE(SIZE, 4)
  head.set([8, 4, 0, 0, 0], 8)
  const stride = SIZE * 2
  const raw = Buffer.alloc((stride + 1) * SIZE)
  for (let y = 0; y < SIZE; y++) {
    raw[y * (stride + 1)] = 1 // "sub" filter: compresses smooth shading well
    for (let x = 0; x < stride; x++) {
      raw[y * (stride + 1) + 1 + x] = pixels[y * stride + x] - (x < 2 ? 0 : pixels[y * stride + x - 2])
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

mkdirSync(OUT, { recursive: true })
for (const [name, pixels] of Object.entries(render())) writeFileSync(path.join(OUT, `${name}.png`), png(pixels))
