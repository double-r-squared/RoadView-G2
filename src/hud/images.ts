// Turns camera frames into greyscale PNGs for the glasses.

import type { PictureLook } from '../types'

// Size of a camera's picture.
export interface PictureSize {
  width: number
  height: number
}

// The preview, with the previous and next camera above and below it.
export interface WheelSize extends PictureSize {
  strip: number // height of the previous and next one
  images: 1 | 2 | 3 // 1: all together, 2: the open and next one together
  joined: number // height of the image with the open camera
  openY: number // where the open camera starts in it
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
const FADE_BRIGHTNESS = 0.45 // next to the open camera; fades to black at the edge

export function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas unavailable')
  return [canvas, ctx]
}

export async function toPNG(canvas: HTMLCanvasElement): Promise<number[]> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
  if (!blob) throw new Error('Image encoding failed')
  return Array.from(new Uint8Array(await blob.arrayBuffer()))
}

// Fills the frame without stretching, so every camera looks the same. WSDOT
// prints the time along the bottom, so a taller picture loses its top. An
// upright one would lose too much there and is cropped around its middle.
export function placement(sw: number, sh: number, dw: number, dh: number) {
  const scale = Math.max(dw / sw, dh / sh)
  const w = sw * scale
  const h = sh * scale
  return { x: (dw - w) / 2, y: sw > sh ? dh - h : (dh - h) / 2, w, h }
}

// Sharpens in place against the average of each pixel's neighborhood.
function sharpen(grey: Float32Array, width: number, amount: number): void {
  const source = grey.slice()
  const height = source.length / width
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      let sum = 0
      for (let dy = -width; dy <= width; dy += width) sum += source[i + dy - 1] + source[i + dy] + source[i + dy + 1]
      grey[i] = Math.min(255, Math.max(0, source[i] + amount * (source[i] - sum / 9)))
    }
  }
}

// Greyscale matched to the display's 16 levels. The default look is a mild
// contrast stretch with light ordered dithering.
export function toDisplayGrey(data: Uint8ClampedArray, width: number, look: PictureLook, dim: (y: number) => number): void {
  const grey = new Float32Array(data.length / 4)
  for (let p = 0; p < grey.length; p++) grey[p] = Math.round(0.4 * data[p * 4] + 0.5 * data[p * 4 + 1] + 0.1 * data[p * 4 + 2])
  if (look.sharpness) sharpen(grey, width, look.sharpness / 40)
  const histogram = new Uint32Array(256)
  for (const value of grey) histogram[Math.round(value)]++
  const percentile = (part: number) => {
    let seen = 0
    for (let v = 0; v < 256; v++) {
      seen += histogram[v]
      if (seen >= grey.length * part) return v
    }
    return 255
  }
  const low = percentile(0.02)
  const range = Math.max(32, percentile(0.98) - low)
  const stretch = 0.55 * Math.min(1, look.contrast / 50)
  const steepness = 1 + Math.max(0, look.contrast - 50) / 40 // above the middle
  const gamma = 2 ** ((50 - look.brightness) / 40)
  const clip = (value: number) => Math.min(255, Math.max(0, value))
  for (let p = 0; p < grey.length; p++) {
    const stretched = clip(((grey[p] - low) / range) * 255)
    const mixed = clip(((1 - stretch) * grey[p] + stretch * stretched - 128) * steepness + 128)
    const toned = 255 * (mixed / 255) ** gamma * dim(Math.floor(p / width))
    const threshold = (BAYER[Math.floor(p / width) & 3][(p % width) & 3] + 0.5) / 16 - 0.5
    const level = Math.round((toned + threshold * GREY_STEP * DITHER) / GREY_STEP)
    const i = p * 4
    data[i] = data[i + 1] = data[i + 2] = Math.min(15, Math.max(0, level)) * GREY_STEP
    data[i + 3] = 255
  }
}

type Source = ImageBitmap | HTMLImageElement

