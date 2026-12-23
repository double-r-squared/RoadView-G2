import { errorText, type CameraEntry, type Road } from './types'
import { log } from './debug'

// WSDOT sends no CORS headers, so every request goes through a proxy: the Vite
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

export function groupByRoad(raw: WSDOTCamera[]): Road[] {
  const roads = new Map<string, CameraEntry[]>()
  for (const cam of raw) {
    if (!cam.IsActive || !cam.ImageURL) continue
    const road = cam.CameraLocation?.RoadName?.trim() || 'Other'
    const list = roads.get(road) ?? []
    list.push({
      cameraID: cam.CameraID,
      title: cam.Title?.trim() || `Camera ${cam.CameraID}`,
      imageURL: cam.ImageURL,
      road,
      latitude: cam.CameraLocation?.Latitude ?? undefined,
      longitude: cam.CameraLocation?.Longitude ?? undefined,
      milepost: cam.CameraLocation?.MilePost ?? undefined,
    })
    roads.set(road, list)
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

export async function fetchRoads(accessCode: string): Promise<Road[]> {
  log('[api] Fetching camera list')
  const raw = await getJSON(CAMERAS_URL, accessCode)
  const roads = groupByRoad(raw as WSDOTCamera[])
  log(`[api] ${raw.length} cameras, ${roads.length} roads`)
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

const snapshots = new Map<string, Snapshot>()
const inFlight = new Map<string, Promise<Snapshot>>()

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

export async function fetchSnapshot(imageURL: string, fresh = false): Promise<Snapshot> {
  if (!fresh) {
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
