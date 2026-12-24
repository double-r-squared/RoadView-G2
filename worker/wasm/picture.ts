// Turns a camera's JPEG into the two halves of a widget picture, as PNG files.
// AssemblyScript, built into worker/src/picture.wasm by `npm run wasm`.
//
// It is this specialized to stay far below the processing time that Cloudflare's
// free plan allows: only brightness is decoded, and straight to 1/2, 1/4 or 1/8
// of the size when that is still large enough. Baseline JPEG only.

const OUT_W: i32 = 168 // both halves together, as in tools/widget-files.py
const OUT_H: i32 = 100
const HALF: i32 = OUT_W / 2
const MAX_SIDE: i32 = 8192

// ─── Memory ──────────────────────────────────────────────────────────────────

const quant = memory.data(4 * 64 * 4) // f32, in zigzag order
const lookup = memory.data(8 * 512 * 2) // 9 bits -> length << 8 | symbol; tables 0-3 DC, 4-7 AC
const maxCode = memory.data(8 * 18 * 4)
const valueOffset = memory.data(8 * 18 * 4)
const symbols = memory.data(8 * 256)
const basis = memory.data(8 * 8 * 4) // f32 [x][u] for the chosen block size
const block = memory.data(64 * 4) // f32, row by row
const half = memory.data(64 * 4)
const histogram = memory.data(256 * 4)
const levels = memory.data(256 * 2)
const crcTable = memory.data(256 * 4)
const scaled = memory.data(OUT_W * OUT_H)
const narrow = memory.data(OUT_W * 4) // one source row at the new width
const sums = memory.data(OUT_W * 4)
const files = memory.data(2 * 8192)
// prettier-ignore
const zigzag = memory.data<u8>([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63])
const bayer = memory.data<u8>([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5])

// Per component: id, h, v, quant table, dc table, ac table, dc value
const component = memory.data(4 * 7 * 4)
// @ts-ignore: decorator
@inline function part(c: i32, field: i32): i32 { return load<i32>(component + ((c * 7 + field) << 2)) }
// @ts-ignore: decorator
@inline function setPart(c: i32, field: i32, value: i32): void { store<i32>(component + ((c * 7 + field) << 2), value) }

function reserve(end: usize): void {
  const pages = <i32>((end + 0xffff) >> 16)
  if (pages > memory.size()) memory.grow(pages - memory.size())
}

// Where the caller writes the JPEG.
export function input(size: i32): usize {
  reserve(__heap_base + size + 16)
  return __heap_base
}

// ─── Bits ────────────────────────────────────────────────────────────────────

let at: usize = 0
let end: usize = 0
let bits: u64 = 0
let count: i32 = 0

function refill(): void {
  while (count <= 48) {
    let byte: u64 = 0
    if (at < end) {
      byte = load<u8>(at)
      if (byte == 0xff) {
        if (at + 1 < end && load<u8>(at + 1) == 0) at += 2
        else byte = 0 // a marker: zeros until the scan notices
      } else at++
    }
    bits |= byte << (56 - count)
    count += 8
  }
}

// @ts-ignore: decorator
@inline function drop(n: i32): void {
  bits <<= n
  count -= n
}

// The next symbol, or -1.
// @ts-ignore: decorator
@inline function symbol(table: i32): i32 {
  if (count < 32) refill()
  const hit = <i32>load<u16>(lookup + ((table * 512 + <i32>(bits >> 55)) << 1))
  if (hit) {
    drop(hit >> 8)
    return hit & 255
  }
  return longSymbol(table)
}

function longSymbol(table: i32): i32 {
  const code = <i32>(bits >> 48)
  for (let length = 10; length <= 16; length++) {
    const index = (table * 18 + length) << 2
    const value = code >> (16 - length)
    if (value <= load<i32>(maxCode + index)) {
      drop(length)
      return load<u8>(symbols + table * 256 + ((value + load<i32>(valueOffset + index)) & 255))
    }
  }
  return -1
}

// @ts-ignore: decorator
@inline function signed(size: i32): i32 {
  if (!size) return 0
  const value = <i32>(bits >> (64 - size))
  drop(size)
  return value < 1 << (size - 1) ? value - (1 << size) + 1 : value
}

// ─── JPEG ────────────────────────────────────────────────────────────────────

