import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Display, Page } from '../src/hud/display'
import { Hud } from '../src/hud/hud'
import { Store } from '../src/store'
import type { Road } from '../src/types'

vi.mock('../src/hud/images', () => ({
  blankTile: async () => [0],
  renderTiles: async () => [[1], [1], [1], [1]],
}))
vi.mock('../src/api', () => ({
  cachedSnapshot: () => ({ image: {}, fetchedAt: 0 }),
  fetchSnapshot: async () => ({ image: {}, fetchedAt: 0 }),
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
  show(page: Page) {
    this.boxes = new Map(page.text.map((b) => [b.name, b.content]))
    this.bordered = page.text.filter((b) => b.border).map((b) => b.name)
    this.images = (page.images ?? []).map((b) => `${b.w}x${b.h}`)
  }
  text(name: string, content: string) {
    if (this.boxes.has(name)) this.boxes.set(name, content)
  }
  image() {}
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
    expect(display.images).toEqual(['288x108', '288x108'])
    expect(display.boxes.get('header')).toBe('I-90')
    expect(display.bordered).toEqual(['nav'])
    send('click')
    expect(display.bordered).toEqual(['focus'])
    send('down')
    expect(display.selected).toBe('Cam 5')
    expect(display.bordered).toEqual(['focus'])
    send('up', 'click')
    expect(display.images).toEqual(Array(4).fill('192x126'))
    expect(display.boxes.get('header')).toBe('Cam 4 · I-90')
    send('down')
    expect(display.boxes.get('header')).toBe('Cam 5 · I-90')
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
