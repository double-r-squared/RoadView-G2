// Content of the Dashboard widget (public/widget). The Even app requests it with
// the favorites that the phone app saved, so nothing is stored here.
import { measureTextWrap } from '@evenrealities/pretext'
import { CONDITION_URLS, SOUTHERNMOST, conditionsFor, type ConditionData, type Conditions } from '../../src/conditions'
import { WIDGET_CAMERAS, type WidgetCamera } from '../../src/widget'
import type { ConvertPicture } from './picture'
import { fetchAllowed } from './upstream'

export interface WidgetEnv {
  WSDOT_CODE?: string // secret; without it the widget has no conditions and the app asks for a code
  convert?: ConvertPicture // set by main.ts
}

export interface WidgetContent {
  name1: string // above the first picture
  name2: string
  text1: string // small view, beside the picture: traffic, temperature and number of alerts
  text2: string
  below: string // small view: the alert of a single camera, where the second one would be
  facts1: string // expanded view, beside the name: temperature and wind
  facts2: string
  wide1: string // expanded view, beside the picture: alerts, road and sky
  wide2: string
  only: string // the same for a single camera, down to the bottom
  img1: string // left half of the first picture
  img2: string
  img3: string
  img4: string
}

// Widths to fill. The boxes are 16 wider, as the glasses may wrap a little earlier.
const NAME_W = 320
const BESIDE_W = 148
const WIDE_W = 368
const BELOW_LINES = 4 // also beside a picture
const ONLY_LINES = 8
const MAX_BYTES = 512 // per text
const MAX_PICTURE_BYTES = 1_000_000
const TIMEOUT_MS = 8_000 // the Even app gives up after 15 seconds
export const FEED_TTL_S = 180
const PICTURE_TTL_S = 60

const EMPTY = 'Add favorites in Road View'

const text = (value: unknown, length: number) => (typeof value === 'string' ? value.slice(0, length) : '')

function parseCameras(raw: string): WidgetCamera[] {
  try {
    const list: unknown = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    return list.slice(0, WIDGET_CAMERAS).flatMap((c: Partial<WidgetCamera> | null) => {
      if (!c || typeof c !== 'object') return []
      const at = Array.isArray(c.at) && Number.isFinite(c.at[0]) && Number.isFinite(c.at[1]) ? c.at : undefined
      return [{ name: text(c.name, 60), road: text(c.road, 40), url: text(c.url, 500), at }]
    })
  } catch {
    return []
  }
}

// ─── Conditions ──────────────────────────────────────────────────────────────

// Kept between requests while Cloudflare keeps this Worker loaded, so most
// requests do not read WSDOT's lists again.
let feeds: ConditionData = { flow: [], alerts: [], weather: [], passes: [] }
let feedsAt = 0
let alertsKnown = false

async function loadFeeds(code: string | undefined): Promise<ConditionData> {
  if (!code || Date.now() - feedsAt < FEED_TTL_S * 1000) return feeds
  const next = { ...feeds }
  let failed = false
  await Promise.all((Object.keys(CONDITION_URLS) as (keyof ConditionData)[]).map(async (key) => {
    try {
      const response = await fetchAllowed(`${CONDITION_URLS[key]}?AccessCode=${encodeURIComponent(code)}`, cached(FEED_TTL_S))
      const list: unknown = await response.json()
      if (!response.ok || !Array.isArray(list)) throw new Error(`${response.status}`)
      next[key] = list as never
      if (key === 'alerts') alertsKnown = true
    } catch {
      next[key] = [] // old readings would look current
      failed = true
      if (key === 'alerts') alertsKnown = false
    }
  }))
  feeds = next
  feedsAt = failed ? 0 : Date.now()
  return next
}

// `cf` lets Cloudflare answer repeated requests from its cache.
function cached(seconds: number): RequestInit {
  return {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': seconds, '300-599': 0 } },
  } as RequestInit
}

// ─── Pictures ────────────────────────────────────────────────────────────────

// Both halves, or empty when the picture is unavailable, which clears the old one.
async function picture(url: string | undefined, convert: ConvertPicture | undefined): Promise<[string, string]> {
  if (!url || !convert) return ['', '']
  try {
    const response = await fetchAllowed(url, cached(PICTURE_TTL_S))
    if (!response.ok || Number(response.headers.get('Content-Length') ?? 0) > MAX_PICTURE_BYTES) return ['', '']
    const jpeg = new Uint8Array(await response.arrayBuffer())
    return (jpeg.length <= MAX_PICTURE_BYTES && convert(jpeg)) || ['', '']
  } catch {
    return ['', '']
  }
}

// ─── Text ────────────────────────────────────────────────────────────────────

function nearby(camera: WidgetCamera, all: ConditionData, now: number): Conditions | null {
  const [latitude, longitude, milepost] = camera.at ?? []
  // Traffic counts within half a mile. Dropping the rest of the long list first
  // saves processing.
  const data = { ...all, flow: all.flow.filter(({ FlowStationLocation: at }) =>
    Math.abs((at?.Latitude ?? 0) - (latitude ?? 0)) < 0.02 && Math.abs((at?.Longitude ?? 0) - (longitude ?? 0)) < 0.03) }
  return conditionsFor(
    { cameraID: 0, title: camera.name, imageURL: camera.url, road: camera.road, latitude, longitude, milepost }, data, now)
}