let width: i32 = 0
let height: i32 = 0
let components: i32 = 0
let interval: i32 = 0
let plane: usize = 0
let stride: i32 = 0
let size: i32 = 8 // pixels made of each 8x8 block, per side

// @ts-ignore: decorator
@inline function word(p: usize): i32 { return (<i32>load<u8>(p) << 8) | load<u8>(p + 1) }

function readQuant(p: usize, stop: usize): bool {
  while (p < stop) {
    const info = <i32>load<u8>(p++)
    const wide = info >> 4
    if ((info & 15) > 3 || p + (wide ? 128 : 64) > stop) return false
    const table = quant + ((info & 15) << 8)
    for (let i = 0; i < 64; i++) {
      store<f32>(table + (i << 2), <f32>(wide ? word(p) : <i32>load<u8>(p)))
      p += wide ? 2 : 1
    }
  }
  return true
}

function readHuffman(p: usize, stop: usize): bool {
  while (p < stop) {
    if (p + 17 > stop) return false
    const info = <i32>load<u8>(p)
    if ((info & 15) > 3 || info >> 4 > 1) return false
    const table = (info >> 4) * 4 + (info & 15)
    const counts = p
    p += 17
    let total = 0
    for (let i = 1; i <= 16; i++) total += load<u8>(counts + i)
    if (total > 256 || p + total > stop) return false
    memory.copy(symbols + table * 256, p, total)
    memory.fill(lookup + table * 1024, 0, 1024)
    let code = 0
    let index = 0
    for (let length = 1; length <= 16; length++) {
      const n = <i32>load<u8>(counts + length)
      if (code + n > 1 << length) return false
      store<i32>(valueOffset + ((table * 18 + length) << 2), index - code)
      if (length <= 9) {
        for (let i = 0; i < n; i++) {
          const entry = <u16>((length << 8) | load<u8>(p + index + i))
          const first = (code + i) << (9 - length)
          for (let k = 0; k < 1 << (9 - length); k++) store<u16>(lookup + ((table * 512 + first + k) << 1), entry)
        }
      }
      code += n
      index += n
      store<i32>(maxCode + ((table * 18 + length) << 2), n ? code - 1 : -1)
      code <<= 1
    }
    p += total
  }
  return true
}

function readFrame(p: usize, stop: usize): bool {
  if (p + 6 > stop || load<u8>(p) != 8) return false
  height = word(p + 1)
  width = word(p + 3)
  components = load<u8>(p + 5)
  if (!width || !height || width > MAX_SIDE || height > MAX_SIDE) return false
  if ((components != 1 && components != 3) || p + 6 + components * 3 > stop) return false
  for (let c = 0; c < components; c++) {
    const q = p + 6 + c * 3
    setPart(c, 0, load<u8>(q))
    setPart(c, 1, components == 1 ? 1 : load<u8>(q + 1) >> 4)
    setPart(c, 2, components == 1 ? 1 : load<u8>(q + 1) & 15)
    setPart(c, 3, load<u8>(q + 2) & 3)
    if (part(c, 1) < 1 || part(c, 1) > 4 || part(c, 2) < 1 || part(c, 2) > 4) return false
  }
  // Brightness is the first component, and never smaller than the colors.
  return components == 1 || (part(0, 1) >= max(part(1, 1), part(2, 1)) && part(0, 2) >= max(part(1, 2), part(2, 2)))
}

// Skips a block of color.
function skipBlock(c: i32): bool {
  let s = symbol(part(c, 4))
  if (s < 0 || s > 15) return false
  drop(s)
  const ac = 4 + part(c, 5)
  for (let k = 1; k < 64; k++) {
    s = symbol(ac)
    if (s < 0) return false
    if (s & 15) drop(s & 15)
    else if (s != 0xf0) break
    k += s >> 4
  }
  return true
}

