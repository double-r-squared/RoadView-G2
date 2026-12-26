import type { StateID } from '../states'
import california from './california.json' // all built by tools/map-data.py
import illinois from './illinois.json'
import iowa from './iowa.json'
import kentucky from './kentucky.json'
import newMexico from './new-mexico.json'
import washington from './washington.json'

// Positions on the map are miles east and south of latitude and longitude 0,
// scaled for the middle of the state.
export type Point = [x: number, y: number]
export type Line = Point[]

const MILES_NORTH = 69.05
const milesEast = (latitude: number) => 69.17 * Math.cos((latitude * Math.PI) / 180)
const MAX_SNAP = 1.5 // miles
const MIN_SPAN = 2 // miles, for groups in one spot
const MAX_SCALE = 60 // px per mile
const FOLLOW_SCALE = 12
const MARGIN = 56
const DOT = 14 // px; cameras closer than this share a spot

interface StateMap {
  east: number // miles in a degree of longitude
  roads: Map<string, Line[]>
  allRoads: Line[]
  shore: Line[]
  water: Line[] // islands are outlines inside others
  border: Line
}

function decode(line: number[], east: number): Line {
  let longitude = 0
  let latitude = 0
  const points: Line = []
  for (let i = 0; i < line.length; i += 2) {
    longitude += line[i]
    latitude += line[i + 1]
    points.push([(longitude / 1e4) * east, (-latitude / 1e4) * MILES_NORTH])
  }
  return points
}

interface Source { data: { roads: Record<string, number[][]>; shore: number[][]; water: number[][]; border: number[] }; middle: number }
const SOURCES: Record<StateID, Source> = {
  WA: { data: washington, middle: 47.4 },
  CA: { data: california, middle: 37.3 },
  IL: { data: illinois, middle: 40 },
  IA: { data: iowa, middle: 42 },
  KY: { data: kentucky, middle: 37.8 },
  NM: { data: newMexico, middle: 34.4 },
}
const loaded = new Map<StateID, StateMap>()

function load(state: StateID): StateMap {
  const known = loaded.get(state)
  if (known) return known
  const { data, middle } = SOURCES[state]
  const east = milesEast(middle)
  const lines = (list: number[][]) => list.map((line) => decode(line, east))
  const roads = new Map(Object.entries(data.roads).map(([name, list]) => [name, lines(list)]))
  const map = { east, roads, allRoads: [...roads.values()].flat(), shore: lines(data.shore), water: lines(data.water), border: decode(data.border, east) }
  loaded.set(state, map)
  return map
}

// The map of the chosen state; the store sets it before it loads the cameras.
export let map = load('WA')
export function setMap(state: StateID): void {
  map = load(state)
}

export const project = (latitude: number, longitude: number): Point => [longitude * map.east, -latitude * MILES_NORTH]

// "I-5", "US 97A" and "US 395 NSC" are roads; "Ferries" is not. Where two roads can
// share a number, the map has their whole names.
export function roadLines(name: string): Line[] {
  return map.roads.get(name) ?? map.roads.get(name.replace(/^(I|US|SR)[-\s]*/, '')) ?? []
}

// The interstate a camera without a road name looks at, or null if none is close.
// Where two run together, the lower number.
export function nearestInterstate(state: StateID, latitude?: number, longitude?: number): string | null {
  if (latitude === undefined || longitude === undefined) return null
  const { east, roads } = load(state)
  const at: Point = [longitude * east, -latitude * MILES_NORTH]
  const near = [...roads].filter(([name]) => name.startsWith('I-')).map(([name, lines]) => {
    const [x, y] = snap(at, lines)
    const miles = Math.hypot(x - at[0], y - at[1])
    return { name, number: Number(name.slice(2)), miles: miles || Infinity } // snap returns the point itself when none is close
  })
  const best = Math.min(...near.map((r) => r.miles))
  if (best > 0.6) return null
  return near.filter((r) => r.miles < best + 0.15).sort((a, b) => a.number - b.number)[0].name
}

export function inState([x, y]: Point): boolean {
  let inside = false
  map.border.forEach(([ax, ay], i) => {
    const [bx, by] = map.border[(i || map.border.length) - 1]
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
  if (!points.length) points.push(...map.border)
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
