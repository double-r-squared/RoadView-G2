export interface CameraEntry {
  cameraID: number
  title: string
  imageURL: string
  road: string
  latitude?: number
  longitude?: number
  milepost?: number
}

export interface Road {
  name: string
  cameras: CameraEntry[]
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
  smooth: boolean // blend the 16 brightness levels with fine dots
}

export const DEFAULT_LOOK: PictureLook = { contrast: 50, brightness: 50, sharpness: 0, smooth: true }

// What the camera preview on the glasses shows; switched in the phone settings.
export interface GlassesOptions {
  carousel: boolean // previous and next camera above and below the open one
  fade: boolean // those two fade to black instead of being evenly dim
  icons: boolean // icon beside the group name
}
