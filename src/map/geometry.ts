import data from './map-data.json' // built by tools/map-data.py

// Positions on the map are miles east and south of latitude and longitude 0,
// scaled for the middle of Washington.
export type Point = [x: number, y: number]
export type Line = Point[]

const MILES_NORTH = 69.05
const MILES_EAST = 69.17 * Math.cos((47.4 * Math.PI) / 180)
const MAX_SNAP = 1.5 // miles
const MIN_SPAN = 2 // miles, for groups in one spot
const MAX_SCALE = 60 // px per mile
const FOLLOW_SCALE = 12
const MARGIN = 56
const DOT = 14 // px; cameras closer than this share a spot

export const project = (latitude: number, longitude: number): Point => [longitude * MILES_EAST, -latitude * MILES_NORTH]

function decode(line: number[]): Line {
  let longitude = 0
  let latitude = 0
  const points: Line = []
  for (let i = 0; i < line.length; i += 2) {
    longitude += line[i]
    latitude += line[i + 1]
    points.push(project(latitude / 1e4, longitude / 1e4))
  }
  return points
}

const roads = new Map(Object.entries(data.roads).map(([name, lines]) => [name, lines.map(decode)]))
const border = decode(data.border)
export const shore: Line[] = data.shore.map(decode)
export const water: Line[] = data.water.map(decode) // islands are outlines inside others
export const allRoads: Line[] = [...roads.values()].flat()

// "I-5", "US 97A" and "US 395 NSC" are roads; "Ferries" is not.
export function roadLines(name: string): Line[] {
  return roads.get(name.replace(/^(I|US|SR)[-\s]*/, '')) ?? []
}

export function inWashington([x, y]: Point): boolean {
  let inside = false
  border.forEach(([ax, ay], i) => {
    const [bx, by] = border[(i || border.length) - 1]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
  })
  return inside
}

// Puts a camera on the line of its own road.
export function snap([x, y]: Point, lines: Line[]): Point {
  let best = MAX_SNAP
  let result: Point = [x, y]
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1]
      const dx = line[i][0] - ax
      const dy = line[i][1] - ay
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
      const p: Point = [ax + t * dx, ay + t * dy]
      const distance = Math.hypot(p[0] - x, p[1] - y)
      if (distance < best) {
        best = distance
        result = p
      }
    }
  }
  return result
}

export interface Frame {
  scale: number // px per mile
  center: Point
  follows: boolean // too long or crowded to show at once: the map moves
  bounds: [left: number, top: number, right: number, bottom: number]
}

export function frame(cameras: Point[], lines: Line[], width: number, height: number): Frame {
  const points = [...cameras, ...lines.flat()]
  if (!points.length) points.push(...border)
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const bounds: Frame['bounds'] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  const [left, top, right, bottom] = bounds
  const fit = Math.max(0.1, Math.min(
    (width - MARGIN) / Math.max(right - left, MIN_SPAN), (height - MARGIN) / Math.max(bottom - top, MIN_SPAN), MAX_SCALE))
  const spots = new Set(cameras.map(([x, y]) => `${Math.round((x * fit) / DOT)},${Math.round((y * fit) / DOT)}`)).size
  const follows = lines.length > 0 && fit < 7 && spots < cameras.length * 0.3
  return { scale: follows ? FOLLOW_SCALE : fit, center: [(left + right) / 2, (top + bottom) / 2], follows, bounds }
}
