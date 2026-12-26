import { afterEach, describe, expect, it, vi } from 'vitest'
import { wsdotCameras } from '../src/api'
import { CAMERAS_URL, CONDITION_URLS } from '../src/conditions'
import { groupByRoad } from '../src/types'
import { cameraID, cameraName, caltransCameras, fillMileposts, isOfflineCard } from '../src/caltrans'
import { Store } from '../src/store'
import worker from '../worker/src/index'
import { parseAllowedTarget } from '../worker/src/hosts'

const cam = (id: number, road: string | null, extra = {}) => ({
  CameraID: id, Title: `Cam ${id}`, ImageURL: `https://images.wsdot.wa.gov/${id}.jpg`,
  IsActive: true, CameraLocation: { RoadName: road }, ...extra,
})
const memory = (values: Record<string, string> = {}) => ({
  values,
  get: async (k: string) => values[k] ?? '',
  set: async (k: string, v: string) => { values[k] = v },
})

afterEach(() => vi.unstubAllGlobals())

describe('camera list', () => {
  it('groups, sorts by number and skips unusable cameras', () => {
    const roads = groupByRoad(wsdotCameras([
      cam(1, 'I-90'), cam(2, 'I-5'), cam(3, null), cam(4, 'I-5', { IsActive: false }), cam(5, 'I-5', { ImageURL: null }),
    ]))
    expect(roads.map((r) => [r.name, r.cameras.length])).toEqual([['I-5', 1], ['I-90', 1], ['Other', 1]])
  })
})

// Rows as Caltrans sends them, with the columns the app does not use left out.
const COLUMNS = 'locationName,nearbyPlace,longitude,latitude,route,milepost,inService,currentImageURL'
const row = (name: string, route: string, extra = '1.5,true') =>
  `"${name}","Truckee",-120.18,39.32,${route},${extra},https://cwwp2.dot.ca.gov/data/d3/cctv/image/${encodeURIComponent(name)}.jpg`
const csv = (...rows: string[]) => [COLUMNS, ...rows, ''].join('\r\n')

describe('California', () => {
  it('reads the camera list', () => {
    const cameras = caltransCameras(csv(row('Hwy 80 at ""Donner"", Lake', 'I-80'), row('Closed', 'I-80', '2,false')))
    expect(cameras).toHaveLength(1)
    expect(cameras[0]).toMatchObject({ title: '"Donner", Lake', road: 'I-80', place: 'Truckee', latitude: 39.32, longitude: -120.18, milepost: 1.5 })
    expect(cameras[0].cameraID).toBe(cameraID(cameras[0].imageURL))
    expect(Number.isSafeInteger(cameras[0].cameraID)).toBe(true)
  })

  it('places cameras without a milepost beside the nearest one', () => {
    const at = (name: string, latitude: number, milepost: string) => caltransCameras(csv(row(name, 'I-80', `${milepost},true`)))
      .map((c) => ({ ...c, latitude }))[0]
    const cameras = fillMileposts([at('A', 38, '10'), at('B', 39, '90'), at('C', 38.9, '0.000')])
    expect(cameras.map((c) => c.milepost)).toEqual([10, 90, 90])
  })

  it('recognizes the card of an offline camera', () => {
    const picture = (white: number) => new Uint8ClampedArray(400).map((_, i) => (i < white * 400 ? 255 : 90))
    expect(isOfflineCard(picture(0.77))).toBe(true)
    expect(isOfflineCard(picture(0.3))).toBe(false)
  })

  it('keeps only the place in names', () => {
    for (const [name, route, title] of [
      ['I-5 : (175) Anaheim Boulevard', 'I-5', 'Anaheim Boulevard'],
      ['TVC51 -- SR-17 : Just South Of Campbell Avenue', 'SR-17', 'Just South Of Campbell Avenue'],
      ['TV522 -- I-580 : AT JEO CANAL BL', 'I-580', 'E of Canal Bl'],
      ['(C107) SB 5 : at H Street', 'I-5', 'H Street, SB'],
      ['16 - NB SR-99 S/O French Camp Road', 'SR-99', 'S of French Camp Road, NB'],
      ['KER-99-AT AIRPORT DR', 'SR-99', 'Airport Dr'],
      ['Hwy 50 at Canal St', 'US-50', 'Canal St'],
      ['US-101 : North Of SR-36 - Looking South (C003)', 'US-101', 'North Of SR-36 - Looking South'],
      ['I-10 : (15) I-15 SW Quad', 'I-10', 'I-15 SW Quad'],
      ['TV986 -- I-80 : AT AT LINCOLN HWY IC', 'I-80', 'Lincoln Hwy IC'],
      ['TV941 -- I-80 : AT EOF AMERICAN CANYON Rd ', 'I-80', 'E of American Canyon Rd'],
      ['Gibson', 'I-5', 'Gibson'],
      ['I-5', 'I-5', 'I-5'],
    ]) expect(cameraName(name, route)).toBe(title)
  })
})

