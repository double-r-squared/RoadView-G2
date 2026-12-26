import { shortTitle } from './hud/text'
import type { CameraEntry, Road } from './types'

const SHORT: Record<string, string> = {
  street: 'st', avenue: 'ave', road: 'rd', boulevard: 'blvd', drive: 'dr', highway: 'hwy', mount: 'mt', junction: 'jct',
}

// "I-90", "i 90" and "I90" all become "i90"; "Highway 2" becomes "2".
function words(text: string): string[] {
  return text.toLowerCase()
    .replace(/\b(i|sr|us|il|ia|ky|nm)[\s-]*(\d+)/g, '$1$2')
    .replace(/\b(?:interstate|highway|hwy|state route|route)\s+(\d+)/g, '$1')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => SHORT[w] ?? w)
}

// Mileposts are left out, or "90" would find cameras at MP 90 on other roads.
function cameraWords(camera: CameraEntry): string[] {
  const road = words(camera.road)
  const numbers = road.flatMap((w) => /^(?:i|sr|us|il|ia|ky|nm)(\d+)$/.exec(w)?.[1] ?? [])
  return [...road, ...numbers, ...words(shortTitle(camera.title)), ...words(camera.place ?? '')]
}

const matches = (query: string[], target: string[]) => query.every((q) => target.some((w) => w.startsWith(q)))

// Every query word must start a word of the camera's road or title. Whole-word
// matches come first, so "US 2" lists US 2 before US 20, then cameras on the
// road that was named before those that only look at it from another one.
export function searchCameras(roads: Road[], query: string): CameraEntry[] {
  const wanted = words(query)
  if (!wanted.length) return []
  const count = (target: string[]) => wanted.filter((q) => target.includes(q)).length
  return roads.flatMap((r) => r.cameras).flatMap((camera) => {
    const target = cameraWords(camera)
    return matches(wanted, target) ? [{ camera, exact: count(target), road: count(words(camera.road)) }] : []
  }).sort((a, b) => b.exact - a.exact || b.road - a.road).map((m) => m.camera)
}

export function searchRoads(roads: Road[], query: string): Road[] {
  const wanted = words(query)
  if (!wanted.length) return []
  return roads.filter((r) => matches(wanted, cameraWords({ cameraID: 0, title: '', imageURL: '', road: r.name })))
}

const FILLER = new Set(('a an and at camera cameras can find for go in me near of on open please search see show '
  + 'the to traffic you').split(' '))

const UNITS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen '
  + 'seventeen eighteen nineteen'
const NUMBERS = new Map<string, number>([
  ...UNITS.split(' ').map((w, i) => [w, i] as const),
  ...'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((w, i) => [w, (i + 2) * 10] as const),
  ['oh', 0],
])

// Road numbers as people say them: "five twenty" is 520, "four oh five" is 405.
function digits(text: string): string {
  const out: string[] = []
  let number = ''
  let tens = false // the last word was "twenty" to "ninety"
  for (const word of text.split(/[\s-]+/)) {
    const value = NUMBERS.get(word)
    if (value === undefined) {
      if (number) out.push(number)
      number = ''
      out.push(word)
    } else {
      number = tens && value > 0 && value < 10 ? number.slice(0, -1) + value : number + value
    }
    tens = value !== undefined && value >= 20
  }
  return [...out, number].join(' ').trim()
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]))
    }
    row = next
  }
  return row[b.length]
}

// The closest place name to a misheard word: one letter off, or two if long.
function closest(word: string, names: Set<string>): string | null {
  const allowed = word.length >= 8 ? 2 : word.length >= 5 ? 1 : 0
  let best: string | null = null
  let score = allowed + 1
  for (const name of names) {
    if (Math.abs(name.length - word.length) >= score || /\d/.test(name)) continue
    const d = distance(word, name)
    if (d < score) [best, score] = [name, d]
  }
  return best
}

// Turns what was heard into a query that finds something, or ''. Tries all the
// words, then numbers written as digits, then misheard names corrected, then the
// most specific single word.
export function spokenQuery(roads: Road[], heard: string): string {
  const text = heard.toLowerCase()
    .replace(/[.,!?"]/g, '')
    .replace(/\beye[\s-]+(?=\w)/g, 'i ')
    .replace(/\bu\s?s\s+(?=\w)/g, 'us ')
    .replace(/\bs\s?r\s+(?=\w)/g, 'sr ')
  const strip = (s: string) => s.split(/\s+/).filter((w) => w && !FILLER.has(w)).join(' ')
  const phrases = [strip(text), strip(digits(text))]
  const exact = phrases.find((q) => searchCameras(roads, q).length)
  if (exact) return exact
  const names = new Set(roads.flatMap((r) => r.cameras).flatMap(cameraWords))
  phrases.push(words(phrases[1]).map((w) => closest(w, names) ?? w).join(' '))
  const single = phrases.flatMap((p) => words(p)).filter((w) => w.length > 3 || /\d/.test(w))
    .sort((a, b) => b.length - a.length)
  return [...phrases, ...single].find((q) => searchCameras(roads, q).length) ?? ''
}
