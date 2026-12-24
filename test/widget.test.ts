import { readFileSync } from 'node:fs'
import { crc32, inflateSync } from 'node:zlib'
import { measureTextWrap } from '@evenrealities/pretext'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Store } from '../src/store'
import type { CameraEntry } from '../src/types'
import { NO_SECOND, widgetCameras } from '../src/widget'
import { pictureConverter } from '../worker/src/picture'

const camera = (id: number, title = `Cam ${id}`): CameraEntry =>
  ({ cameraID: id, title, imageURL: `https://images.wsdot.wa.gov/${id}.jpg`, road: 'I-5', latitude: 47, longitude: -122 })
const near = { Latitude: 47, Longitude: -122, RoadName: '005' }
const flow = (Direction: string, FlowReadingValue: number) => ({ FlowReadingValue, FlowStationLocation: { ...near, Direction } })
const FEEDS: Record<string, unknown[]> = {
  GetTrafficFlowsAsJson: [flow('SB', 1), flow('NB', 4)],
  GetAlertsAsJson: [{ HeadlineDescription: 'Lane closed', StartRoadwayLocation: near }],
  GetCurrentWeatherInformationAsJson: [{ Latitude: 47, Longitude: -122, TemperatureInFahrenheit: 41.2 }],
  GetMountainPassConditionsAsJson: [],
}

const convert = pictureConverter(new WebAssembly.Module(readFileSync('worker/src/picture.wasm')))
// Made with Pillow: dark on the left, bright on the right.
const jpeg = (name: string) => new Uint8Array(readFileSync(`test/pictures/${name}.jpg`))
const JPEG = jpeg('wide')

// The brightness of a pixel in a base64 PNG made by the Worker.
function pixels(png: string) {
  const file = Buffer.from(png, 'base64')
  const [width, height] = [file.readUInt32BE(16), file.readUInt32BE(20)]
  expect(crc32(file.subarray(37, -16))).toBe(file.readUInt32BE(file.length - 16))
  const rows = inflateSync(file.subarray(41, 41 + file.readUInt32BE(33)))
  return { width, height, at: (x: number, y: number) => (rows[y * (width / 2 + 1) + 1 + (x >> 1)] >> (x % 2 ? 0 : 4)) & 15 }
}

let requests: string[]
let feedsDown: boolean

// A new Worker each time, since it remembers what WSDOT sent.
async function ask(cameras: string, env = { WSDOT_CODE: 'secret', convert }) {
  vi.resetModules()
  const worker = (await import('../worker/src/index')).default
  const response = await worker.fetch(new Request(`https://x.dev/widget?cameras=${encodeURIComponent(cameras)}`), env)
  expect(response.status).toBe(200)
  const text = await response.text()
  expect(text.length).toBeLessThan(256 * 1024)
  expect(text).not.toContain('secret')
  return JSON.parse(text) as Record<string, string>
}