const count = (alerts: number) => (alerts ? `${alerts} alert${alerts === 1 ? '' : 's'}` : '')

const lineCount = (value: string, width: number) => measureTextWrap(value, width).lineCount

// Whole words, ending in "..." when it does not fit.
function shorten(value: string, lines: number, width: number): string {
  if (lineCount(value, width) <= lines) return value
  const words = value.split(' ')
  const cut = () => `${words.join(' ').replace(/[.,;:]+$/, '')}...`
  while (words.length > 1 && lineCount(cut(), width) > lines) words.pop()
  return cut()
}

// Divides alerts between two cameras so that as many different ones as possible
// are shown. Each keeps those that only it has. A shared one goes to the camera
// with fewer so far. A camera left with none shows the shared ones as well.
export function divideAlerts(first: string[], second: string[]): [string[], string[]] {
  const lists: [string[], string[]] = [first.filter((a) => !second.includes(a)), second.filter((a) => !first.includes(a))]
  for (const alert of first) if (second.includes(alert)) lists[lists[1].length < lists[0].length ? 1 : 0].push(alert)
  return [lists[0].length ? lists[0] : first, lists[1].length ? lists[1] : second]
}

// Alerts first, then the pass report, as far as they fit. A long alert leaves
// two lines for each one after it, so it cannot hide them.
export function details(near: Pick<Conditions, 'alerts' | 'road' | 'sky'> | null, noAlerts: string, lines: number): string {
  const blocks: string[] = []
  let left = lines
  const add = (block: string) => {
    if (new TextEncoder().encode([...blocks, block].join('\n')).length > MAX_BYTES) return
    blocks.push(block)
    left -= lineCount(block, WIDE_W)
  }
  let waiting = 0 // lines kept for the alerts that are still to come
  const least = (alert: string) => Math.min(2, lineCount(alert, WIDE_W))
  const alerts = (near?.alerts ?? []).filter((alert) => {
    if (waiting + least(alert) > lines) return false
    waiting += least(alert)
    return true
  })
  if (!near?.alerts.length && noAlerts) add(noAlerts)
  for (const alert of alerts) {
    waiting -= least(alert)
    add(shorten(alert, left - waiting, WIDE_W))
  }
  for (const fact of [...(near?.road ?? []), ...(near?.sky ?? [])]) if (left >= 1) add(shorten(fact, left, WIDE_W))
  return blocks.join('\n')
}

// WSDOT's lists say nothing about cameras in other states.
const covered = (camera: WidgetCamera) => (camera.at?.[0] ?? 90) >= SOUTHERNMOST

export async function widgetContent(raw: string, env: WidgetEnv, now = Date.now()): Promise<WidgetContent> {
  const cameras = parseCameras(raw)
  const [data, first, second] = await Promise.all([
    cameras.some(covered) ? loadFeeds(env.WSDOT_CODE) : feeds, picture(cameras[0]?.url, env.convert), picture(cameras[1]?.url, env.convert),
  ])
  const near = cameras.map((camera) => nearby(camera, data, now))
  const two = cameras.length > 1
  const noAlerts = (i: number) => (!cameras[i] || !covered(cameras[i]) ? '' : alertsKnown ? 'No alerts nearby' : 'Alerts unavailable')
  const name = (i: number) => (cameras[i] ? shorten(cameras[i].name, 1, NAME_W) : '')
  const facts = (...list: (string | undefined)[]) => list.filter(Boolean).join(' · ')
  const beside = (i: number) => {
    const alerts = near[i]?.alerts.length ?? 0
    // A single alert is written out below a single camera, so it is not counted.
    const lines = [...(near[i]?.traffic.slice(0, 2) ?? []), facts(near[i]?.temperature, two || alerts > 1 ? count(alerts) : '')].filter(Boolean)
    const sky = two ? undefined : near[i]?.sky[0]
    return [...lines, ...(sky ? [shorten(sky, BELOW_LINES - lines.length, BESIDE_W)] : [])].join('\n')
  }
  const divided = divideAlerts(near[0]?.alerts ?? [], near[1]?.alerts ?? [])
  const wide = (i: number) => {
    const known = near[i]
    return two ? details(known && { ...known, alerts: divided[i] }, noAlerts(i), BELOW_LINES) : ''
  }
  const nearest = near[0]?.alerts[0]
  const single = cameras.length === 1
  return {
    name1: name(0) || EMPTY,
    name2: name(1),
    text1: beside(0),
    text2: beside(1),
    below: !single ? '' : nearest ? shorten(`ALERT: ${nearest}`, BELOW_LINES, NAME_W) : noAlerts(0),
    facts1: facts(near[0]?.temperature, near[0]?.wind[0]),
    facts2: facts(near[1]?.temperature, near[1]?.wind[0]),
    wide1: wide(0),
    wide2: wide(1),
    only: single ? details(near[0], noAlerts(0), ONLY_LINES) : '',
    img1: first[0],
    img2: first[1],
    img3: second[0],
    img4: second[1],
  }
}