function renderPicture(source: Source, width: number, height: number, look: PictureLook, dim = (_y: number) => 1): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(width, height)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = 'high'
  const { x, y, w, h } = placement(source.width, source.height, width, height)
  ctx.drawImage(source, x, y, w, h)
  const pixels = ctx.getImageData(0, 0, width, height)
  toDisplayGrey(pixels.data, width, look, dim)
  ctx.putImageData(pixels, 0, 0)
  ctx.globalCompositeOperation = 'destination-in'
  ctx.beginPath()
  ctx.roundRect(0, 0, width, height, CORNER_RADIUS)
  ctx.fill()
  ctx.globalCompositeOperation = 'destination-over'
  ctx.fillRect(0, 0, width, height)
  return canvas
}

// Brightness of the previous and next camera, from the display's edge (part 0) to
// the open camera (1). Fade 0 is even, 50 a straight line to black, and above that
// the black reaches further in.
export function edgeBrightness(part: number, fade: number): number {
  return FADE_BRIGHTNESS * part ** ((fade / 50) ** 1.6)
}

// In the order open, previous, next.
interface Wheel {
  parts: HTMLCanvasElement[]
  pngs: number[][]
}

// The three ways a camera appears in the preview wheel: in full, and as the
// previous one (its lower end) and the next one (its upper end), which are
// dimmed and fade to black away from the open camera.
export async function renderWheel(source: Source, size: WheelSize, look: PictureLook): Promise<Wheel> {
  const { width, height, strip: stripHeight } = size
  const strip = (top: number, slope: (part: number) => number) => {
    const dim = renderPicture(source, width, height, look, (y) => {
      const part = Math.min(1, Math.max(0, (y - top) / (stripHeight - 1)))
      return edgeBrightness(slope(part), look.fade)
    })
    const [canvas, ctx] = makeCanvas(width, stripHeight)
    ctx.drawImage(dim, 0, -top)
    return canvas
  }
  const parts = [renderPicture(source, width, height, look), strip(height - stripHeight, (part) => part), strip(0, (part) => 1 - part)]
  return { parts, pngs: await Promise.all(parts.map(toPNG)) }
}

// Puts the open camera and its neighbors in one image, so that they change
// together with a single transfer. A missing one stays black.
export function joinWheel(above: HTMLCanvasElement | undefined, open: HTMLCanvasElement | undefined, below: HTMLCanvasElement | undefined, size: WheelSize): Promise<number[]> {
  const { width, strip, joined, openY } = size
  const [canvas, ctx] = makeCanvas(width, joined)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, joined)
  if (above) ctx.drawImage(above, 0, 0)
  if (open) ctx.drawImage(open, 0, openY)
  if (below) ctx.drawImage(below, 0, joined - strip)
  return toPNG(canvas)
}

// A place in the picture that is sent as an image of its own.
export interface Tile { x: number; y: number; w: number; h: number }

export function renderTiles(source: Source, { width, height }: PictureSize, tiles: Tile[], look: PictureLook): Promise<number[][]> {
  const picture = renderPicture(source, width, height, look)
  return Promise.all(tiles.map(({ x, y, w, h }) => {
    const [canvas, ctx] = makeCanvas(w, h)
    ctx.drawImage(picture, -x, -y)
    return toPNG(canvas)
  }))
}

export function renderWhole(source: Source, { width, height }: PictureSize, look: PictureLook): Promise<number[]> {
  return toPNG(renderPicture(source, width, height, look))
}

// Draws an icon in the top left of an image container.
export async function renderIcon(svg: string, size: number, container: number): Promise<number[]> {
  const image = new Image()
  image.src = `data:image/svg+xml,${encodeURIComponent(
    svg.replace('currentColor', '#fff').replace('shape-rendering="crispEdges"', ''))}`
  await image.decode()
  const [canvas, ctx] = makeCanvas(container, container)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, container, container)
  ctx.drawImage(image, 0, 0, size, size)
  return toPNG(canvas)
}

const blanks = new Map<string, Promise<number[]>>()

// Fully transparent picture, used to clear an image container.
export function blankPicture(width: number, height: number): Promise<number[]> {
  const key = `${width}x${height}`
  let blank = blanks.get(key)
  if (!blank) {
    blank = toPNG(makeCanvas(width, height)[0])
    blanks.set(key, blank)
  }
  return blank
}
