import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Display, Page } from '../src/hud/display'
import { Hud } from '../src/hud/hud'
import { Store } from '../src/store'
import type { PictureLook, Road } from '../src/types'

const { snapshots, fetched } = vi.hoisted(() => ({ snapshots: new Map<string, object>(), fetched: [] as string[] }))
vi.mock('../src/hud/images', () => ({
  blankTile: async () => [0],
  renderTiles: async () => [[1], [1], [1], [1]],
  renderIcon: async () => [9],
  renderWheel: async (image: { url: string }, _w: number, _h: number, _strip: number, look: PictureLook) => look.sharpness ? [[7], [7], [7]] : [[1, +image.url], [2, +image.url], [3, +image.url]],
}))
vi.mock('../src/api', () => ({
  cachedSnapshot: (url: string) => snapshots.get(url) ?? null,
  // Like the real one: never there at once, and shared while it is running.
  fetchSnapshot: async (url: string) => {
    if (!snapshots.has(url) && !fetched.includes(url)) fetched.push(url)
    await Promise.resolve()
    if (!snapshots.has(url)) snapshots.set(url, { image: { url }, fetchedAt: 0 })
    return snapshots.get(url)
  },
}))

const road = (name: string, ids: number[]): Road => ({
  name,
  cameras: ids.map((id) => ({ cameraID: id, title: `${name} at MP ${id}: Cam ${id}`, imageURL: `${id}`, road: name })),
})

// Remembers what each box on the current page shows.
class FakeDisplay {
  boxes = new Map<string, string>()
  images: string[] = []
  bordered: string[] = []
  capture: string | undefined
  pages = 0
  show(page: Page) {
    this.boxes = new Map(page.text.map((b) => [b.name, b.content]))
    this.bordered = page.text.filter((b) => b.border).map((b) => b.name)
    this.capture = page.capture
    this.pages++
    this.images = (page.images ?? []).map((b) => `${b.w}x${b.h}`)
  }
  text(name: string, content: string) {
    if (this.boxes.has(name)) this.boxes.set(name, content)
  }
  pictures: Record<string, number[]> = {}
  image(name: string, png: number[]) { this.pictures[name] = png }
  get selected() {
    return this.boxes.get('nav')?.split('\n').find((l) => l.startsWith('> '))?.slice(2)
  }
}