function lightBlock(to: usize): bool {
  let s = symbol(part(0, 4))
  if (s < 0 || s > 15) return false
  const dc = part(0, 6) + signed(s)
  setPart(0, 6, dc)
  const table = quant + (part(0, 3) << 8)
  const ac = 4 + part(0, 5)
  let detail = false
  for (let k = 1; k < 64; k++) {
    s = symbol(ac)
    if (s < 0) return false
    const n = s & 15
    k += s >> 4
    if (!n) {
      if (s == 0xf0) continue
      break
    }
    const value = signed(n)
    if (k > 63) return false
    const place = <i32>load<u8>(zigzag + k)
    if ((place & 7) < size && place >> 3 < size) {
      if (!detail) memory.fill(block, 0, 256)
      detail = true
      store<f32>(block + (place << 2), <f32>value * load<f32>(table + (k << 2)))
    }
  }
  const flat = <f32>dc * load<f32>(table)
  if (!detail) {
    const value = clamp(flat / 8 + 128.5)
    for (let y = 0; y < size; y++) memory.fill(to + y * stride, value, size)
    return true
  }
  store<f32>(block, flat)
  if (size == 4) {
    for (let v = 0; v < 16 * 8; v += 32) row4(block + v, half + v)
    for (let x = 0; x < 4; x++) column4(half + (x << 2), to + x)
    return true
  }
  // Rows, then columns, of a size x size inverse DCT.
  for (let v = 0; v < size; v++) {
    for (let x = 0; x < size; x++) {
      let sum: f32 = 0
      for (let u = 0; u < size; u++) sum += load<f32>(block + ((v * 8 + u) << 2)) * load<f32>(basis + ((x * 8 + u) << 2))
      store<f32>(half + ((v * 8 + x) << 2), sum)
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum: f32 = 128.5
      for (let v = 0; v < size; v++) sum += load<f32>(half + ((v * 8 + x) << 2)) * load<f32>(basis + ((y * 8 + v) << 2))
      store<u8>(to + y * stride + x, clamp(sum))
    }
  }
  return true
}

// Four-point inverse DCT, the usual case: WSDOT's pictures are made at half size.
let r0: f32 = 0
let r1: f32 = 0
let r2: f32 = 0
let r3: f32 = 0
// @ts-ignore: decorator
@inline function dct4(from: usize, step: usize, bias: f32): void {
  const f0 = load<f32>(from) * 0.35355339 + bias
  const f1 = load<f32>(from + step)
  const f2 = load<f32>(from + 2 * step) * 0.35355339
  const f3 = load<f32>(from + 3 * step)
  const c: f32 = f1 * 0.46193977 + f3 * 0.19134172
  const d: f32 = f1 * 0.19134172 - f3 * 0.46193977
  r0 = f0 + f2 + c
  r1 = f0 - f2 + d
  r2 = f0 - f2 - d
  r3 = f0 + f2 - c
}

// @ts-ignore: decorator
@inline function row4(from: usize, to: usize): void {
  dct4(from, 4, 0)
  store<f32>(to, r0)
  store<f32>(to + 4, r1)
  store<f32>(to + 8, r2)
  store<f32>(to + 12, r3)
}

// @ts-ignore: decorator
@inline function column4(from: usize, to: usize): void {
  dct4(from, 32, 128.5)
  store<u8>(to, clamp(r0))
  store<u8>(to + stride, clamp(r1))
  store<u8>(to + 2 * stride, clamp(r2))
  store<u8>(to + 3 * stride, clamp(r3))
}

// @ts-ignore: decorator
@inline function clamp(value: f32): u8 { return <u8>max<f32>(0, min<f32>(255, value)) }

function readScan(p: usize, stop: usize): bool {
  if (!width || p >= stop || load<u8>(p) != components || p + 1 + components * 2 > stop) return false
  for (let c = 0; c < components; c++) {
    if (<i32>load<u8>(p + 1 + c * 2) != part(c, 0)) return false
    const tables = <i32>load<u8>(p + 2 + c * 2)
    setPart(c, 4, (tables >> 4) & 3)
    setPart(c, 5, tables & 3)
    setPart(c, 6, 0)
  }

  // The smallest blocks that still make at least the wanted size.
  const ratio = min(<f32>OUT_W / <f32>width, <f32>OUT_H / <f32>height)
  size = 8
  while (size > 1 && <f32>(size / 2) >= ratio * 8) size >>= 1
  for (let x = 0; x < size; x++) {
    for (let u = 0; u < size; u++) {
      const scale = u ? 0.5 : Math.SQRT1_2 / 2 // of an 8-point DCT, which keeps the brightness
      store<f32>(basis + ((x * 8 + u) << 2), <f32>(scale * Math.cos(((2 * x + 1) * u * Math.PI) / (2 * size))))
    }
  }

  const h = part(0, 1)
  const v = part(0, 2)
  const across = (width + 8 * h - 1) / (8 * h)
  const down = (height + 8 * v - 1) / (8 * v)
  stride = across * h * size
  plane = (end + 31) & ~15
  reserve(plane + stride * down * v * size)

  at = stop
  bits = 0
  count = 0
  let left = interval
  for (let my = 0; my < down; my++) {
    for (let mx = 0; mx < across; mx++) {
      if (interval && !left) {
        if (!restart()) return false
        left = interval
      }
      left--
      for (let y = 0; y < v; y++) {
        const row = plane + (my * v + y) * size * stride
        for (let x = 0; x < h; x++) if (!lightBlock(row + (mx * h + x) * size)) return false
      }
      for (let c = 1; c < components; c++) {
        for (let i = part(c, 1) * part(c, 2); i > 0; i--) if (!skipBlock(c)) return false
      }
    }
  }
  return true
}

