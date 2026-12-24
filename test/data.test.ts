import { afterEach, describe, expect, it, vi } from 'vitest'
import { groupByRoad } from '../src/api'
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
    const roads = groupByRoad([
      cam(1, 'I-90'), cam(2, 'I-5'), cam(3, null), cam(4, 'I-5', { IsActive: false }), cam(5, 'I-5', { ImageURL: null }),
    ])
    expect(roads.map((r) => [r.name, r.cameras.length])).toEqual([['I-5', 1], ['I-90', 1], ['Other', 1]])
  })
})

describe('store', () => {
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

  it('accepts only known hosts', () => {
    expect(parseAllowedTarget('https://www.seattle.gov/a.jpg')).not.toBeNull()
    for (const bad of ['https://evil.com/', 'https://wsdot.wa.gov.evil.com/', 'https://wsdot.wa.gov:8080/',
      'https://user@wsdot.wa.gov/', 'file:///etc/passwd', 'nope']) {
      expect(parseAllowedTarget(bad), bad).toBeNull()
    }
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