describe('glasses navigation', () => {
  let display: FakeDisplay
  let store: Store
  let hud: Hud
  let heard = ''
  const voice = { start: vi.fn(async () => {}), stop: vi.fn(async () => heard), cancel: vi.fn() }
  const exit = vi.fn()
  const send = (...types: ('up' | 'down' | 'click' | 'back')[]) => types.forEach((type) => hud.input({ type }))

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    snapshots.clear()
    fetched.length = 0
    display = new FakeDisplay()
    store = new Store()
    store.favoriteIDs = [3, 1]
    hud = new Hud(display as unknown as Display, store, voice, exit)
    hud.start()
    store.setRoads([road('I-5', [1, 2]), road('I-90', [3, 4, 5])])
    return () => { vi.useRealTimers() }
  })

  it('goes folder, camera list, expanded picture, and back', () => {
    expect(display.selected).toBe('Favorites')
    send('down', 'down')
    expect(display.selected).toBe('I-90')
    send('click', 'down')
    expect(display.selected).toBe('Cam 4')
    expect(display.images).toEqual(['288x144', '288x66', '288x66'])
    expect(display.boxes.get('header')).toBe('I-90')
    expect(display.bordered).toEqual(['nav'])
    send('click')
    expect(display.images).toEqual(Array(4).fill('192x120'))
    expect(display.boxes.get('header')).toBe('☆ I-90 · Cam 4')
    send('down')
    expect(display.boxes.get('header')).toBe('☆ I-90 · Cam 5')
    send('back')
    expect(display.selected).toBe('Cam 5')
    send('back')
    expect(display.selected).toBe('I-90')
    send('back')
    expect(exit).toHaveBeenCalledOnce()
  })

  it('saves and removes the expanded camera with a click', () => {
    send('down', 'click', 'down', 'click')
    const { pages } = display
    send('click')
    expect(store.favoriteIDs).toEqual([3, 1, 2])
    expect(display.boxes.get('header')).toBe('★ I-5 · Cam 2')
    send('click')
    expect(store.favoriteIDs).toEqual([3, 1])
    expect(display.boxes.get('header')).toBe('☆ I-5 · Cam 2')
    expect(display.pages).toBe(pages)
    store.toggleFavorite(2) // on the phone
    expect(display.boxes.get('header')).toBe('★ I-5 · Cam 2')
    send('back')
    expect(display.selected).toBe('Cam 2')
  })

  it('keeps a removed favorite open until you go back', () => {
    send('click', 'click', 'click')
    expect(store.favoriteIDs).toEqual([1])
    expect(display.boxes.get('header')).toBe('☆ I-90 · Cam 3')
    store.setRoads([road('I-5', [1, 2]), road('I-90', [3, 4, 5])])
    expect(display.boxes.get('header')).toBe('☆ I-90 · Cam 3')
    send('down')
    expect(display.boxes.get('header')).toBe('★ I-5 · Cam 1')
    send('up', 'click')
    expect(store.favoriteIDs).toEqual([1, 3])
    send('click', 'back')
    expect(display.selected).toBe('Cam 1')
    send('click', 'click', 'back') // the last one
    expect(display.selected).toBe('Favorites')
    expect(display.boxes.get('preview')).toContain('None yet')
  })

  it('opens the real favorites from the menu after removing one', () => {
    send('click', 'click', 'click')
    hud.input({ type: 'menu', id: 3 })
    expect(display.selected).toBe('Cam 1')
  })

  it('opens favorites like any folder, in saved order', () => {
    send('click')
    expect(display.selected).toBe('Cam 3')
    expect(display.boxes.get('header')).toBe('Favorites')
  })

  it('shows conditions, and all of them once expanded', () => {
    store.setRoads([{ name: 'I-5', cameras: [1, 2, 3].map((id) => (
      { cameraID: id, title: `Cam ${id}`, imageURL: '', road: 'I-5', latitude: id === 3 ? 46 : 47, longitude: -122 })) }])
    send('down', 'click')
    const { pages } = display
    const place = { RoadName: '005', Direction: 'NB', Latitude: 47, Longitude: -122 }
    store.setConditions({
      flow: [{ FlowReadingValue: 3, FlowStationLocation: place }], weather: [], passes: [],
      alerts: [{ HeadlineDescription: 'Lane closed. '.repeat(9).trim(), StartRoadwayLocation: place }],
    })
    snapshots.set('', { image: { url: '' }, fetchedAt: 0 })
    expect(display.capture).toBeUndefined()
    send('down', 'down')
    expect(display.selected).toBe('Cam 3')
    expect(display.pages).toBe(pages) // scrolling only updates
    send('up', 'click')
    expect(display.boxes.get('header')).toBe('☆ I-5 · Cam 2')
    expect(display.boxes.get('info')).toMatch(/^NB: Heavy\n\nALERT:\nLane closed/)
    expect(display.capture).toBe('info')
    send('back')
    expect(display.selected).toBe('Cam 2')
    expect(display.capture).toBeUndefined()
  })

  it('stays on the same page while open, except after text that scrolls', () => {
    store.setRoads([{ name: 'I-5', cameras: [1, 2, 3].map((id) => (
      { cameraID: id, title: `Cam ${id}`, imageURL: `${id}`, road: 'I-5', latitude: 44 + id, longitude: -122 })) }])
    send('down', 'click', 'click')
    const { pages } = display
    const at = (Latitude: number) => ({ RoadName: '005', Direction: 'NB', Latitude, Longitude: -122 })
    store.setConditions({
      flow: [45, 46].map((lat) => ({ FlowReadingValue: 3, FlowStationLocation: at(lat) })), weather: [], passes: [],
      alerts: [{ HeadlineDescription: 'Lane closed. '.repeat(30).trim(), StartRoadwayLocation: at(47) }],
    })
    expect(display.boxes.get('info')).toBe('NB: Heavy')
    send('down', 'down')
    expect(display.boxes.get('info')).toMatch(/^ALERT:/)
    expect(display.pages).toBe(pages)
    store.setLook({ ...store.look, sharpness: 40 })
    store.toggleFavorite(3)
    expect(display.pages).toBe(pages)
    send('down') // the long text may be scrolled down
    expect(display.boxes.get('info')).toBe('NB: Heavy')
    expect(display.pages).toBe(pages + 1)
  })

  it('keeps the road report for the expanded view', async () => {
    store.setRoads([{ name: 'US 2', cameras: [1, 2].map((id) => (
      { cameraID: id, title: `Cam ${id}`, imageURL: `${id}`, road: 'US 2', latitude: 47, longitude: -121 })) }])
    store.setConditions({ flow: [], alerts: [], weather: [], passes: [{
      MountainPassName: 'Stevens Pass US 2', Latitude: 47, Longitude: -121, RoadCondition: 'Compact snow',
      RestrictionOne: { RestrictionText: 'Traction tires advised' },
    }] })
    send('down', 'click')
    expect(display.boxes.get('side')).toBe('Loading...')
    await vi.advanceTimersByTimeAsync(0)
    expect(display.boxes.get('side')).toBe('1 alert')
    expect([...display.boxes.values()].join()).not.toContain('Compact')
    send('click')
    expect(display.boxes.get('info')).toBe('Road: Compact snow\n\nALERT:\nTraction tires advised')
    expect(display.capture).toBe('info')
  })

  it('gets a folder ready once scrolling stops on it, before it is opened', async () => {
    send('down')
    await vi.advanceTimersByTimeAsync(200)
    send('down')
    await vi.advanceTimersByTimeAsync(300)
    expect(fetched).toEqual([])
    await vi.advanceTimersByTimeAsync(200)
    expect(fetched).toEqual(['3', '4', '5']) // I-90 only, once each
    send('click')
    await vi.advanceTimersByTimeAsync(0)
    expect(display.pictures).toMatchObject({ 'tile-0': [1, 3], above: [2, 5], below: [3, 4] })
  })

  it('prepares the expanded view in the direction of scrolling, and never blanks it', async () => {
    store.setRoads([road('I-5', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])])
    send('down', 'click', 'click')
    await vi.advanceTimersByTimeAsync(0)
    fetched.length = 0
    send('up')
    await vi.advanceTimersByTimeAsync(0)
    expect(fetched).toEqual(['11', '10', '9']) // on from 12
    const sent: string[] = []
    display.image = (name, png) => { sent.push(`${name}:${png}`) }
    send('down', 'down', 'down', 'down', 'down', 'down') // to 6, past the buffer
    expect(display.boxes.get('note')).toBe('Loading...')
    await vi.advanceTimersByTimeAsync(300)
    expect(display.boxes.get('note')).toBe('')
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.every((s) => /^tile-\d:1$/.test(s))).toBe(true) // no blank tiles (0)
  })

  it('keeps the neighbors ready, so scrolling does not wait', async () => {
    store.setRoads([road('I-5', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])])
    send('down', 'click')
    await vi.advanceTimersByTimeAsync(0)
    expect(new Set(fetched)).toEqual(new Set(['1', '2', '3', '4', '12']))
    send('click') // expanded: ready in this size too, as are its neighbors
    expect(display.images).toHaveLength(4)
    expect(display.boxes.get('note')).toBe('')
    send('down')
    expect(display.boxes.get('note')).toBe('')
    send('up', 'back')
    await vi.advanceTimersByTimeAsync(0)
    fetched.length = 0
    expect(display.pictures).toMatchObject({ 'tile-0': [1, 1], above: [2, 12], below: [3, 2] })
    send('down')
    expect(display.pictures).toMatchObject({ 'tile-0': [1, 2], above: [2, 1], below: [3, 3] })
    await vi.advanceTimersByTimeAsync(0)
    expect(snapshots.has('4')).toBe(true)
    // Past the buffer the old picture stays until the new one is there.
    send('up', 'up', 'up', 'up', 'up')
    expect(display.boxes.get('side')).toBe('Loading...')
    expect(display.pictures['tile-0'][0]).toBe(1)
    await vi.advanceTimersByTimeAsync(400)
    expect(display.boxes.get('side')).toBe('')
    expect(display.pictures).toMatchObject({ 'tile-0': [1, 9], above: [2, 8], below: [3, 10] })
    expect(display.selected).toBe('Cam 9')
  })

  it('follows the settings while a camera is open', async () => {
    send('down', 'click', 'down')
    await vi.advanceTimersByTimeAsync(0)
    expect(display.pictures.icon).toBeUndefined()
    store.setOption('icons', true)
    await vi.advanceTimersByTimeAsync(0)
    expect(display.images).toEqual(['288x144', '288x66', '288x66', '20x20'])
    expect(display.pictures.icon).toEqual([9])
    expect(display.pictures.above[0]).toBe(2)
    for (const [preview, images] of [[50, ['144x72', '144x33', '144x33']], [25, ['72x36', '72x20', '72x20']], [100, ['288x144', '288x66', '288x66']]] as const) {
      display.pictures = {}
      store.setOption('preview', preview)
      expect(display.images).toEqual([...images, '20x20'])
      await vi.advanceTimersByTimeAsync(0)
      expect(Object.keys(display.pictures).sort()).toEqual(['above', 'below', 'icon', 'tile-0'])
      expect(display.boxes.get('side')).toBe('')
    }
    store.setLook({ ...store.look, sharpness: 40 })
    await vi.advanceTimersByTimeAsync(0)
    expect(display.pictures.above).toEqual([7])
    store.setOption('carousel', false)
    expect(display.images).toEqual(['288x144', '20x20'])
    expect(display.selected).toBe('Cam 2')
    expect(display.bordered).toEqual(['nav'])
    send('click')
    expect(display.images).toEqual(Array(4).fill('192x120'))
    const { pages } = display
    store.setOption('carousel', true) // not visible here, so nothing is redrawn
    expect(display.pages).toBe(pages)
    for (const [size, images] of [[95, Array(4).fill('176x110')], [65, Array(4).fill('120x75')], [60, ['224x140']], [25, ['96x60']]] as const) {
      store.setOption('size', size)
      expect(display.images).toEqual(images)
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(display.boxes.get('note')).toBe('')
    store.setOption('size', 100)
    expect(display.images).toEqual(Array(4).fill('192x120'))
    send('back')
    expect(display.images).toHaveLength(4)
    send('back')
    expect(display.images).toEqual([]) // no icons in the main list
  })

  it('sends the open picture again when its look changes, without a new page', async () => {
    const shown: (number | null)[] = []
    hud.onShow = (id) => shown.push(id)
    send('down', 'click')
    await vi.advanceTimersByTimeAsync(0)
    const { pages } = display
    display.pictures = {}
    store.setLook({ ...store.look, contrast: 80 })
    await vi.advanceTimersByTimeAsync(0)
    expect(display.pages).toBe(pages)
    expect(display.pictures).toMatchObject({ 'tile-0': [1, 1], above: [2, 2], below: [3, 2] })
    send('down', 'back')
    expect(shown).toEqual([1, 2, null])
  })

  it('stays put when favorites is empty', () => {
    store.toggleFavorite(1)
    store.toggleFavorite(3)
    send('click')
    expect(display.selected).toBe('Favorites')
    expect(display.boxes.get('preview')).toContain('None yet')
  })

  it('keeps the open camera when the list changes, and leaves an emptied folder', () => {
    send('click', 'down')
    store.toggleFavorite(3)
    expect(display.selected).toBe('Cam 1')
    store.toggleFavorite(1)
    expect(display.selected).toBe('Favorites')
    send('down', 'down', 'click', 'down')
    store.setRoads([road('I-90', [9, 3, 4])])
    expect(display.selected).toBe('Cam 4')
    store.setRoads([road('I-5', [1])])
    expect(display.boxes.has('preview')).toBe(true)
  })

  it('has no search without voice', () => {
    const show = vi.spyOn(display, 'show')
    const silent = new Hud(display as unknown as Display, store, null, exit)
    silent.start()
    silent.input({ type: 'hold' })
    silent.input({ type: 'menu', id: 4 })
    expect(display.selected).toBe('Favorites')
    expect(show.mock.lastCall![0].menu?.map((item) => item.name)).toEqual(['Refresh', 'Favorites'])
  })

  it('searches by voice from the menu and opens the results', async () => {
    hud.input({ type: 'menu', id: 4 })
    expect(voice.start).toHaveBeenCalledOnce()
    expect(display.boxes.get('panel')).toBe('Listening...')
    const first = display.boxes.get('footer')
    vi.advanceTimersByTime(100)
    expect(display.boxes.get('footer')).not.toBe(first)
    heard = 'Show me I-90.'
    send('click')
    await vi.advanceTimersByTimeAsync(0)
    expect(display.selected).toBe('Cam 3')
    expect(store.query).toBe('i-90')
    send('back')
    expect(display.selected).toBe('Favorites')
  })

  it('searches while held, and ends on release or after a few seconds', async () => {
    heard = 'cam 4'
    hud.input({ type: 'hold' })
    send('click')
    expect(voice.stop).not.toHaveBeenCalled()
    hud.input({ type: 'release' })
    await vi.advanceTimersByTimeAsync(0)
    expect(display.selected).toBe('Cam 4')
    hud.input({ type: 'hold' })
    await vi.advanceTimersByTimeAsync(6_000)
    expect(display.selected).toBe('Cam 4')
  })

  it('explains a failed search and lets you retry or cancel', async () => {
    heard = 'nowhere'
    hud.input({ type: 'menu', id: 4 })
    send('click')
    await vi.advanceTimersByTimeAsync(0)
    expect(display.boxes.get('panel')).toBe('No cameras for "nowhere"')
    send('click')
    expect(voice.start).toHaveBeenCalledTimes(2)
    voice.cancel.mockClear()
    send('back')
    expect(voice.cancel).toHaveBeenCalled()
    expect(display.selected).toBe('Favorites')
  })

  it('ignores an answer that arrives after cancelling', async () => {
    heard = 'cam 4'
    hud.input({ type: 'menu', id: 4 })
    send('click', 'back')
    await vi.advanceTimersByTimeAsync(0)
    expect(display.selected).toBe('Favorites')
  })
})
