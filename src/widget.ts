// What the Dashboard widget needs to know about its cameras. The Even app
// sends it to the Worker (worker/src/widget.ts) on every refresh.
import { fit, shortTitle } from './hud/text'
import type { CameraEntry } from './types'

export const WIDGET_CAMERAS = 2
const NAME_W = 320 // the Worker shortens it further to fit beside the picture

export interface WidgetCamera {
  name: string
  road: string
  url: string
  at?: [latitude: number, longitude: number, milepost?: number]
}

// Which favorites the widget shows, by camera ID.
export interface WidgetChoice {
  first: number // 0: the first favorite
  second: number // 0: the next favorite, -1: none
}
export const NO_SECOND = -1

// A camera that is no longer a favorite gives way to the next favorite.
export function chosenCameras(favorites: readonly CameraEntry[], choice: WidgetChoice): CameraEntry[] {
  const first = favorites.find((c) => c.cameraID === choice.first) ?? favorites[0]
  const others = favorites.filter((c) => c !== first)
  const second = choice.second === NO_SECOND ? undefined : others.find((c) => c.cameraID === choice.second) ?? others[0]
  return [first, second].filter((c) => c !== undefined)
}

export function widgetCameras(cameras: readonly CameraEntry[]): string {
  return JSON.stringify(cameras.slice(0, WIDGET_CAMERAS).map((c): WidgetCamera => ({
    name: fit(`${c.road}: ${shortTitle(c.title)}`, NAME_W),
    road: c.road,
    url: c.imageURL,
    at: c.latitude && c.longitude ? [c.latitude, c.longitude, c.milepost] : undefined,
  })))
}
