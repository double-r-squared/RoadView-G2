import type { CameraEntry } from '../types'
import { allRoads, frame, inWashington, project, roadLines, shore, snap, water, type Frame, type Line, type Point } from './geometry'

const TAP_RADIUS = 44
const DRAG_START = 8
const OVERVIEW = { width: 96, height: 130, pad: 10 }

const SVG = 'http://www.w3.org/2000/svg'
function shape(tag: string, className: string, attributes: Record<string, string | number> = {}): SVGElement {
  const node = document.createElementNS(SVG, tag)
  if (className) node.setAttribute('class', className)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value))
  return node
}

const path = (lines: Line[], scale: number, [ox, oy]: Point): string => lines.map((line) =>
  `M${line.map(([x, y]) => `${((x - ox) * scale).toFixed(1)} ${((y - oy) * scale).toFixed(1)}`).join('L')}`).join('')

// The cameras of one road on a map without names. Short roads fit and stay
// still; long ones are zoomed in, can be dragged, and get a small overview.
export class RoadMap {
  readonly element = document.createElement('div')
  private readonly svg = shape('svg', '')
  private readonly overview = shape('svg', 'overview')
  private readonly window = shape('rect', '', { rx: 2 })
  private readonly layer = shape('g', 'layer')
  private readonly dots = shape('g', '')
  private readonly here = shape('g', 'here')
  private road = ''
  private lines: Line[] = []
  private cameras: CameraEntry[] = []
  private points: Point[] = []
  private favorites = new Set<number>()
  private selected = -1
  private location: Point | null = null
  private view: (Frame & { origin: Point; width: number; height: number; overviewScale: number }) | null = null

  constructor(private readonly onSelect: (camera: CameraEntry) => void) {
    this.element.className = 'map'
    this.element.setAttribute('aria-hidden', 'true') // the arrows do the same
    this.here.append(shape('circle', 'halo', { r: 12 }), shape('circle', 'dot', { r: 6 }))
    this.element.append(this.svg, this.overview)
    new ResizeObserver(() => this.layout()).observe(this.element)
    this.listen()
  }

  show(road: string, cameras: CameraEntry[], selected: number, favorites: number[]): void {
    const redraw = road !== this.road || cameras !== this.cameras
    const moved = selected !== this.selected
    this.road = road
    this.favorites = new Set(favorites)
    this.selected = selected
    if (redraw) {
      this.cameras = cameras
      this.lines = roadLines(road)
      this.points = cameras.map((c) => c.latitude === undefined || c.longitude === undefined
        ? [NaN, NaN] : snap(project(c.latitude, c.longitude), this.lines))
      this.view = null
      this.layout()
    } else {
      this.drawDots()
      if (moved) this.keepInView()
    }
  }

  // Outside Washington nothing is shown.
  setLocation(location: Point | null): void {
    this.location = location && inWashington(location) ? location : null
    this.drawLocation()
  }

  private at([x, y]: Point): Point {
    const { origin, scale } = this.view!
    return [(x - origin[0]) * scale, (y - origin[1]) * scale]
  }

  // Also called once the map is on the page, since its size is unknown before.
  layout(): void {
    const { clientWidth: width, clientHeight: height } = this.element
    if (!width || !height || (this.view?.width === width && this.view.height === height)) return
    const known = this.points.filter(([x]) => !Number.isNaN(x))
    const fitted = frame(known, this.lines, width, height)
    const chosen = this.points[this.selectedIndex()]
    if (fitted.follows && chosen && !Number.isNaN(chosen[0])) fitted.center = chosen
    const [left, top, right, bottom] = fitted.bounds
    const overviewScale = Math.min(OVERVIEW.width / (right - left), OVERVIEW.height / (bottom - top))
    this.view = { ...fitted, origin: fitted.center, width, height, overviewScale }
    const { scale, origin, follows } = this.view
    this.layer.replaceChildren(
      shape('path', 'land', { d: path(shore, scale, origin) }),
      shape('path', 'water', { d: path(water, scale, origin) }),
      shape('path', 'road', { d: path(allRoads, scale, origin) }),
      shape('path', 'chosen', { d: path(this.lines, scale, origin) }),
      this.dots, this.here)
    this.svg.replaceChildren(this.layer)
    this.overview.toggleAttribute('hidden', !follows)
    if (follows) {
      const { pad } = OVERVIEW
      this.overview.setAttribute('width', String((right - left) * overviewScale + 2 * pad))
      this.overview.setAttribute('height', String((bottom - top) * overviewScale + 2 * pad))
      this.overview.replaceChildren(
        shape('path', '', { d: path(this.lines, overviewScale, [left - pad / overviewScale, top - pad / overviewScale]) }),
        this.window)
    }
    this.drawDots()
    this.drawLocation()
    this.place()
  }

