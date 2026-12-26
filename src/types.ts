export interface CameraEntry {
  cameraID: number
  title: string
  imageURL: string
  road: string
  place?: string // town, when the title leaves it out
  latitude?: number
  longitude?: number
  milepost?: number
}

export interface Road {
  name: string
  cameras: CameraEntry[]
}

export function groupByRoad(cameras: CameraEntry[]): Road[] {
  const roads = new Map<string, CameraEntry[]>()
  for (const camera of cameras) {
    const list = roads.get(camera.road)
    if (list) list.push(camera)
    else roads.set(camera.road, [camera])
  }
  return [...roads]
    .map(([name, cameras]) => ({ name, cameras }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
}

export type Theme = 'light' | 'dark' | 'system'

export type LoadStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string }

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// How pictures are prepared for the glasses; adjusted in the phone settings.
export interface PictureLook {
  contrast: number // 0 to 100
  brightness: number // 0 to 100
  sharpness: number // 0 to 100
  fade: number // 0 to 100, of the previous and next camera in the preview
}

export const DEFAULT_LOOK: PictureLook = { contrast: 50, brightness: 50, sharpness: 0, fade: 50 }

// What the camera preview on the glasses shows; switched in the phone settings.
export interface GlassesOptions {
  carousel: boolean // previous and next camera above and below the open one
  icons: boolean // icon beside the group name
  title: boolean // selected camera's name beside the group name, above the carousel
  nearby: boolean // other roads around the one on the road list's map
  // Picture sizes, 25 to 100 percent; less is faster to send.
  preview: number // in the list, with the previous and next one
  full: number // expanded
  neighbors: number // part of the previous and next picture that shows, 15 to 100 percent
}