beforeEach(() => {
  [requests, feedsDown] = [[], false]
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url)
    const feed = Object.keys(FEEDS).find((name) => url.includes(name))
    if (feed) return feedsDown ? new Response('<html>', { status: 503 }) : Response.json(FEEDS[feed])
    return new Response(JPEG, { headers: { 'Content-Type': 'image/jpeg' } })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('widget', () => {
  it('shows the first two favorites, with their alerts written out', async () => {
    const list = [1, 2, 3].map((id) => camera(id))
    const content = await ask(widgetCameras(list))
    expect(content.title).toMatch(/^Favorites · \d+:\d\d [AP]M$/)
    expect(content.below).toBe('')
    expect(content.text1).toBe('I-5: Cam 1\nNB: Stop and go\nSB: Clear\n41°F · 1 alert')
    expect(content.text2).toMatch(/^I-5: Cam 2\n/)
    expect(content.wide1).toBe('I-5: Cam 1\nNB: Stop and go\nSB: Clear\n41°F')
    expect(content.alerts).toBe('ALERT: I-5\nLane closed') // once, though both cameras have it
    expect([content.img1, content.img2, content.img3, content.img4].every(Boolean)).toBe(true)
    expect(requests.filter((url) => url.endsWith('.jpg'))).toHaveLength(2)
  })

  it('writes out the alert below a single camera', async () => {
    const content = await ask(widgetCameras([camera(1, 'I-5 at MP 3: A Street With Quite a Long Name')]))
    expect(content.text1).toMatch(/^I-5: A Street.*\.\.\.\nNB: Stop and go\nSB: Clear\n41°F$/)
    expect(content.below).toBe('ALERT: Lane closed')
    expect(content.alerts).toBe('ALERT:\nLane closed')
    expect(content).toMatchObject({ text2: '', img3: '', img4: '' })
    expect(content.img1 && content.img2).toBeTruthy()
  })

  it('still answers without favorites, traffic data or a good request', async () => {
    expect((await ask('[]')).text1).toMatch(/^No favorites yet/)
    expect((await ask('{broken')).text1).toMatch(/^No favorites yet/)
    expect((await ask('[null, 5]')).text1).toMatch(/^No favorites yet/)
    expect(requests).toEqual([])
    feedsDown = true
    expect(await ask(widgetCameras([camera(1)]))).toMatchObject({ text1: 'I-5: Cam 1', below: 'Alerts unavailable', alerts: 'Alerts unavailable' })
  })

  it('fits alerts in ten lines, with room for both cameras', async () => {
    const { alertText } = await import('../worker/src/widget')
    const long = 'The right lane is closed for bridge work until further notice. '.repeat(6).trim()
    const lines = (text: string) => measureTextWrap(text, 210).lineCount
    const both = alertText([{ road: 'I-90', alerts: [long] }, { road: 'US 2', alerts: [`Also ${long}`] }])
    expect(both).toMatch(/^ALERT: I-90\nThe right .*\.\.\.\nALERT: US 2\nAlso .*\.\.\.$/)
    expect(lines(both)).toBeLessThanOrEqual(10)
    const one = alertText([{ road: 'I-90', alerts: [long] }, { road: 'US 2', alerts: [] }])
    expect(lines(one)).toBe(10)
    expect(alertText([{ road: 'I-90', alerts: [] }])).toBe('')
  })

  it('only fetches from camera hosts', async () => {
    const elsewhere = { ...camera(1), imageURL: 'https://example.com/a.jpg' }
    expect((await ask(widgetCameras([elsewhere]))).img1).toBe('')
    expect(requests.some((url) => url.includes('example.com'))).toBe(false)
  })

  it.each(['wide', 'large', 'grey', 'restart', 'full-color'])('shows the whole %s picture across two boxes', (name) => {
    const [left, right] = convert(jpeg(name))!.map(pixels)
    for (const half of [left, right]) expect(half).toMatchObject({ width: 84, height: 100 })
    expect([left.at(8, 10), left.at(80, 90)].every((v) => v <= 4)).toBe(true)
    expect([right.at(4, 90), right.at(75, 10)].every((v) => v >= 11)).toBe(true)
  })

  it('puts black beside an upright picture', () => {
    const [left, right] = convert(jpeg('upright'))!.map(pixels)
    expect([left.at(0, 50), left.at(50, 50), right.at(34, 50), right.at(83, 50)]).toEqual([0, 0, 0, 0])
    expect(right.at(10, 50)).toBeGreaterThanOrEqual(11)
  })

  it('refuses other and damaged files without breaking', () => {
    expect(convert(jpeg('progressive'))).toBeNull()
    expect(convert(new TextEncoder().encode('<html>not found</html>'))).toBeNull()
    expect(convert(new Uint8Array())).toBeNull()
    let seed = 7
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below
    const before = convert(JPEG)
    for (let i = 0; i < 500; i++) {
      const damaged = JPEG.slice(0, i % 3 ? JPEG.length : random(JPEG.length))
      for (let k = 0; k < 5 && damaged.length; k++) damaged[random(damaged.length)] = random(256)
      expect(() => convert(damaged)).not.toThrow()
    }
    expect(convert(JPEG)).toEqual(before)
  })

  it('saves the favorites for the widget when they change', async () => {
    const saved: string[] = []
    const store = new Store()
    await store.restore({
      get: async (key) => (key === 'favorites' ? '[2]' : ''),
      set: async (key, value) => { if (key === 'widgetCameras') saved.push(value) },
    })
    expect(saved).toEqual([]) // the list is not loaded yet
    store.setRoads([{ name: 'I-5', cameras: [camera(1), camera(2, 'I-5 at MP 3: Main St')] }])
    store.setRoads(store.roads)
    expect(saved.map((s) => JSON.parse(s)[0].name)).toEqual(['I-5: Main St'])
    store.toggleFavorite(2)
    expect(saved.at(-1)).toBe('[]')
  })

  it('follows the cameras chosen in Settings', async () => {
    const saved: Record<string, string> = { favorites: '[1,2,3]' }
    const storage = { get: async (key: string) => saved[key] ?? '', set: async (key: string, value: string) => { saved[key] = value } }
    const names = () => JSON.parse(saved.widgetCameras).map((c: { name: string }) => c.name.slice(-1)).join()
    const roads = [{ name: 'I-5', cameras: [1, 2, 3].map((id) => camera(id)) }]
    const store = new Store()
    await store.restore(storage)
    store.setRoads(roads)
    expect(names()).toBe('1,2')
    store.setWidget({ first: 3, second: NO_SECOND })
    expect(names()).toBe('3')
    const next = new Store()
    await next.restore(storage)
    next.setRoads(roads)
    expect(names()).toBe('3')
    next.toggleFavorite(3) // the choice is gone, so the first favorite takes over
    expect(names()).toBe('1')
    next.setWidget({ first: 2, second: 2 })
    expect(names()).toBe('2,1')
  })

  it('binds every field of the answer in the widget files', async () => {
    const read = (name: string) => JSON.parse(readFileSync(`public/widget/${name}.json`, 'utf8'))
    const [manifest, layout] = [read('manifest'), read('layout')]
    const fields = Object.keys(await ask('[]')).sort()
    expect(Object.keys(manifest.bindings).sort()).toEqual(fields)
    expect(Object.keys(manifest.data.responseMap).sort()).toEqual(fields)
    const shown = [...new Set([layout.card, layout.expanded].flatMap((v) => [...v.textObject, ...v.imageObject]).map((c) => c.containerName))].sort()
    expect(shown).toEqual(fields)
    for (const key of fields.filter((f) => !f.startsWith('img')))
      expect(Buffer.byteLength(manifest.defaultData.response[key])).toBeLessThanOrEqual(32)
  })
})