function restart(): bool {
  while (at + 1 < end && !(load<u8>(at) == 0xff && (load<u8>(at + 1) & 0xf8) == 0xd0)) at++
  if (at + 1 >= end) return false
  at += 2
  bits = 0
  count = 0
  for (let c = 0; c < components; c++) setPart(c, 6, 0)
  return true
}

function decode(start: usize): bool {
  width = 0
  interval = 0
  if (word(start) != 0xffd8) return false
  let p = start + 2
  while (p + 4 <= end) {
    if (load<u8>(p) != 0xff) return false
    const marker = load<u8>(p + 1)
    if (marker == 0xff) {
      p++
      continue
    }
    const body = p + 4
    const next = p + 2 + word(p + 2)
    if (next < body || next > end) return false
    if (marker == 0xdb && !readQuant(body, next)) return false
    if (marker == 0xc4 && !readHuffman(body, next)) return false
    if (marker == 0xdd) interval = word(body)
    if (marker == 0xc0 || marker == 0xc1) {
      if (!readFrame(body, next)) return false
    } else if (marker > 0xc1 && marker < 0xd0 && marker != 0xc4) return false // progressive and others
    if (marker == 0xda) return readScan(body, next)
    p = next
  }
  return false
}

// ─── Size and tone ───────────────────────────────────────────────────────────

let outW: i32 = 0
let outH: i32 = 0

// Average of the area under each new pixel, in 1/256 of a pixel: each source row
// is made narrower first, then rows are added up.
function resize(): void {
  const ratio = min(<f64>OUT_W / width, <f64>OUT_H / height)
  outW = max(1, <i32>Math.round(width * ratio))
  outH = max(1, <i32>Math.round(height * ratio))
  const fy = (<f64>height * size * 32) / outH // 256 / 8
  const lastY = (height * size + 7) / 8 - 1
  let ready = -1
  let to = scaled
  for (let y = 0; y < outH; y++) {
    const top = <i32>(y * fy)
    const bottom = max(top + 1, <i32>((y + 1) * fy))
    memory.fill(sums, 0, outW << 2)
    for (let sy = top >> 8; sy << 8 < bottom; sy++) {
      const row = min(sy, lastY)
      if (row != ready) narrowRow(plane + row * stride)
      ready = row
      const weight = <f32>(min(bottom, (sy + 1) << 8) - max(top, sy << 8)) / <f32>(bottom - top)
      for (let x = 0; x < outW << 2; x += 4) store<f32>(sums + x, load<f32>(sums + x) + load<f32>(narrow + x) * weight)
    }
    for (let x = 0; x < outW; x++) store<u8>(to++, <u8>min<f32>(255, load<f32>(sums + (x << 2)) + 0.5))
  }
}

function narrowRow(line: usize): void {
  const step = <i32>((<f64>width * size * 32) / outW)
  const share: f32 = 1 / <f32>step
  const last = stride - 1
  let left = 0
  for (let x = 0; x < outW; x++) {
    const right = left + step
    let sum = 0
    for (let sx = left >> 8; sx << 8 < right; sx++)
      sum += (min(right, (sx + 1) << 8) - max(left, sx << 8)) * load<u8>(line + min(sx, last))
    store<f32>(narrow + (x << 2), <f32>sum * share)
    left = right
  }
}

