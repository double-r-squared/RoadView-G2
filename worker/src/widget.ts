// Content of the Dashboard widget (public/widget). The Even app requests it with
// the favorites that the phone app saved, so nothing is stored here.
import { measureTextWrap } from '@evenrealities/pretext'
import { CONDITION_URLS, conditionsFor, type ConditionData, type Conditions } from '../../src/conditions'
import { WIDGET_CAMERAS, type WidgetCamera } from '../../src/widget'
import type { ConvertPicture } from './picture'
import { fetchAllowed } from './upstream'

export interface WidgetEnv {
  WSDOT_CODE?: string // secret; without it the widget has pictures but no conditions
  convert?: ConvertPicture // set by main.ts
}

export interface WidgetContent {
  title: string
  text1: string // beside the first picture
  text2: string
  wide1: string // the same in the expanded view, which has the alerts instead of their number
  wide2: string
  below: string // the alert of a single camera, where the second one would be
  alerts: string // written out in the expanded view
  img1: string // left half of the first picture
  img2: string
  img3: string
  img4: string
}

const NAME_W = 156
const WIDE_NAME_W = 144
const BELOW_W = 320
const BELOW_LINES = 4
const ALERTS_W = 210 // the box is 226 wide; the glasses may wrap a little earlier
const ALERTS_LINES = 10
const MAX_ALERTS_BYTES = 512 // per text
const MAX_PICTURE_BYTES = 1_000_000
const TIMEOUT_MS = 8_000 // the Even app gives up after 15 seconds
const FEED_TTL_S = 180
const PICTURE_TTL_S = 60

const EMPTY = 'No favorites yet.\nAdd one in\nRoad View.'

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

// Beside a picture, in four lines: name (more lines when there is room), up to
// two directions, then temperature and number of alerts.
function cameraText(camera: WidgetCamera, near: Conditions | null, alerts: string, width: number): string {
  const facts = [...(near?.traffic.slice(0, 2) ?? []), [near?.temperature, alerts].filter(Boolean).join(' · ')].filter(Boolean)
  return [shorten(camera.name, 4 - facts.length, width), ...facts].join('\n')
}

const lineCount = (value: string, width = ALERTS_W) => measureTextWrap(value, width).lineCount

// Whole words, ending in "..." when it does not fit.
function shorten(value: string, lines: number, width = ALERTS_W): string {
  if (lineCount(value, width) <= lines) return value
  const words = value.split(' ')
  const cut = () => `${words.join(' ').replace(/[.,;:]+$/, '')}...`
  while (words.length > 1 && lineCount(cut(), width) > lines) words.pop()
  return cut()
}

// The nearest alert of each camera first, then their other ones. Alerts that
// both cameras share appear once.
export function alertText(cameras: readonly { road: string; alerts: readonly string[] }[]): string {
  const byText = new Map<string, string>()
  const most = Math.max(0, ...cameras.map((c) => c.alerts.length))
  for (let i = 0; i < most; i++) {
    for (const { road, alerts } of cameras) if (alerts[i] && !byText.has(alerts[i])) byText.set(alerts[i], road)
  }
  let left = ALERTS_LINES
  const blocks: string[] = []
  const list = [...byText]
  for (const [i, [alert, road]] of list.entries()) {
    if (left < 3) break
    // Leave room for the second alert: its heading and up to three lines.
    const reserve = i === 0 && list.length > 1 ? Math.min(3, lineCount(list[1][0])) + 1 : 0
    const block = `ALERT:${cameras.length > 1 ? ` ${road}` : ''}\n${shorten(alert, left - 1 - reserve)}`
    if (new TextEncoder().encode([...blocks, block].join('\n')).length > MAX_ALERTS_BYTES) break
    blocks.push(block)
    left -= lineCount(block)
  }
  return blocks.join('\n')
}

export async function widgetContent(raw: string, env: WidgetEnv, now = Date.now()): Promise<WidgetContent> {
  const cameras = parseCameras(raw)
  const [data, first, second] = await Promise.all([
    cameras.length ? loadFeeds(env.WSDOT_CODE) : feeds, picture(cameras[0]?.url, env.convert), picture(cameras[1]?.url, env.convert),
  ])
  const time = new Date(now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' })
  const near = cameras.map((camera) => nearby(camera, data, now))
  const two = cameras.length > 1
  const nearest = near[0]?.alerts[0]
  const noAlerts = alertsKnown ? 'No alerts nearby' : 'Alerts unavailable'
  // A single alert is written out below a single camera, so it is not counted.
  const counts = near.map((n) => (two || (n?.alerts.length ?? 0) > 1 ? count(n?.alerts.length ?? 0) : ''))
  const alerts = alertText(cameras.map(({ road }, i) => ({ road, alerts: near[i]?.alerts ?? [] })))
  return {
    title: cameras.length ? `Favorites · ${time}` : 'Road View',
    text1: cameras.length ? cameraText(cameras[0], near[0], counts[0], NAME_W) : EMPTY,
    text2: two ? cameraText(cameras[1], near[1], counts[1], NAME_W) : '',
    wide1: cameras.length ? cameraText(cameras[0], near[0], '', WIDE_NAME_W) : EMPTY,
    wide2: two ? cameraText(cameras[1], near[1], '', WIDE_NAME_W) : '',
    below: two || !cameras.length ? '' : nearest ? shorten(`ALERT: ${nearest}`, BELOW_LINES, BELOW_W) : noAlerts,
    alerts: alerts || (cameras.length ? noAlerts : ''),
    img1: first[0],
    img2: first[1],
    img3: second[0],
    img4: second[1],
  }
}
