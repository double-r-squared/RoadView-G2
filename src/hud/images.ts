// Turns camera frames into greyscale PNG tiles for the glasses.

export interface TileGrid {
  cols: number
  rows: number
  width: number
  height: number
}

const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
]
const CORNER_RADIUS = 8
const GREY_STEP = 17 // 16 levels
const DITHER = 0.6

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas unavailable')
  return [canvas, ctx]
}

async function toPNG(canvas: HTMLCanvasElement): Promise<number[]> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
  if (!blob) throw new Error('Image encoding failed')
  return Array.from(new Uint8Array(await blob.arrayBuffer()))
}

// Crops slightly when the shapes nearly match, otherwise letterboxes. Never
// stretches.
export function placement(sw: number, sh: number, dw: number, dh: number) {
  const mismatch = (sw / sh) / (dw / dh)
  const cover = mismatch > 0.96 && mismatch < 1.04
  const scale = cover ? Math.max(dw / sw, dh / sh) : Math.min(dw / sw, dh / sh)
  const w = sw * scale
  const h = sh * scale
  return { x: (dw - w) / 2, y: (dh - h) / 2, w, h }
}

// Greyscale with a mild contrast stretch and light ordered dithering, matched
// to the display's 16 levels.
function toDisplayGrey(data: Uint8ClampedArray, width: number): void {
  const histogram = new Uint32Array(256)
  const pixels = data.length / 4
  for (let i = 0; i < data.length; i += 4) {
    const grey = Math.round(0.4 * data[i] + 0.5 * data[i + 1] + 0.1 * data[i + 2])
    data[i] = grey
    histogram[grey]++
  }
  const percentile = (p: number) => {
    let seen = 0
    for (let v = 0; v < 256; v++) {
      seen += histogram[v]
      if (seen >= pixels * p) return v
    }
    return 255
  }
  const low = percentile(0.02)
  const range = Math.max(32, percentile(0.98) - low)
  for (let i = 0; i < data.length; i += 4) {
    const p = i / 4
    const grey = data[i]
    const stretched = Math.min(255, Math.max(0, ((grey - low) / range) * 255))
    const mixed = 0.45 * grey + 0.55 * stretched
    const threshold = (BAYER[Math.floor(p / width) & 3][(p % width) & 3] + 0.5) / 16 - 0.5
    const level = Math.round((mixed + threshold * GREY_STEP * DITHER) / GREY_STEP)
    data[i] = data[i + 1] = data[i + 2] = Math.min(15, Math.max(0, level)) * GREY_STEP
    data[i + 3] = 255
  }
}

// Renders one image across a grid of tiles, in row order.
export async function renderTiles(source: ImageBitmap, grid: TileGrid): Promise<number[][]> {
  const width = grid.cols * grid.width
  const height = grid.rows * grid.height
  const [canvas, ctx] = makeCanvas(width, height)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = 'high'
  const { x, y, w, h } = placement(source.width, source.height, width, height)
  ctx.drawImage(source, x, y, w, h)
  const pixels = ctx.getImageData(0, 0, width, height)
  toDisplayGrey(pixels.data, width)
  ctx.putImageData(pixels, 0, 0)
  ctx.globalCompositeOperation = 'destination-in'
  ctx.beginPath()
  ctx.roundRect(0, 0, width, height, CORNER_RADIUS)
  ctx.fill()
  ctx.globalCompositeOperation = 'destination-over'
  ctx.fillRect(0, 0, width, height)

  const tiles: number[][] = []
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      const [tile, tctx] = makeCanvas(grid.width, grid.height)
      tctx.drawImage(canvas, -col * grid.width, -row * grid.height)
      tiles.push(await toPNG(tile))
    }
  }
  return tiles
}

const blanks = new Map<string, Promise<number[]>>()

// Fully transparent tile, used to clear an image container.
export function blankTile(width: number, height: number): Promise<number[]> {
  const key = `${width}x${height}`
  let blank = blanks.get(key)
  if (!blank) {
    blank = toPNG(makeCanvas(width, height)[0])
    blanks.set(key, blank)
  }
  return blank
}
