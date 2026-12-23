import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Display, Page } from '../src/hud/display'
import { Hud } from '../src/hud/hud'
import { Store } from '../src/store'
import type { Road } from '../src/types'

const { snapshots, fetched } = vi.hoisted(() => ({ snapshots: new Map<string, object>(), fetched: [] as string[] }))
vi.mock('../src/hud/images', () => ({
  blankTile: async () => [0],
  renderTiles: async () => [[1], [1], [1], [1]],
}))
vi.mock('../src/api', () => ({
  cachedSnapshot: (url: string) => snapshots.get(url) ?? null,
  fetchSnapshot: async (url: string) => {
    if (!snapshots.has(url)) {
      fetched.push(url)
      snapshots.set(url, { image: {}, fetchedAt: 0 })
    }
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
  tileX = 0
  paneTop: (number | undefined)[] = []
  show(page: Page) {
    this.boxes = new Map(page.text.map((b) => [b.name, b.content]))
    this.bordered = page.text.filter((b) => b.border).map((b) => b.name)
    this.capture = page.capture
    this.tileX = page.images?.[0]?.x ?? 0
    this.paneTop = [page.text.find((b) => b.name === 'nav')?.y, page.text.find((b) => b.name === 'focus')?.y]
    this.images = (page.images ?? []).map((b) => `${b.w}x${b.h}`)
  }
  text(name: string, content: string) {
    if (this.boxes.has(name)) this.boxes.set(name, content)
  }
  sent = 0
  image(_name: string, png: number[]) { if (png[0] === 1) this.sent++ }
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

  it('goes folder, camera list, preview, expanded picture, and back', () => {
    expect(display.selected).toBe('Favorites')
    send('down', 'down')
    expect(display.selected).toBe('I-90')
    send('click', 'down')
    expect(display.selected).toBe('Cam 4')
    expect(display.images).toEqual(['288x144'])
    expect(display.boxes.get('header')).toBe('I-90')
    expect(display.bordered).toEqual(['nav'])
    send('click')
    expect(display.bordered).toEqual(['focus'])
    send('down')
    expect(display.selected).toBe('Cam 5')
    expect(display.bordered).toEqual(['focus'])
    send('up', 'click')
    expect(display.images).toEqual(Array(4).fill('192x120'))
    expect(display.boxes.get('header')).toBe('I-90 · Cam 4')
    send('down')
    expect(display.boxes.get('header')).toBe('I-90 · Cam 5')
    send('back')
    expect(display.selected).toBe('Cam 5')
    send('back')
    expect(display.selected).toBe('I-90')
    send('back')
    expect(exit).toHaveBeenCalledOnce()
  })

  it('collapses the expanded picture with a click', () => {
    send('down', 'click', 'click', 'click', 'click')
    expect(display.selected).toBe('Cam 1')
    expect(display.bordered).toEqual(['nav'])
  })

  it('leaves the entered preview with a double-tap', () => {
    send('down', 'click', 'click', 'back')
    expect(display.selected).toBe('Cam 1')
    expect(display.bordered).toEqual(['nav'])
  })

  it('opens favorites like any folder, in saved order', () => {
    send('click')
    expect(display.selected).toBe('Cam 3')
    expect(display.boxes.get('header')).toBe('Favorites')
  })

  it('shows conditions, scrolls them once entered, and moves on past the end', () => {
    store.setRoads([{ name: 'I-5', cameras: [1, 2, 3].map((id) => (
      { cameraID: id, title: `Cam ${id}`, imageURL: '', road: 'I-5', latitude: id === 3 ? 46 : 47, longitude: -122 })) }])
    send('down', 'click')
    const centered = display.tileX
    expect(display.boxes.get('info')).toBe('')
    const place = { RoadName: '005', Direction: 'NB', Latitude: 47, Longitude: -122 }
    store.setConditions({
      flow: [{ FlowReadingValue: 3, FlowStationLocation: place }], weather: [], passes: [],
      alerts: [{ HeadlineDescription: 'Lane closed. '.repeat(9).trim(), StartRoadwayLocation: place }],
    })
    expect(display.tileX).toBeLessThan(centered)
    expect(display.boxes.get('info')).toBe('')
    expect(display.boxes.get('side')).toBe('NB: Heavy\n1 alert')
    expect(display.capture).toBeUndefined()
    send('click')
    expect(display.boxes.get('info')).toBe('')
    expect(display.capture).toBeUndefined()
    expect(display.paneTop[1]).toBe(display.paneTop[0])
    expect(display.images).toEqual(['288x144'])
    send('down')
    expect(display.selected).toBe('Cam 2')
    send('down')
    expect(display.selected).toBe('Cam 3')
    expect(display.tileX).toBe(centered)
    expect(display.capture).toBeUndefined()
    expect(display.bordered).toEqual(['focus'])
    send('up', 'click')
    expect(display.boxes.get('header')).toBe('I-5 · Cam 2')
    expect(display.boxes.get('info')).toMatch(/^NB: Heavy\n\nALERT:\nLane closed/)
    expect(display.capture).toBe('info')
    send('back')
    expect(display.selected).toBe('Cam 2')
    expect(display.capture).toBeUndefined()
  })

  it('puts the road report under the preview, and scrolls it once entered', () => {
    store.setRoads([{ name: 'US 2', cameras: [1, 2].map((id) => (
      { cameraID: id, title: `Cam ${id}`, imageURL: '', road: 'US 2', latitude: 47, longitude: -121 })) }])
    const report = 'Compact snow and ice on the roadway. '.repeat(6).trim()
    store.setConditions({ flow: [], alerts: [], weather: [], passes: [{
      MountainPassName: 'Stevens Pass US 2', Latitude: 47, Longitude: -121, RoadCondition: report,
      RestrictionOne: { RestrictionText: 'Traction tires advised' },
    }] })
    send('down', 'click')
    expect(display.boxes.get('info')).toMatch(/^Road: Compact[^]*(\.\.\.|…)$/)
    expect(display.boxes.get('side')).toBe('1 alert')
    send('click')
    expect(display.boxes.get('info')).toBe(`Road: ${report}`)
    expect(display.capture).toBe('info')
    send('click')
    expect(display.boxes.get('info')).toBe(`Road: ${report}\n\nALERT:\nTraction tires advised`)
  })

  it('keeps the neighbors ready, so scrolling does not wait', async () => {
    store.setRoads([road('I-5', [1, 2, 3, 4, 5, 6])])
    send('down', 'click')
    await vi.advanceTimersByTimeAsync(0)
    expect(new Set(fetched)).toEqual(new Set(['1', '2', '3', '6']))
    send('click', 'click') // expanded: ready in this size too, as are its neighbors
    expect(display.images).toHaveLength(4)
    expect(display.boxes.get('note')).toBe('')
    send('down')
    expect(display.boxes.get('note')).toBe('')
    send('up', 'back')
    await vi.advanceTimersByTimeAsync(0)
    fetched.length = 0
    const { sent } = display
    send('down')
    await vi.advanceTimersByTimeAsync(0)
    expect(display.sent).toBe(sent + 4) // the fake renderer makes four tiles
    expect(display.boxes.get('note')).toBe('')
    expect(snapshots.has('4')).toBe(true)
    send('up', 'up', 'up')
    await vi.advanceTimersByTimeAsync(0)
    expect(display.boxes.get('note')).toBe('Loading...')
    await vi.advanceTimersByTimeAsync(400)
    expect(display.boxes.get('note')).toBe('')
    expect(display.selected).toBe('Cam 5')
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
    expect(show.mock.lastCall![0].menu?.map((item) => item.name)).toEqual(['Refresh', 'Roads', 'Favorites'])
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
