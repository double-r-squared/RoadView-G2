import { LAYERS, layerCameras } from './arcgis'
import { CALTRANS_URLS, caltransCameras, fillMileposts, isOfflineCard } from './caltrans'
import { CAMERAS_URL } from './conditions'
import { log } from './debug'
import { makeCanvas } from './hud/images'
import { NEW_MEXICO_URL, newMexicoCameras, type NewMexicoCamera } from './new-mexico'
import { STATES, type StateID } from './states'
import { errorText, groupByRoad, type CameraEntry, type Road } from './types'

// WSDOT sends no CORS headers, and pictures need them too, so every request goes through a proxy: the Vite
// dev server in development, the Cloudflare Worker (worker/) in production.
const PROXY = import.meta.env.DEV
  ? '/proxy?url='
  : 'https://roadview-proxy.roadview.workers.dev/proxy?url='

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
  constructor(readonly own: boolean) { // the user's code was refused, or Road View's
    super(own ? 'WSDOT did not accept this access code' : 'WSDOT needs your own access code')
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

// Road View's own code first, which the proxy adds. The user's code is only sent when
// that one is refused, or to check a code they just typed.
export async function getJSON(url: string, ownCode: string, check = false): Promise<unknown[]> {
  const refused = (r: Response) => r.status === 400 || r.status === 401
  const own = () => get(`${url}?AccessCode=${encodeURIComponent(ownCode)}`)
  let res = await (check ? own() : get(url))
  if (!check && ownCode && refused(res)) res = await own()
  if (refused(res)) throw new AccessCodeError(!!ownCode)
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
  return byMilepost(districts.flatMap((d) => (d.status === 'fulfilled' ? d.value : [])))
}

const byMilepost = (cameras: CameraEntry[]) =>
  fillMileposts(cameras).sort((a, b) => (a.milepost ?? 0) - (b.milepost ?? 0))

async function fetchLayer(state: keyof typeof LAYERS): Promise<CameraEntry[]> {
  const { agency } = STATES[state]
  const res = await get(LAYERS[state].url)
  if (!res.ok) throw new Error(`${agency} returned ${res.status}`)
  const { features } = await res.json().catch(() => ({})) as { features?: { attributes: Record<string, string | number | null> }[] }
  if (!features?.length) throw new Error(`Unexpected response from ${agency}`)
  return byMilepost(layerCameras(state, features.map((f) => f.attributes)))
}

async function fetchNewMexico(): Promise<CameraEntry[]> {
  const res = await get(NEW_MEXICO_URL)
  if (!res.ok) throw new Error(`NMDOT returned ${res.status}`)
  const { cameraInfo } = await res.json().catch(() => ({})) as { cameraInfo?: NewMexicoCamera[] }
  if (!cameraInfo?.length) throw new Error('Unexpected response from NMDOT')
  return newMexicoCameras(cameraInfo)
}

export async function fetchRoads(state: StateID, ownCode: string, checkCode = false): Promise<Road[]> {
  log(`[api] Fetching camera list (${state})`)
  const cameras = state === 'CA' ? await fetchCaltrans()
    : state === 'WA' ? wsdotCameras((await getJSON(CAMERAS_URL, ownCode, checkCode)) as WSDOTCamera[])
    : state === 'NM' ? await fetchNewMexico()
    : await fetchLayer(state)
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
const offline = new Map<string, number>() // cameras without a picture, and when

function setOffline(imageURL: string): never {
  offline.set(imageURL, Date.now())
  throw new Error(OFFLINE)
}

// What Illinois ("Snapshots Unavailable") and New Mexico (the 511 logo) send for a camera
// without a picture: always the same files, known by their size.
const CARDS: Record<string, number[]> = {
  'cctv.travelmidwest.com': [8325, 7983],
  'www.lakecountypassage.com': [8325, 7983],
  'ss.nmroads.com': [86591],
}
const isCard = (imageURL: string, bytes: number) => CARDS[new URL(imageURL).hostname]?.includes(bytes)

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
  if (isOfflineCard(ctx.getImageData(0, 0, canvas.width, canvas.height).data)) setOffline(imageURL)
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
    if (res.status === 404) setOffline(imageURL)
    if (!res.ok) throw new Error(`Image unavailable (${res.status})`)
    const blob = await res.blob()
    if (isCard(imageURL, blob.size)) setOffline(imageURL)
    const image = await decode(blob).catch(() => {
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
