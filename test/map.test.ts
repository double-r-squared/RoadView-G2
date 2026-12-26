import { afterEach, describe, expect, it, vi } from 'vitest'
import { toDisplayGrey } from '../src/hud/images'
import { LocationWatcher } from '../src/location'
import { frame, inState, project, roadLines, setMap, snap, type Point } from '../src/map/geometry'
import { MAP, routeMap } from '../src/hud/route-map'
import { DEFAULT_LOOK, type PictureLook } from '../src/types'

describe('road map', () => {
  afterEach(() => setMap('WA'))

  it('knows Washington, its water and its neighbors', () => {
    const inside = (latitude: number, longitude: number) => inState(project(latitude, longitude))
    for (const [lat, lon] of [[47.61, -122.33], [47.66, -117.43], [45.63, -122.66], [47.6, -122.42]]) expect(inside(lat, lon)).toBe(true)
    for (const [lat, lon] of [[45.52, -122.68], [43.6, -116.2], [49.28, -123.12], [0, 0]]) expect(inside(lat, lon)).toBe(false)
  })

  it('has a map for California', () => {
    setMap('CA')
    const inside = (latitude: number, longitude: number) => inState(project(latitude, longitude))
    for (const [lat, lon] of [[37.77, -122.42], [34.05, -118.24], [32.72, -117.16], [39.33, -120.18], [37.82, -122.35]]) expect(inside(lat, lon)).toBe(true)
    for (const [lat, lon] of [[39.53, -119.81], [47.61, -122.33], [32.5, -117.0]]) expect(inside(lat, lon)).toBe(false)
    // Near Donner Summit: I-80 passes within a third of a mile.
    const [x, y] = project(39.339, -120.343)
    const [sx, sy] = snap([x, y], roadLines('I-80'))
    expect(Math.hypot(sx - x, sy - y)).toBeGreaterThan(0)
    expect(Math.hypot(sx - x, sy - y)).toBeLessThan(0.5)
    const { lines } = routeMap('I-5', [], true)
    expect(lines.flat().every(([px, py]) => px >= 0 && py >= 0 && px <= MAP.width && py <= MAP.height)).toBe(true)
  })

  it('finds roads by name and puts cameras on them', () => {
    for (const name of ['Other', 'Ferries', 'Airports']) expect(roadLines(name)).toEqual([])
    for (const name of ['US 97A', 'US 395 NSC', 'SR 520']) expect(roadLines(name).length).toBeGreaterThan(0)
    expect(roadLines('US 97A')).not.toEqual(roadLines('US 97'))
    const lines = roadLines('I-90')
    expect(lines.length).toBeGreaterThan(0)
    const [x, y] = lines[0][5]
    const near = snap([x + 0.2, y + 0.2], lines)
    expect(Math.hypot(near[0] - x, near[1] - y)).toBeLessThan(0.3)
    expect(snap([x, y + 50], roadLines('Other'))).toEqual([x, y + 50])
  })

  it('fits a whole road on the glasses', () => {
    const inside = ([x, y]: Point) => x >= 0 && y >= 0 && x <= MAP.width && y <= MAP.height
    const camera = (cameraID: number, latitude?: number, longitude?: number) => ({ cameraID, title: '', imageURL: '', road: '', latitude, longitude })
    const cameras = [camera(1, 47.61, -122.33), camera(2, 47.6101, -122.33), camera(3, 47.2, -122.46), camera(4)]
    for (const nearby of [true, false]) {
      const { lines, around, dots } = routeMap('I-5', cameras, nearby)
      expect(lines.flat().every(inside)).toBe(true)
      expect(dots.every(inside)).toBe(true)
      expect(dots).toHaveLength(2) // the first two share one, the last has no position
      expect(around.length > 0).toBe(nearby)
    }
    const favorites = routeMap('Favorites', cameras, false) // not a road: the state
    expect(favorites.lines).toEqual([])
    expect(favorites.around.flat().every(inside)).toBe(true)
    for (const points of [favorites.around.flat(), routeMap('I-5', [], false).lines.flat(), routeMap('I-5', [], true).around.flat(), routeMap('I-405', [], true).lines.flat()]) {
      const xs = points.map(([x]) => x)
      expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - MAP.width / 2)).toBeLessThan(1)
    }
    expect(routeMap('Other', [camera(5)], true).dots).toEqual([])
    for (const name of ['SR 548', 'SR 20', 'US 395 NSC']) expect(routeMap(name, [], true).lines.flat().every(inside)).toBe(true)
  })

  it('shows short roads whole and follows long crowded ones', () => {
    const along = (name: string, count: number): Point[] => {
      const points = roadLines(name).flat()
      return Array.from({ length: count }, (_, i) => points[Math.floor((i * points.length) / count)])
    }
    expect(frame(along('I-405', 40), roadLines('I-405'), 358, 490).follows).toBe(false)
    expect(frame(along('I-5', 385), roadLines('I-5'), 358, 490).follows).toBe(true)
    expect(Number.isFinite(frame([], [], 358, 490).scale)).toBe(true)
  })
})

