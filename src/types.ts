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
