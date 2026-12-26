// Camera list of the California Department of Transportation (Caltrans): one CSV
// file for each of its 12 districts, without an access code.
import type { CameraEntry } from './types'

const DISTRICTS = 12
export const CALTRANS_URLS = Array.from({ length: DISTRICTS }, (_, i) =>
  `https://cwwp2.dot.ca.gov/data/d${i + 1}/cctv/cctvStatusD${String(i + 1).padStart(2, '0')}.csv`)

// Rows as records by column name. Values may be quoted, with "" for a quote.
export function parseCSV(text: string): Record<string, string>[] {
  const rows: string[][] = [[]]
  for (const [, value, end] of text.replace(/^\uFEFF/, '').matchAll(/("(?:[^"]|"")*"|[^,\r\n]*)(,|\r?\n|$)/g)) {
    rows[rows.length - 1].push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value)
    if (end !== ',') rows.push([])
  }
  const [names, ...records] = rows
  return records.filter((r) => r.length === names.length)
    .map((r) => Object.fromEntries(names.map((name, i) => [name, r[i]])))
}

const KEPT = /^(?:[NSEW]B|SR|US|I|J[NSEW]O|[NSEW]OF|OR|OC|UC|OH|IC|POC|OFR|SFOBB|PCH|JCT)$/ // directions, roads, ramps and bridges

// Each district writes names its own way: "I-5 : (175) Anaheim Boulevard",
// "TVC51 -- SR-17 : Just South Of Campbell Avenue", "(C107) SB 5 : at H Street",
// "16 - NB SR-99 S/O French Camp Road", "KER-99-AT AIRPORT DR", "Hwy 50 at Canal St".
// What is left is the place, and the direction when the name has it.
export function cameraName(name: string, route: string): string {
  const number = route.replace(/^\D+/, '')
  let direction = ''
  let place = name.replace(/\s+/g, ' ').trim()
    .replace(/^(?:\((?:C ?\d+|TPAS\d+) ?\)|T[A-Z]*\d+[A-Z]* ?--|\d+ -|[A-Z]{2,3}-\d+-)\s*/, '')
    .replace(new RegExp(`^(?:([NSEW]B)\\s+)?(?:(?:I|SR|US|Hwy)[-_\\s]*)?${number}\\b(?!-)\\s*[:/]?\\s*`, 'i'), (_, side?: string) => {
      direction = side?.toUpperCase() ?? ''
      return ''
    })
    .replace(/^\(\d+\)\s*/, '')
    .replace(/\s*\(C\d+\)$/, '')
    .replace(/\s*_\s*(?:T|B|Top)$/, '')
    .replace(/^(?:at\s+)+/i, '')
    .replace(/^[-:\s]+/, '')
  if (!place) return name.trim()
  if (/[A-Z]{4}/.test(place)) {
    place = place.replace(/\b[A-Z]{2,}\b/g, (word) => (KEPT.test(word) ? word : word[0] + word.slice(1).toLowerCase()))
  }
  place = place.replace(/\b(?:J([NSEW])O|([NSEW])\/O|([NSEW])OF)\b(?:\s+of\b)?(?=\s+(?:[a-z]|\d\d))/gi, (_, a, b, c) => `${(a ?? b ?? c).toUpperCase()} of`)
  place = place[0].toUpperCase() + place.slice(1)
  return direction && !new RegExp(`\\b${direction}\\b`).test(place) ? `${place}, ${direction}` : place
}

// Caltrans numbers its cameras by row, which can change, so the address of the
// picture makes a number that stays. These are far above WSDOT's own.
export function cameraID(url: string): number {
  let hash = 0xcbf29ce484222325n
  for (let i = 0; i < url.length; i++) hash = BigInt.asUintN(64, (hash ^ BigInt(url.charCodeAt(i))) * 0x100000001b3n)
  return 1_000_000 + Number(hash >> 13n)
}

// Some cameras have no milepost. They get that of the nearest one on their road, so
// they take their place along it.
export function fillMileposts(cameras: CameraEntry[]): CameraEntry[] {
  const known = cameras.filter((c) => c.milepost !== undefined && c.latitude !== undefined && c.longitude !== undefined)
  return cameras.map((camera) => {
    const { latitude, longitude, road } = camera
    if (camera.milepost !== undefined || latitude === undefined || longitude === undefined) return camera
    let best = Infinity
    let milepost: number | undefined
    for (const other of known) {
      if (other.road !== road) continue
      const d = Math.hypot(other.latitude! - latitude, (other.longitude! - longitude) * 0.8)
      if (d < best) [best, milepost] = [d, other.milepost]
    }
    return { ...camera, milepost }
  })
}

// Caltrans answers with a white card that says "Temporarily Unavailable" for about
// one camera in five. It is at least three quarters white; no real picture is close.
export function isOfflineCard(rgba: Uint8ClampedArray): boolean {
  let white = 0
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i] >= 248 && rgba[i + 1] >= 248 && rgba[i + 2] >= 248) white++
  return white > (rgba.length / 4) * 0.6
}

export function caltransCameras(csv: string): CameraEntry[] {
  return parseCSV(csv).flatMap((row): CameraEntry[] => {
    if (row.inService !== 'true' || !row.currentImageURL) return []
    const number = (text: string) => (text && Number.isFinite(Number(text)) ? Number(text) : undefined)
    return [{
      cameraID: cameraID(row.currentImageURL),
      title: cameraName(row.locationName, row.route),
      imageURL: row.currentImageURL,
      road: row.route || 'Other',
      place: row.nearbyPlace || undefined,
      latitude: number(row.latitude),
      longitude: number(row.longitude),
      milepost: number(row.milepost) || undefined, // 0 means unknown
    }]
  })
}
