// Renders the twisted vase used by <FilamentVase> as color-neutral images, so the browser can tint it
// with any filament color. Run by hand after changing the shape or lighting: node scripts/render-vase.mjs
//
// mask.png        white + alpha: the silhouette
// texture-*.png   gray + alpha, drawn over the shading: specks, fibers or grain that wrap around the shape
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

/** Repeatable random numbers in 0..1 for a grid cell. */
function rand(x, y, n) {
  let h = Math.imul(x + 1013, 374761393) ^ Math.imul(y + 2027, 668265263) ^ Math.imul(n + 31, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = Math.imul(h ^ (h >>> 16), 2246822519)
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32
}

/** Smooth random waves, 0..1. */
function noise(x, y, seed) {
  const [i, j] = [Math.floor(x), Math.floor(y)]
  const [f, g] = [smooth(x - i), smooth(y - j)]
  return mix(mix(rand(i, j, seed), rand(i + 1, j, seed), f), mix(rand(i, j + 1, seed), rand(i + 1, j + 1, seed), f), g)
}

/** Calls draw(dx, dy, random) for the randomly placed marks near a point; returns the strongest [gray, alpha]. */
function scatter(x, y, cell, seed, draw) {
  const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)]
  let best = [0, 0]
  for (let a = i - 1; a <= i + 1; a++) {
    for (let b = j - 1; b <= j + 1; b++) {
      const rnd = (n) => rand(a, b, seed + n)
      const hit = draw(x - (a + rnd(0)) * cell, y - (b + rnd(1)) * cell, rnd)
      if (hit[1] > best[1]) best = hit
    }
  }
  return best
}

/** Short strand in a random direction: 1 on its center line, 0 outside. */
function strand(dx, dy, turn, length, width) {
  const [c, s] = [Math.cos(turn), Math.sin(turn)]
  const along = Math.max(0, Math.abs(dx * c + dy * s) - length / 2)
  return clamp(1.5 - Math.hypot(along, dy * c - dx * s) / width)
}

// Position on the surface (x around, y up) and how brightly it's lit -> [gray 0..1, alpha]
const TEXTURES = {
  // chopped fibers: mostly pale glints, some dark strands so they show on light colors too
  fiber: (x, y, lit) => {
    const layer = (cell, seed) =>
      scatter(x, y, cell, seed, (dx, dy, rnd) => {
        if (rnd(6) > 0.6) return [0, 0]
        const on = strand(dx, dy, rnd(2) * Math.PI, mix(0.07, 0.17, rnd(3)), 0.011)
        return rnd(4) < 0.62 ? [0.95, on * mix(0.15, 0.55, rnd(5)) * mix(0.35, 1, lit)] : [0.05, on * mix(0.2, 0.5, rnd(5))]
      })
    const [a, b] = [layer(0.1, 100), layer(0.13, 200)]
    return a[1] > b[1] ? a : b
  },
  // stone: uneven dark flecks of mixed size with a few pale ones
  marble: (x, y, lit) => {
    const wobble = 0.75 + 0.5 * noise(x * 28, y * 28, 7)
    const layer = (cell, seed, min, max, share) =>
      scatter(x, y, cell, seed, (dx, dy, rnd) => {
        if (rnd(2) > share) return [0, 0]
        const radius = mix(min, max, rnd(3) ** 2) * wobble
        const on = clamp((radius - Math.hypot(dx, dy * mix(0.8, 1.4, rnd(4)))) / 0.008 + 0.5)
        return rnd(5) < 0.78 ? [mix(0.08, 0.3, rnd(6)), on * mix(0.5, 0.85, rnd(7))] : [0.95, on * 0.55 * mix(0.4, 1, lit)]
      })
    const [a, b] = [layer(0.17, 300, 0.022, 0.06, 0.75), layer(0.075, 400, 0.008, 0.02, 0.6)]
    return a[1] > b[1] ? a : b
  },
  // glitter: small flakes, a few catching the light with a soft halo
  sparkle: (x, y, lit) =>
    scatter(x, y, 0.085, 500, (dx, dy, rnd) => {
      const bright = rnd(2) ** 3
      const d = Math.hypot(dx, dy) / mix(0.01, 0.024, bright)
      return [1, Math.max(clamp(1.6 - d), bright * 0.45 * clamp(1 - d / 3)) * mix(0.3, 1, bright) * mix(0.35, 1, lit)]
    }),
  // grain: long wavy streaks running with the printed layers
  wood: (x, y) => {
    const bend = y + 0.1 * noise(x * 1.3, y * 1.5, 11) + 0.05 * x
    const rings = 0.5 + 0.5 * Math.sin(bend * 46 + 5 * noise(x * 1.1, y * 3, 12))
    const pores = noise(x * 5, bend * 60, 13)
    return [0.06, 0.34 * rings ** 3 + 0.3 * clamp((pores - 0.62) * 4)]
  },
}

function render() {
  const names = Object.keys(FINISHES)
  const cover = new Float64Array(SIZE * SIZE)
  const sums = Object.fromEntries(names.map((n) => [n, { k: new Float64Array(SIZE * SIZE), h: new Float64Array(SIZE * SIZE) }]))
  const textures = Object.fromEntries(Object.keys(TEXTURES).map((n) => [n, { g: new Float64Array(SIZE * SIZE), a: new Float64Array(SIZE * SIZE) }]))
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
      const around = th > Math.PI ? th - 2 * Math.PI : th
      for (const [name, sum] of Object.entries(textures)) {
        const [g, a] = TEXTURES[name](0.9 * (around - TWIST * t * 0.5), y, args[0])
        sum.g[px] += g * a
        sum.a[px] += a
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
  for (const [name, { g, a }] of Object.entries(textures)) {
    const buf = Buffer.alloc(SIZE * SIZE * 2)
    for (let i = 0; i < cover.length; i++) {
      if (!a[i]) continue
      buf[i * 2] = Math.round(255 * (g[i] / a[i]))
      buf[i * 2 + 1] = Math.round((255 * a[i]) / cover[i])
    }
    images[`texture-${name}`] = buf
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
