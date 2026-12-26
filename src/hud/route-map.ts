import { map, project, roadLines, snap, type Line, type Point } from '../map/geometry'
import type { CameraEntry } from '../types'
import { makeCanvas, toPNG } from './images'

// A road on black, for the road list. Black costs almost nothing to send.
export const MAP = { width: 288, height: 144 } // the largest single image
const MARGIN = 8
const MIN_SPAN = 2 // miles, for groups in one spot
const DOT = 3 // radius
const DOT_GAP = 11 // cameras closer than this share a dot
const SMALLEST_SHORE = 12 // px; smaller islands are only clutter

// Brightness, 0-15.
const NEARBY = 4
const SHORE = 6
const ROAD = 9
const CAMERA = 15

export interface RouteMap {
  lines: Line[] // the road, in pixels like everything else
  around: Line[] // dimmer: other roads, or the shoreline
  dots: Point[]
}

function bounds(points: Point[]) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of points) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  return { left, top, width: right - left, height: bottom - top }
}

// Fits the whole road in the middle, alone or with the roads nearby.
// Groups that are not a road, such as Favorites, get the state's outline.
export function routeMap(name: string, cameras: CameraEntry[], nearby: boolean): RouteMap {
  const road = roadLines(name)
  const isRoad = road.length > 0
  const points = cameras.flatMap(({ latitude, longitude }) =>
    latitude === undefined || longitude === undefined ? [] : [snap(project(latitude, longitude), road)])
  const area = bounds(isRoad ? [...road.flat(), ...points] : map.shore.flat())
  const scale = Math.min(
    (MAP.width - 2 * MARGIN) / Math.max(area.width, MIN_SPAN), (MAP.height - 2 * MARGIN) / Math.max(area.height, MIN_SPAN))
  // When all of the state fits, it stays in the middle, where the outline is too.
  const state = bounds(map.allRoads.flat())
  const middle = isRoad && nearby && state.width * scale <= MAP.width - 2 * MARGIN ? state : area
  const x0 = MAP.width / 2 - (middle.left + middle.width / 2 - area.left) * scale
  const y0 = (MAP.height - area.height * scale) / 2
  const at = ([x, y]: Point): Point => [(x - area.left) * scale + x0, (y - area.top) * scale + y0]
  const place = (lines: Line[]) => lines.map((line) => line.map(at))

  const dots: Point[] = []
  for (const [x, y] of points.map(at)) {
    if (dots.every((dot) => Math.hypot(dot[0] - x, dot[1] - y) >= DOT_GAP)) dots.push([x, y])
  }
  const around = !isRoad ? place(map.shore).filter((line) => {
    const { width, height } = bounds(line)
    return Math.max(width, height) >= SMALLEST_SHORE
  }) : nearby ? place(map.allRoads) : []
  return { lines: place(road), around, dots }
}

export function renderRouteMap(name: string, cameras: CameraEntry[], nearby: boolean): Promise<number[]> {
  const { lines, around, dots } = routeMap(name, cameras, nearby)
  const [canvas, ctx] = makeCanvas(MAP.width, MAP.height)
  const color = (level: number) => `rgb(${level * 17} ${level * 17} ${level * 17})`
  const stroke = (paths: Line[], width: number, level: number) => {
    ctx.beginPath()
    for (const path of paths) path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.lineWidth = width
    ctx.strokeStyle = color(level)
    ctx.stroke()
  }
  const circles = (radius: number, level: number) => {
    ctx.fillStyle = color(level)
    for (const [x, y] of dots) {
      ctx.beginPath()
      ctx.arc(x, y, radius, 0, 2 * Math.PI)
      ctx.fill()
    }
  }
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, MAP.width, MAP.height)
  ctx.lineCap = ctx.lineJoin = 'round'
  stroke(around, 1, lines.length ? NEARBY : SHORE)
  stroke(lines, 3, ROAD)
  circles(DOT + 1.5, 0) // sets the dots apart from the road
  circles(DOT, CAMERA)
  return toPNG(canvas)
}
