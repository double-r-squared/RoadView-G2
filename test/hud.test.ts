import { OsEventTypeList } from '@evenrealities/even_hub_sdk'
import { getTextWidth } from '@evenrealities/pretext'
import { describe, expect, it, vi } from 'vitest'
import { Display } from '../src/hud/display'
import { edgeBrightness, placement } from '../src/hud/images'
import { toInput } from '../src/hud/input'
import { alignRight, navText, navWindow, shortTitle } from '../src/hud/text'

const flush = () => new Promise((done) => setTimeout(done, 150))

describe('menu text', () => {
  const labels = Array.from({ length: 20 }, (_, i) => `Snoqualmie Summit East ${i}`)

  it('keeps the selection visible and every line inside the menu', () => {
    for (let i = 0; i < labels.length; i++) {
      const lines = navText(labels, i, 186, 9).split('\n')
      expect(lines.filter((l) => l.startsWith('> '))).toHaveLength(1)
      expect(lines).toHaveLength(9) // no line is wasted
      expect(lines.every((l) => l.trim())).toBe(true)
      for (const line of lines) expect(getTextWidth(line)).toBeLessThanOrEqual(186)
    }
  })

  it('reports overflow at each edge', () => {
    expect(navWindow(20, 0, 9)).toMatchObject({ start: 0, end: 8, above: false, below: true })
    expect(navWindow(20, 10, 9)).toMatchObject({ start: 7, end: 14, above: true, below: true })
    expect(navWindow(20, 19, 9)).toMatchObject({ start: 12, end: 20, above: true, below: false })
    expect(navWindow(3, 1, 9)).toMatchObject({ start: 0, end: 3, above: false, below: false })
    expect(navWindow(9, 8, 9)).toMatchObject({ start: 0, end: 9, above: false, below: false })
    expect(navWindow(0, 0, 9)).toMatchObject({ start: 0, end: 0, above: false, below: false })
  })

  it('lines up right edges', () => {
    for (const text of ['8°F', '-12°F']) expect(Math.abs(getTextWidth(alignRight(text, 76)) - 74)).toBeLessThanOrEqual(3)
    expect(alignRight('', 76)).toBe('')
  })

  it('shortens WSDOT titles', () => {
    expect(shortTitle('I-5 at MP 163.7: Spokane St')).toBe('Spokane St')
    expect(shortTitle('Stevens Pass')).toBe('Stevens Pass')
    expect(shortTitle('I-5 at MP 163.7:')).toBe('I-5 at MP 163.7:')
  })
})

describe('image placement', () => {
  it('fades the neighbors to black as set', () => {
    const at = (fade: number) => [0, 0.5, 1].map((part) => +edgeBrightness(part, fade).toFixed(3))
    expect(at(0)).toEqual([0.45, 0.45, 0.45])
    expect(at(50)).toEqual([0, 0.225, 0.45])
    expect(at(100)[1]).toBeLessThan(0.1)
    expect(at(25)[1]).toBeGreaterThan(0.225)
  })

  it('fills the frame without stretching, and keeps the time stamp', () => {
    for (const [w, h] of [[335, 249], [335, 209], [1920, 1080], [400, 900], [800, 300]]) {
      const p = placement(w, h, 384, 240)
      expect(p.w / p.h).toBeCloseTo(w / h)
      expect(p.x).toBeLessThanOrEqual(0)
      expect(p.y).toBeLessThanOrEqual(0)
      expect(p.x + p.w).toBeGreaterThanOrEqual(384 - 0.01)
      expect(p.y + p.h).toBeGreaterThanOrEqual(240 - 0.01)
    }
    const tall = placement(335, 249, 384, 240)
    expect(tall.y + tall.h).toBeCloseTo(240)
  })
})

describe('input', () => {
  it('treats a missing event type as a click', () => {
    expect(toInput({ sysEvent: {} } as never)).toEqual({ type: 'click' })
  })
  it('maps gestures and ignores the rest', () => {
    expect(toInput({ sysEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT } } as never)).toEqual({ type: 'back' })
    expect(toInput({ textEvent: { eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT } } as never)).toEqual({ type: 'down' })
    expect(toInput({ sysEvent: { eventType: OsEventTypeList.IMU_DATA_REPORT } } as never)).toBeNull()
    expect(toInput({} as never)).toBeNull()
  })
})

describe('display queue', () => {
  function setup() {
    const calls: string[] = []
    let active = 0
    const call = <T>(name: (arg: any) => string, result: T) => vi.fn(async (arg: any) => {
      expect(++active).toBe(1)
      await new Promise((done) => setTimeout(done, 5))
      active--
      calls.push(name(arg))
      return result
    })
    const bridge = {
      createStartUpPageContainer: call(() => 'create', 0),
      rebuildPageContainer: call(() => 'rebuild', true),
      textContainerUpgrade: call((a) => `text:${a.content}`, true),
      updateImageRawData: call((a) => `image:${a.containerName}`, 'success'),
    }
    return { calls, bridge, display: new Display(bridge as never) }
  }
  const box = { x: 0, y: 0, w: 100, h: 100 }
  const page = { text: [{ ...box, name: 'nav', content: 'a' }], images: [{ ...box, name: 'tile-0' }] }

  it('never overlaps calls and sends only the latest text, before images', async () => {
    const { calls, display } = setup()
    display.show(page)
    display.image('tile-0', [1])
    display.text('nav', '1')
    display.text('nav', '2')
    await flush()
    expect(calls).toEqual(['create', 'text:2', 'image:tile-0'])
  })

  it('lets one text box take the input instead of the hidden one', async () => {
    const { bridge, display } = setup()
    display.show({ ...page, capture: 'nav' })
    await flush()
    const spec = bridge.createStartUpPageContainer.mock.calls[0][0]
    expect(spec.textObject.map((t: any) => [t.containerName, t.isEventCapture])).toEqual([['nav', 1]])
    expect(spec.containerTotalNum).toBe(2)
  })

  it('sends a picture again only when it changed or the page is new', async () => {
    const { calls, display } = setup()
    display.show(page)
    display.image('tile-0', [1, 2])
    await flush()
    calls.length = 0
    display.image('tile-0', [1, 2])
    await flush()
    expect(calls).toEqual([])
    display.image('tile-0', [1, 3])
    await flush()
    expect(calls).toEqual(['image:tile-0'])
    display.show(page)
    display.image('tile-0', [1, 3])
    await flush()
    expect(calls).toEqual(['image:tile-0', 'rebuild', 'image:tile-0'])
  })

  it('drops work queued for a page that was replaced', async () => {
    const { calls, display } = setup()
    display.show(page)
    display.image('tile-0', [1])
    display.show({ text: page.text })
    display.image('tile-0', [1])
    await flush()
    expect(calls).toEqual(['create', 'rebuild'])
  })

  it('keeps going after a failed call', async () => {
    const { calls, bridge, display } = setup()
    bridge.textContainerUpgrade.mockRejectedValueOnce(new Error('boom'))
    display.show(page)
    display.text('nav', 'x')
    await flush()
    display.text('nav', 'y')
    await flush()
    expect(calls).toEqual(['create', 'text:y'])
  })
})