  private selectedIndex(): number {
    return this.cameras.findIndex((c) => c.cameraID === this.selected)
  }

  private drawDots(): void {
    if (!this.view) return
    const circle = (i: number, className: string, r: number) => {
      const [cx, cy] = this.at(this.points[i])
      const favorite = this.favorites.has(this.cameras[i].cameraID) ? ' favorite' : ''
      return shape('circle', className + favorite, { cx: cx.toFixed(1), cy: cy.toFixed(1), r })
    }
    const shown = this.cameras.map((_, i) => i).filter((i) => !Number.isNaN(this.points[i][0]))
    const favorite = (i: number) => Number(this.favorites.has(this.cameras[i].cameraID))
    const chosen = this.selectedIndex()
    this.dots.replaceChildren(
      ...shown.sort((a, b) => favorite(a) - favorite(b)).map((i) => circle(i, 'camera-dot', favorite(i) ? 5.5 : 4)),
      ...(shown.includes(chosen) ? [circle(chosen, 'selected-dot', 9), circle(chosen, 'ring', 13)] : []))
  }

  private drawLocation(): void {
    if (!this.view) return
    this.here.toggleAttribute('hidden', !this.location)
    if (this.location) this.here.setAttribute('transform', `translate(${this.at(this.location).map((v) => v.toFixed(1)).join(' ')})`)
  }

  private keepInView(): void {
    const point = this.points[this.selectedIndex()]
    if (!this.view?.follows || !point || Number.isNaN(point[0])) return
    const { center, scale, width, height } = this.view
    const away = (axis: 0 | 1, size: number) => Math.abs(point[axis] - center[axis]) * scale > size / 2 - TAP_RADIUS
    if (away(0, width) || away(1, height)) this.view.center = point
    this.place()
  }

  private place(): void {
    if (!this.view) return
    const { center, width, height, scale, follows, bounds, overviewScale } = this.view
    const [x, y] = this.at(center)
    this.layer.style.transform = `translate(${width / 2 - x}px, ${height / 2 - y}px)`
    if (!follows) return
    const w = Math.max(8, (width / scale) * overviewScale)
    const h = Math.max(8, (height / scale) * overviewScale)
    this.window.setAttribute('x', String((center[0] - bounds[0]) * overviewScale + OVERVIEW.pad - w / 2))
    this.window.setAttribute('y', String((center[1] - bounds[1]) * overviewScale + OVERVIEW.pad - h / 2))
    this.window.setAttribute('width', String(w))
    this.window.setAttribute('height', String(h))
  }

  private listen(): void {
    const { element } = this
    let start: { x: number; y: number; center: Point; moved: boolean } | null = null
    element.addEventListener('pointerdown', (event) => {
      if (!this.view || !event.isPrimary) return
      start = { x: event.clientX, y: event.clientY, center: this.view.center, moved: false }
      element.setPointerCapture(event.pointerId)
    })
    element.addEventListener('pointermove', (event) => {
      if (!start || !this.view || !event.isPrimary) return
      const dx = event.clientX - start.x
      const dy = event.clientY - start.y
      if (Math.hypot(dx, dy) > DRAG_START) start.moved = true
      if (!start.moved || !this.view.follows) return
      element.classList.add('dragging')
      const { bounds: [left, top, right, bottom], scale } = this.view
      this.view.center = [
        Math.min(right, Math.max(left, start.center[0] - dx / scale)),
        Math.min(bottom, Math.max(top, start.center[1] - dy / scale)),
      ]
      this.place()
    })
    const end = (event: PointerEvent) => {
      if (!event.isPrimary) return
      const tapped = start && !start.moved && event.type === 'pointerup'
      start = null
      element.classList.remove('dragging')
      if (tapped) this.tap(event)
    }
    element.addEventListener('pointerup', end)
    element.addEventListener('pointercancel', end)
  }

  // Cameras sit close together, so a tap picks the nearest one.
  private tap(event: PointerEvent): void {
    if (!this.view) return
    const { center, scale, width, height } = this.view
    const box = this.element.getBoundingClientRect()
    const x = center[0] + (event.clientX - box.left - width / 2) / scale
    const y = center[1] + (event.clientY - box.top - height / 2) / scale
    let best = TAP_RADIUS / scale
    let hit: CameraEntry | null = null
    this.points.forEach((point, i) => {
      const distance = Math.hypot(point[0] - x, point[1] - y)
      if (distance < best) {
        best = distance
        hit = this.cameras[i]
      }
    })
    if (hit) this.onSelect(hit)
  }
}