function percentile(part: f64): i32 {
  const wanted = <f64>(outW * outH) * part
  let seen = 0
  for (let value = 0; value < 256; value++) {
    seen += load<i32>(histogram + (value << 2))
    if (seen >= wanted) return value
  }
  return 255
}

// To 16 levels, with the contrast stretch and dithering of the app's default look
// (toDisplayGrey in src/hud/images.ts).
function tone(): void {
  memory.fill(histogram, 0, 1024)
  for (let i = 0; i < outW * outH; i++) {
    const slot = histogram + (<usize>load<u8>(scaled + i) << 2)
    store<i32>(slot, load<i32>(slot) + 1)
  }
  const low = percentile(0.02)
  const range = max(32, percentile(0.98) - low)
  for (let value = 0; value < 256; value++) {
    const stretched = min(255.0, max(0.0, (<f64>(value - low) / range) * 255))
    store<u16>(levels + (value << 1), <u16>(((0.45 * value + 0.55 * stretched) / 17) * 256)) // 1/256 of a level
  }
  let p = scaled
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const rank = <f64>load<u8>(bayer + ((y & 3) << 2) + (x & 3))
      const shift = <i32>((((rank + 0.5) / 16 - 0.5) * 0.6 + 0.5) * 256)
      store<u8>(p, <u8>min(15, (<i32>load<u16>(levels + (<usize>load<u8>(p) << 1)) + shift) >> 8))
      p++
    }
  }
}

// ─── PNG ─────────────────────────────────────────────────────────────────────

function big(p: usize, value: u32): void { store<u32>(p, bswap(value)) }

// Finishes a chunk whose name and content are in place; returns where the next starts.
function chunk(p: usize, name: u32, length: i32): usize {
  if (!load<i32>(crcTable + 4)) {
    for (let n = 0; n < 256; n++) {
      let c: u32 = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >> 1) : c >> 1
      store<u32>(crcTable + (n << 2), c)
    }
  }
  big(p, length)
  big(p + 4, name)
  let crc: u32 = 0xffffffff
  const stop = p + 8 + length
  for (let q = p + 4; q < stop; q++) crc = load<u32>(crcTable + (((crc ^ load<u8>(q)) & 255) << 2)) ^ (crc >> 8)
  big(stop, ~crc)
  return stop + 4
}

// Four bits per pixel, not compressed: it is small. Returns the file's size.
function writePNG(file: usize, from: i32): i32 {
  store<u64>(file, 0x0a1a0a0d474e5089)
  let p = file + 8
  big(p + 8, HALF)
  big(p + 12, OUT_H)
  store<u32>(p + 16, 4) // bit depth, then greyscale, deflate, default filters
  store<u8>(p + 20, 0)
  p = chunk(p, 0x49484452, 13)

  const total = (HALF / 2 + 1) * OUT_H
  let q = p + 8
  store<u16>(q, 0x0178)
  store<u8>(q + 2, 1)
  store<u16>(q + 3, <u16>total)
  store<u16>(q + 5, <u16>~total)
  q += 7
  const left = (OUT_W - outW) / 2
  const top = (OUT_H - outH) / 2
  let a: u32 = 1
  let b: u32 = 0
  for (let y = 0; y < OUT_H; y++) {
    store<u8>(q++, 0)
    b += a
    const line = y >= top && y < top + outH ? scaled + (y - top) * outW : 0
    for (let x = from - left; x < from - left + HALF; x += 2) {
      let value: u32 = 0
      if (line) {
        if (x >= 0 && x < outW) value = <u32>load<u8>(line + x) << 4
        if (x + 1 >= 0 && x + 1 < outW) value |= load<u8>(line + x + 1)
      }
      store<u8>(q++, <u8>value)
      a += value
      b += a
    }
    a %= 65521
    b %= 65521
  }
  big(q, (b << 16) | a)
  p = chunk(p, 0x49444154, total + 11)
  return <i32>(chunk(p, 0x49454e44, 0) - file)
}

export const output: usize = files

// Converts the JPEG at input(). Both files are at output(), 8192 bytes apart, and
// have the returned size; 0 when the JPEG cannot be used.
export function convert(length: i32): i32 {
  const start = __heap_base
  if (length < 4) return 0
  end = start + length
  if (!decode(start)) return 0
  resize()
  tone()
  writePNG(files, 0)
  return writePNG(files + 8192, HALF)
}
