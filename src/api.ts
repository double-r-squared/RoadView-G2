import { CALTRANS_URLS, caltransCameras, fillMileposts, isOfflineCard } from './caltrans'
import { log } from './debug'
import { makeCanvas } from './hud/images'
import type { StateID } from './states'
import { errorText, type CameraEntry, type Road } from './types'

// WSDOT sends no CORS headers, and pictures need them too, so every request goes through a proxy: the Vite
// dev server in development, the Cloudflare Worker (worker/) in production.
const PROXY = import.meta.env.DEV
  ? '/proxy?url='
  : 'https://roadview-proxy.roadview.workers.dev/proxy?url='

const CAMERAS_URL =
  'https://wsdot.wa.gov/Traffic/api/HighwayCameras/HighwayCamerasREST.svc/GetCamerasAsJson'

const REQUEST_TIMEOUT_MS = 20_000

export function proxied(url: string): string {
  return PROXY + encodeURIComponent(url)
}

async function get(url: string): Promise<Response> {
  try {
    return await fetch(proxied(url), {
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError'
    throw new Error(timedOut ? 'Request timed out' : 'Network unavailable')
  }
}

// ─── Camera list ─────────────────────────────────────────────────────────────

export class AccessCodeError extends Error {
  constructor() {
    super('WSDOT did not accept this access code')
  }
}

interface WSDOTCamera {
  CameraID: number
  Title: string | null
  ImageURL: string | null
  IsActive: boolean
  CameraLocation?: {
    RoadName?: string | null
    Latitude?: number | null
    Longitude?: number | null
    MilePost?: number | null
  } | null
}

export function wsdotCameras(raw: WSDOTCamera[]): CameraEntry[] {
  return raw.flatMap((cam) => (!cam.IsActive || !cam.ImageURL ? [] : [{
    cameraID: cam.CameraID,
    title: cam.Title?.trim() || `Camera ${cam.CameraID}`,
    imageURL: cam.ImageURL,
    road: cam.CameraLocation?.RoadName?.trim() || 'Other',
    latitude: cam.CameraLocation?.Latitude ?? undefined,
    longitude: cam.CameraLocation?.Longitude ?? undefined,
    milepost: cam.CameraLocation?.MilePost ?? undefined,
  }]))
}

export function groupByRoad(cameras: CameraEntry[]): Road[] {
  const roads = new Map<string, CameraEntry[]>()
  for (const camera of cameras) {
    const list = roads.get(camera.road)
    if (list) list.push(camera)
    else roads.set(camera.road, [camera])
  }
  return [...roads]
    .map(([name, cameras]) => ({ name, cameras }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
}

export async function getJSON(url: string, accessCode: string): Promise<unknown[]> {
  const res = await get(`${url}?AccessCode=${encodeURIComponent(accessCode)}`)
  if (res.status === 400 || res.status === 401) throw new AccessCodeError()
  if (!res.ok) throw new Error(`WSDOT returned ${res.status}`)
  const raw: unknown = await res.json().catch(() => null)
  if (!Array.isArray(raw)) throw new Error('Unexpected response from WSDOT')
  return raw
}

// A district that fails is left out, unless they all do.
async function fetchCaltrans(): Promise<CameraEntry[]> {
  const districts = await Promise.allSettled(CALTRANS_URLS.map(async (url) => {
    const res = await get(url)
    if (!res.ok) throw new Error(`Caltrans returned ${res.status}`)
    return caltransCameras(await res.text())
  }))
  const failed = districts.filter((d) => d.status === 'rejected')
  for (const { reason } of failed) log(`[api] Caltrans district: ${errorText(reason)}`)
  if (failed.length === districts.length) throw failed[0].reason
  // By milepost, as one road runs through several districts.
  return fillMileposts(districts.flatMap((d) => (d.status === 'fulfilled' ? d.value : []))).sort((a, b) => (a.milepost ?? 0) - (b.milepost ?? 0))
}

export async function fetchRoads(state: StateID, accessCode: string): Promise<Road[]> {
  log(`[api] Fetching camera list (${state})`)
  const cameras = state === 'CA' ? await fetchCaltrans()
    : wsdotCameras((await getJSON(CAMERAS_URL, accessCode)) as WSDOTCamera[])
  const roads = groupByRoad(cameras)
  log(`[api] ${cameras.length} cameras, ${roads.length} roads`)
  return roads
}

// ─── Camera images ───────────────────────────────────────────────────────────
// Decoded snapshots are cached briefly: long enough to scroll back and forth,
// short enough that a "live" camera is never badly out of date.

export interface Snapshot {
  image: Picture
  fetchedAt: number
}

const IMAGE_TTL_MS = 60_000
const MAX_CACHED_IMAGES = 24
const OFFLINE = 'Camera is offline'

const snapshots = new Map<string, Snapshot>()
const inFlight = new Map<string, Promise<Snapshot>>()
const offline = new Map<string, number>() // Caltrans cameras without a picture, and when

export function cachedSnapshot(imageURL: string): Snapshot | null {
  const hit = snapshots.get(imageURL)
  return hit && Date.now() - hit.fetchedAt < IMAGE_TTL_MS ? hit : null
}

type Picture = ImageBitmap | HTMLImageElement

// Right after launch, WebKit sometimes refuses to decode a complete JPEG with
// createImageBitmap. An <img> element decodes it another way.
async function decode(blob: Blob): Promise<Picture> {
  try {
    return await createImageBitmap(blob)
  } catch (err) {
    log(`[image] Decoding again as <img>: ${blob.size} bytes, ${blob.type}, ${errorText(err)}`)
    const url = URL.createObjectURL(blob)
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      return image
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

function checkOffline(imageURL: string, image: Picture): void {
  if (!imageURL.startsWith('https://cwwp2.dot.ca.gov/')) return
  const [canvas, ctx] = makeCanvas(64, 52)
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  if (!isOfflineCard(ctx.getImageData(0, 0, canvas.width, canvas.height).data)) return
  offline.set(imageURL, Date.now())
  throw new Error(OFFLINE)
}

export async function fetchSnapshot(imageURL: string, fresh = false): Promise<Snapshot> {
  if (!fresh) {
    if (Date.now() - (offline.get(imageURL) ?? 0) < IMAGE_TTL_MS) throw new Error(OFFLINE)
    const hit = cachedSnapshot(imageURL)
    if (hit) return hit
  }
  const running = inFlight.get(imageURL)
  if (running) return running

  const request = (async () => {
    const res = await get(imageURL)
    if (!res.ok) throw new Error(`Image unavailable (${res.status})`)
    const image = await decode(await res.blob()).catch(() => {
      throw new Error('Image could not be read')
    })
    checkOffline(imageURL, image)
    const snapshot = { image, fetchedAt: Date.now() }
    snapshots.delete(imageURL)
    snapshots.set(imageURL, snapshot)
    if (snapshots.size > MAX_CACHED_IMAGES) snapshots.delete(snapshots.keys().next().value!)
    log(`[image] ${image.width}x${image.height} ${imageURL}`)
    return snapshot
  })().finally(() => inFlight.delete(imageURL))

  inFlight.set(imageURL, request)
  return request
}