describe('store', () => {
  it('switches states and keeps each one\'s favorites', async () => {
    const storage = memory({ accessCode: 'good', favorites: '[1]' })
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const target = decodeURIComponent(url)
      urls.push(target)
      if (target.endsWith('D03.csv')) return new Response(csv(row('Hwy 80 at Donner', 'I-80')))
      if (target.endsWith('.csv')) return new Response('', { status: 500 })
      return Response.json(target.includes('GetCameras') ? [cam(1, 'I-5')] : [])
    }))
    const store = new Store()
    await store.restore(storage)
    await store.load()
    const widget = storage.values.widgetCameras
    expect(store.favorites).toHaveLength(1)
    urls.length = 0
    store.setState('CA')
    expect(store.roads).toEqual([])
    await vi.waitFor(() => expect(store.status.kind).toBe('ready'))
    expect(store.roads.map((r) => r.name)).toEqual(['I-80']) // from the one district that answered
    expect(urls.some((url) => url.includes('AccessCode'))).toBe(false)
    expect(store.favorites).toEqual([])
    expect(store.conditionData).toBeNull()
    expect(storage.values.widgetCameras).toBe(widget)
    store.toggleFavorite(store.roads[0].cameras[0].cameraID)
    expect(JSON.parse(storage.values.widgetCameras)[0].road).toBe('I-80')
    const next = new Store()
    await next.restore(storage)
    expect(next.state).toBe('CA')
    next.setState('WA')
    await vi.waitFor(() => expect(next.status.kind).toBe('ready'))
    expect(next.favorites.map((c) => c.cameraID)).toEqual([1])
    expect(next.favoriteIDs).toHaveLength(2)
  })

  it('uses its own WSDOT code first and asks for the user\'s when that is refused', async () => {
    const storage = memory()
    const urls: string[] = []
    let ours = true
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const target = decodeURIComponent(url).split('url=')[1]
      urls.push(target)
      const accepted = target.includes('AccessCode=') ? target.endsWith('=mine') : ours
      return accepted ? Response.json(target.includes('GetCameras') ? [cam(1, 'I-5')] : []) : new Response('', { status: 401 })
    }))
    const store = new Store()
    await store.restore(storage)
    await store.load()
    expect(store.roads).toHaveLength(1)
    await vi.waitFor(() => expect(store.conditionData).not.toBeNull())
    expect(urls).toHaveLength(5)
    expect(urls.some((url) => url.includes('AccessCode'))).toBe(false)

    ours = false
    await store.load()
    expect(store.canLoad).toBe(false)
    expect(store.roads).toHaveLength(1)
    expect(store.status).toEqual({ kind: 'error', message: 'WSDOT needs your own access code' })
    await store.load('wrong')
    expect(store.canLoad).toBe(false)
    expect(storage.values.accessCode).toBeUndefined()
    urls.length = 0
    await store.load('mine')
    expect(urls[0]).toBe(`${CAMERAS_URL}?AccessCode=mine`)
    expect(store.canLoad).toBe(true)
    expect(storage.values.accessCode).toBe('mine')
    urls.length = 0
    await store.load()
    expect(urls.slice(0, 2)).toEqual([CAMERAS_URL, `${CAMERAS_URL}?AccessCode=mine`])

    ours = true
    store.clearAccessCode()
    await vi.waitFor(() => expect(store.status.kind).toBe('ready'))
    expect(store.canLoad).toBe(true)
  })

  it('does not ask for a code when WSDOT is down', async () => {
    const store = new Store()
    await store.restore(memory())
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 502 })))
    await store.load()
    expect(store.canLoad).toBe(true)
    expect(store.status).toEqual({ kind: 'error', message: 'WSDOT returned 502' })
  })

  it('survives damaged saved favorites', async () => {
    const store = new Store()
    await store.restore(memory({ favorites: '{"a":1}' }))
    expect(store.favoriteIDs).toEqual([])
    await store.restore(memory({ favorites: '[1,"x",1,2]' }))
    expect(store.favoriteIDs).toEqual([1, 2])
  })

  it('remembers the glasses settings and ignores bad ones', async () => {
    const store = new Store()
    await store.restore(memory({ glassesOptions: '{"carousel":false,"fade":false,"icons":"yes"}' }))
    expect(store.options).toEqual({ carousel: false, icons: false, title: false, nearby: true, preview: 100, full: 100, neighbors: 50 })
    await store.restore(memory({ glassesOptions: 'null' }))
    expect(store.options).toEqual({ carousel: true, icons: false, title: false, nearby: true, preview: 100, full: 100, neighbors: 50 })
    const saved: Record<string, string> = {}
    await store.restore({ get: async (key) => saved[key] ?? '', set: async (key, value) => { saved[key] = value } })
    store.setOption('carousel', false)
    const next = new Store()
    await next.restore({ get: async (key) => saved[key] ?? '', set: async () => {} })
    expect(next.options.carousel).toBe(false)
    next.setLook({ ...next.look, contrast: 70 })
    expect(next.look).toEqual({ contrast: 70, brightness: 50, sharpness: 0, fade: 50 })
    expect(next.showLocation).toBe(false)
  })

  it('keeps the loaded list when a refresh fails', async () => {
    const store = new Store()
    await store.restore(memory())
    vi.stubGlobal('fetch', vi.fn(async () => Response.json([cam(1, 'I-5')])))
    await store.load('good')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    await store.load()
    expect(store.roads).toHaveLength(1)
    expect(store.status).toEqual({ kind: 'error', message: 'Network unavailable' })
  })

  it('does not save a rejected access code', async () => {
    const storage = memory()
    const store = new Store()
    await store.restore(storage)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })))
    await store.load('bad')
    expect(storage.values.accessCode).toBeUndefined()
    expect(store.status.kind).toBe('error')
  })
})

