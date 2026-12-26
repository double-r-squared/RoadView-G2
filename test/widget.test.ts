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
    expect(content).toMatchObject({ name1: 'I-5: Cam 1', name2: 'I-5: Cam 2', below: '', only: '' })
    expect(content.text1).toBe('NB: Stop and go\nSB: Clear\n41°F · 1 alert')
    expect(content.facts1).toBe('41°F')
    expect(content.wide1).toBe('Lane closed')
    expect(content.wide2).toBe('Lane closed') // the only one, so both show it
    // Traffic is only in the small view, and there is no header or time.
    expect(content.facts1 + content.wide1).not.toMatch(/[NS]B:/)
    expect(JSON.stringify(content)).not.toMatch(/Favorites|\d:\d\d [AP]M/)
    expect([content.img1, content.img2, content.img3, content.img4].every(Boolean)).toBe(true)
    expect(requests.filter((url) => url.endsWith('.jpg'))).toHaveLength(2)
  })

  it('writes out the alert below a single camera', async () => {
    const content = await ask(widgetCameras([camera(1, 'I-5 at MP 3: A Street With Quite a Long Name')]))
    expect(content.name1).toMatch(/^I-5: A Street/)
    expect(measureTextWrap(content.name1, 320).lineCount).toBe(1)
    expect(content.text1).toBe('NB: Stop and go\nSB: Clear\n41°F')
    expect(content.below).toBe('ALERT: Lane closed')
    expect(content.only).toBe('Lane closed')
    expect(content).toMatchObject({ name2: '', text2: '', wide1: '', wide2: '', img3: '', img4: '' })
    expect(content.img1 && content.img2).toBeTruthy()
  })

  it('has the sky beside a single camera only', async () => {
    const pass = { MountainPassName: 'Test Pass I-5', Latitude: 47, Longitude: -122, WeatherCondition: 'Snow showers with patchy fog and strong wind gusts' }
    FEEDS.GetMountainPassConditionsAsJson = [pass]
    try {
      const { text1 } = await ask(widgetCameras([camera(1)]))
      expect(text1).toMatch(/^NB: Stop and go\nSB: Clear\n41°F\nSky: Snow.*\.\.\.$/)
      expect(measureTextWrap(text1, 148).lineCount).toBe(4)
      expect((await ask(widgetCameras([camera(1), camera(2)]))).text1).not.toContain('Sky')
    } finally {
      FEEDS.GetMountainPassConditionsAsJson = []
    }
  })

  it('still answers without favorites, traffic data or a good request', async () => {
    expect((await ask('[]')).name1).toBe('Add favorites in Road View')
    expect((await ask('{broken')).name1).toBe('Add favorites in Road View')
    expect((await ask('[null, 5]')).name1).toBe('Add favorites in Road View')
    expect(requests).toEqual([])
    feedsDown = true
    expect(await ask(widgetCameras([camera(1)]))).toMatchObject({ name1: 'I-5: Cam 1', text1: '', below: 'Alerts unavailable', only: 'Alerts unavailable' })
  })

  it('fits the expanded text in its lines, alerts first', async () => {
    const { details } = await import('../worker/src/widget')
    const long = 'The right lane is closed for bridge work until further notice. '.repeat(9).trim()
    const lines = (text: string) => measureTextWrap(text, 368).lineCount
    const pass = { alerts: [long, 'Second'], road: ['Road: Bare and dry'], sky: ['Sky: Clear'] }
    expect(details(pass, '', 4)).toMatch(/^The right .*\.\.\.\nSecond$/) // a long one does not hide the next
    expect(details({ ...pass, alerts: [long] }, '', 4)).toMatch(/^The right .*\.\.\.$/)
    expect(lines(details(pass, '', 4))).toBe(4)
    expect(lines(details(pass, '', 8))).toBeLessThanOrEqual(8)
    expect(details({ ...pass, alerts: ['Chains advised'] }, '', 4)).toBe('Chains advised\nRoad: Bare and dry\nSky: Clear')
    expect(details({ ...pass, alerts: [] }, 'No alerts nearby', 4)).toBe('No alerts nearby\nRoad: Bare and dry\nSky: Clear')
    expect(Buffer.byteLength(details({ ...pass, alerts: [long, long] }, '', 8))).toBeLessThanOrEqual(512)
  })

  it('divides alerts so that none is left out for a repeated one', async () => {
    const { divideAlerts } = await import('../worker/src/widget')
    expect(divideAlerts(['1', '2'], ['1'])).toEqual([['2'], ['1']])
    expect(divideAlerts(['1'], ['1', '2'])).toEqual([['1'], ['2']])
    expect(divideAlerts(['1'], ['1'])).toEqual([['1'], ['1']])
    expect(divideAlerts(['1', '2'], ['1', '2'])).toEqual([['1'], ['2']])
    expect(divideAlerts(['1', '2', '3'], ['3', '4'])).toEqual([['1', '2'], ['4', '3']])
    expect(divideAlerts(['1'], [])).toEqual([['1'], []])
    // Every combination: each alert appears, and only with a camera that has it.
    const sets = [...Array(16).keys()].map((n) => ['a', 'b', 'c', 'd'].filter((_, i) => n & (1 << i)))
    for (const x of sets) for (const y of sets) {
      const [one, two] = divideAlerts(x, y)
      expect(new Set([...one, ...two])).toEqual(new Set([...x, ...y]))
      expect(one.every((a) => x.includes(a)) && two.every((a) => y.includes(a))).toBe(true)
      expect([!one.length, !two.length]).toEqual([!x.length, !y.length])
    }
  })

  it('shows California cameras without WSDOT\'s conditions', async () => {
    const south = { ...camera(1, 'Donner'), road: 'I-5', latitude: 39.3, longitude: -120.3, milepost: 100, imageURL: 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/a/a.jpg' }
    const content = await ask(widgetCameras([south]))
    expect(content).toMatchObject({ name1: 'I-5: Donner', text1: '', below: '', only: '' })
    expect(content.img1).toBeTruthy()
    expect(requests).toEqual([south.imageURL])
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

  it('puts a camera on the widget with one tap', async () => {
    const store = new Store()
    store.setRoads([{ name: 'I-5', cameras: [1, 2, 3, 4].map((id) => camera(id)) }])
    const shown = () => store.widgetShows.map((c) => c.cameraID)
    expect(store.toggleWidget(1)).toEqual({ added: true, replaced: undefined })
    expect(store.favoriteIDs).toEqual([1]) // saved as well
    expect(store.toggleWidget(1)).toBeNull() // the only one stays
    store.toggleWidget(2)
    expect(shown()).toEqual([1, 2])
    expect(store.toggleWidget(3)?.replaced?.cameraID).toBe(1) // the older one gives way
    expect(shown()).toEqual([2, 3])
    expect(store.toggleWidget(2)).toEqual({ added: false, replaced: undefined })
    expect(shown()).toEqual([3])
    store.toggleFavorite(4)
    expect(shown()).toEqual([3])
    expect(store.favoriteIDs).toEqual([1, 2, 3, 4])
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
