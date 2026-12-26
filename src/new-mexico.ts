// Camera list behind New Mexico's road map (nmroads.com), without an access code.
import { base, inOrder, list, upper } from './arcgis'
import type { CameraEntry } from './types'

export const NEW_MEXICO_URL = 'https://servicev5.nmroads.com/RealMapWAR/GetCameraInfo'

export interface NewMexicoCamera {
  title: string
  grouping: string
  lat: number
  lon: number
  enabled: boolean
  snapshotFile: string
}

const HIGHWAY = /^(I-|US |NM )(\d+)(?:\/\d+)?/
const STREETS: Record<string, string> = { Coors: 'Coors Blvd', 'Paseo del Norte': 'Paseo del Norte', Tramway: 'Tramway Blvd' }

// "I-25 NB @ Lohman", "I-40 @ Sedillo Hill WB", "I-10 Lordsburg @ MM 12", "PDN EB @ Edith".
export function newMexicoName(name: string): { road: string; title: string } {
  const text = name.replace(/\s+/g, ' ').trim().replace(/\bPDN\b|Paseo Del Norte/, 'Paseo del Norte').replace(/(\d)Th\b/, '$1th')
  const junction = /^(.+?) \/ (.+?) Interchange (I-\d+)$/.exec(text)
  if (junction) return { road: junction[3], title: `${junction[1]}/${junction[2]} interchange` }
  const highway = HIGHWAY.exec(text)
  const street = Object.keys(STREETS).find((s) => text.startsWith(`${s} `))
  if (!highway && !street) return { road: 'Other', title: text.replace(' @ ', ' at ') }
  let side = ''
  const place = text.slice((highway?.[0] ?? street)!.length)
    .replace(/^ ?([NSEW]B)\b|,? ([NSEW]B)$/, (_, a, b) => {
      side = a ?? b
      return ''
    })
    .replace(/ @ MM ?(\d+)/, ', mile $1')
    .replace(/^\s*@ /, '')
    .replace(' @ ', ' at ')
    .trim()
  return { road: highway ? highway[1] + highway[2] : STREETS[street!], title: list(upper(place) || text, side) }
}

export function newMexicoCameras(cameras: NewMexicoCamera[]): CameraEntry[] {
  return inOrder(cameras.filter((c) => c.enabled && c.snapshotFile).map((c) => ({
    ...base(c.snapshotFile, c.lat, c.lon),
    ...newMexicoName(c.title),
    place: / Area$|^Las Cruces$/.test(c.grouping) ? c.grouping.replace(' Area', '') : undefined,
  })))
}
