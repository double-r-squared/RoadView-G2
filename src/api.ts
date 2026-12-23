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
  CameraLocation?: { RoadName?: string | null } | null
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
    })
    roads.set(road, list)
  }
  return [...roads]
    .map(([name, cameras]) => ({ name, cameras }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
}

export async function fetchRoads(accessCode: string): Promise<Road[]> {
  log('[api] Fetching camera list')
  const res = await get(`${CAMERAS_URL}?AccessCode=${encodeURIComponent(accessCode)}`)
  if (res.status === 400 || res.status === 401) throw new AccessCodeError()
  if (!res.ok) throw new Error(`WSDOT returned ${res.status}`)
  const raw: unknown = await res.json().catch(() => null)
  if (!Array.isArray(raw)) throw new Error('Unexpected response from WSDOT')
  const roads = groupByRoad(raw as WSDOTCamera[])
  log(`[api] ${raw.length} cameras, ${roads.length} roads`)
  return roads
}

// ─── Camera images ───────────────────────────────────────────────────────────
// Decoded snapshots are cached briefly: long enough to scroll back and forth,
// short enough that a "live" camera is never badly out of date.

export interface Snapshot {
  image: ImageBitmap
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

async function loadImage(imageURL: string): Promise<ImageBitmap | null> {
  const res = await get(imageURL)
  if (!res.ok) throw new Error(`Image unavailable (${res.status})`)
  const blob = await res.blob()
  return createImageBitmap(blob).catch((err) => {
    log(`[image] Unreadable: ${blob.size} bytes, ${blob.type}, ${errorText(err)} ${imageURL}`)
    return null
  })
}

export async function fetchSnapshot(imageURL: string, fresh = false): Promise<Snapshot> {
  if (!fresh) {
    const hit = cachedSnapshot(imageURL)
    if (hit) return hit
  }
  const running = inFlight.get(imageURL)
  if (running) return running

  const request = (async () => {
    // A download is sometimes unreadable and fine a moment later, so try twice.
    const image = (await loadImage(imageURL)) ?? (await loadImage(imageURL))
    if (!image) throw new Error('Image could not be read')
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