describe('proxy', () => {
  const proxy = (url: string) => worker.fetch(new Request(`https://proxy/proxy?url=${encodeURIComponent(url)}`))

  it('adds its own code to WSDOT\'s lists and keeps it to itself', async () => {
    const ask = (url: string, env = { WSDOT_CODE: 'secret' } as { WSDOT_CODE?: string }) =>
      worker.fetch(new Request(`https://proxy/proxy?url=${encodeURIComponent(url)}`), env)
    let status = 200
    const upstream = vi.fn(async (url: string, _init?: unknown) => new Response(`[] ${url}`, { status, headers: { 'X-Url': url } }))
    vi.stubGlobal('fetch', upstream)
    for (const url of [CAMERAS_URL, ...Object.values(CONDITION_URLS)]) {
      expect((await ask(url)).status).toBe(200)
      expect(upstream.mock.lastCall![0]).toBe(`${url}?AccessCode=secret`)
      expect(upstream.mock.lastCall![1]).toMatchObject({ cf: { cacheEverything: true, cacheTtlByStatus: { '300-599': 0 } } })
    }
    // Any other address, and the user's own code, go through as they are.
    for (const url of [`${CAMERAS_URL}?AccessCode=mine`, `${CAMERAS_URL}?x=1`]) {
      await ask(url)
      expect(upstream.mock.lastCall![0]).toBe(url)
    }
    for (const [from, to] of [[401, 401], [429, 401], [503, 502]]) {
      status = from
      const response = await ask(CAMERAS_URL)
      expect(response.status).toBe(to)
      expect(await response.text() + JSON.stringify([...response.headers])).not.toContain('secret')
    }
    expect((await ask(CAMERAS_URL, {})).status).toBe(401)
  })

  it('accepts only known hosts', () => {
    expect(parseAllowedTarget('https://www.seattle.gov/a.jpg')).not.toBeNull()
    for (const bad of ['https://evil.com/', 'https://wsdot.wa.gov.evil.com/', 'https://wsdot.wa.gov:8080/',
      'https://user@wsdot.wa.gov/', 'file:///etc/passwd', 'nope']) {
      expect(parseAllowedTarget(bad), bad).toBeNull()
    }
  })

  it('marks California lists as text, so they are compressed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('a,b', { headers: { 'Content-Type': 'application/octet-stream' } })))
    const type = async (url: string) => (await proxy(url)).headers.get('Content-Type')
    expect(await type('https://cwwp2.dot.ca.gov/data/d3/cctv/cctvStatusD03.csv')).toContain('text/plain')
    expect(await type('https://cwwp2.dot.ca.gov/data/d3/cctv/image/a/a.jpg')).toBe('application/octet-stream')
  })

  it('adds CORS headers and refuses redirects to other hosts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok', { headers: { 'Set-Cookie': 'a=b' } })))
    const ok = await proxy('https://images.wsdot.wa.gov/a.jpg')
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(ok.headers.has('Set-Cookie')).toBe(false)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'https://evil.com/' } })))
    expect((await proxy('https://images.wsdot.wa.gov/a.jpg')).status).toBe(403)
  })
})