describe('location', () => {
  const setup = (first: { latitude: number; longitude: number } | null, updates = true) => {
    let push: (location: { latitude: number; longitude: number }) => void = () => {}
    const bridge = {
      getAppLocation: vi.fn(async () => first),
      startAppLocationUpdates: vi.fn(async () => updates),
      stopAppLocationUpdates: vi.fn(async () => true),
      onAppLocationChanged: (callback: typeof push) => { push = callback; return () => { push = () => {} } },
    }
    const watcher = new LocationWatcher(bridge, () => {})
    return { bridge, watcher, push: (at: { latitude: number; longitude: number }) => push(at) }
  }
  const seattle = { latitude: 47.6, longitude: -122.3 }
  const settle = () => new Promise((done) => setTimeout(done))

  it('asks only while active', async () => {
    const { bridge, watcher, push } = setup(seattle)
    expect(bridge.getAppLocation).not.toHaveBeenCalled()
    watcher.setActive(true)
    watcher.setActive(true)
    expect(watcher.state).toBe('waiting')
    await settle()
    expect(bridge.getAppLocation).toHaveBeenCalledOnce()
    expect(watcher.state).toEqual(seattle)
    push({ latitude: 48, longitude: -122 })
    expect(watcher.state).toMatchObject({ latitude: 48 })
    watcher.setActive(false)
    push(seattle)
    expect(watcher.state).toBe('off')
    expect(bridge.stopAppLocationUpdates).toHaveBeenCalled()
  })

  it('says so when the phone gives no location', async () => {
    const { watcher } = setup(null, false)
    watcher.setActive(true)
    await settle()
    expect(watcher.state).toBe('unavailable')
  })
})

describe('picture look', () => {
  const ramp = (look: Partial<PictureLook>) => {
    const data = new Uint8ClampedArray(64 * 16 * 4)
    for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = 60 + ((i / 4) % 64) * 2
    toDisplayGrey(data, 64, { ...DEFAULT_LOOK, ...look }, () => 1)
    const levels = Array.from({ length: 64 * 16 }, (_, p) => data[p * 4])
    return { levels, mean: levels.reduce((a, b) => a + b) / levels.length, span: Math.max(...levels) - Math.min(...levels) }
  }

  it('changes brightness and contrast, within 16 levels', () => {
    const normal = ramp({})
    expect(normal.levels.every((v) => v % 17 === 0)).toBe(true)
    expect(ramp({ brightness: 90 }).mean).toBeGreaterThan(normal.mean + 20)
    expect(ramp({ brightness: 10 }).mean).toBeLessThan(normal.mean - 20)
    expect(ramp({ contrast: 0 }).span).toBeLessThan(normal.span)
    expect(ramp({ contrast: 100 }).span).toBeGreaterThan(normal.span)
  })

  it('sharpens edges only', () => {
    const edge = (sharpness: number) => {
      const data = new Uint8ClampedArray(20 * 9 * 4)
      for (let p = 0; p < 180; p++) data.fill(p % 20 < 10 ? 100 : 150, p * 4, p * 4 + 3)
      toDisplayGrey(data, 20, { ...DEFAULT_LOOK, contrast: 0, sharpness }, () => 1)
      // Averaged over four rows, which evens out the shading dots.
      return [5, 9, 10, 14].map((x) => [2, 3, 4, 5].reduce((sum, y) => sum + data[(y * 20 + x) * 4], 0) / 4)
    }
    const [flat, dark, bright, flatBright] = edge(100)
    expect(dark).toBeLessThan(flat)
    expect(bright).toBeGreaterThan(flatBright)
    expect(edge(0)[0]).toBe(flat)
  })
})
