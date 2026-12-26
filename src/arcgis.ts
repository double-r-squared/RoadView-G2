// Camera lists that states publish as an open map layer, without an access code:
// Iowa, Illinois and Kentucky. Each names its cameras its own way; what is left is
// the place, as in caltrans.ts.
import { cameraID } from './caltrans'
import { nearestInterstate } from './map/geometry'
import { groupByRoad, type CameraEntry } from './types'

type Row = Record<string, string | number | null>

const layer = (path: string, fields: string) =>
  `https://${path}/FeatureServer/0/query?where=1%3D1&outFields=${fields}&returnGeometry=false&resultType=standard&f=json`

const text = (value: string | number | null | undefined) => String(value ?? '').replace(/\s+/g, ' ').trim()
export const upper = (word: string) => (word ? word[0].toUpperCase() + word.slice(1) : word)
export const list = (...parts: string[]) => parts.filter(Boolean).join(', ')
const mile = (number: string) => `Mile ${Number(number)}`

// ─── Iowa ────────────────────────────────────────────────────────────────────

// "DM - I-35 @ MM 65 (Cumming Ave)", "RWIS - US 34 MM 49 @ Red Oak" with the view in
// the second name, "Rest Area: I-80 EB MM 270 near Wilton" and "WWD - I-35 @ US 34 (55)".
const CODE = /^(?:IWZ )?(?=\S*\d)[A-Z\d]+$/ // "55", "TT02", "D2TV01"

export function iowaName(name: string, view: string): string {
  const side = /^R\d+: (.+)$/.exec(view)?.[1] ?? (view !== name ? / - ([^-]+)$/.exec(view)?.[1] : '') ?? ''
  const stop = /^(Rest Area|Parking Only|Weigh Station)(?::| -) I-\d+ (\S+) MM [\d.]+ near (.+)$/.exec(name)
  if (stop) return list(`${stop[3]} ${stop[1].replace(' Only', '').toLowerCase()}`, side, stop[2])
  const weather = /^RWIS - .+? @ (.+?)(?: (?:I-|US ?|IA ?)\d+)?(?: \(mini\))?$/.exec(name)
  if (weather) return list(weather[1], side)
  const rest = name.replace(/^(?:[A-Z]{1,4}\d?) - /, '').replace(/ ?- ?[A-Z]$/, '')
  const inside = /\((.+)\)$/.exec(rest)?.[1].replace(/ ?- ?\d+$/, '') ?? ''
  if (inside && !CODE.test(inside)) return upper(inside)
  const place = inside ? rest.replace(/ ?\([^(]*\)$/, '') : rest
  const at = /^(.+?) @ (?:MM ([\d.]+))?(.*)$/.exec(place)
  if (!at) return place
  if (at[2]) return at[3].trim() ? upper(at[3].trim()) : mile(at[2])
  return /^(?:I-|US |IA )\d/.test(at[1]) ? upper(at[3]) : `${at[1]} at ${at[3]}`
}

function iowa(row: Row): CameraEntry | null {
  const name = text(row.Desc_)
  const highway = /\b(?:I-|US |IA )\d+/
  const region = text(row.REGION)
  return {
    ...base(row.ImageURL, row.latitude, row.longitude),
    title: iowaName(name, text(row.ImageName)),
    road: highway.exec(text(row.Route))?.[0] ?? highway.exec(name.split('@')[0])?.[0] ?? 'Other',
    place: /RWIS|WWD|IWZ|\d/.test(region) ? undefined : region,
    milepost: Number(row.linear_reference) || undefined,
  }
}

// ─── Kentucky ────────────────────────────────────────────────────────────────

const KY_ROAD = /^(?:I-71\/I-75|(?:I-|US ?|KY ?)\d+[A-Z]?(?: ALT\b)?|(?:WK|Bluegrass|Mountain|Natcher|Louie B Nunn) (?:Pkwy|Parkway))/

function kentuckyRoad(row: Row): string {
  const name = KY_ROAD.exec(text(row.highway))?.[0] || KY_ROAD.exec(text(row.description))?.[0] || 'Other'
  // I-71 and I-75 share a stretch, with the mileposts of I-75.
  if (/^I-71\/(I-)?75/.test(text(row.highway)) || name === 'I-71/I-75') return 'I-75'
  return name.replace(/^(US|KY) ?/, '$1 ').replace(' ALT', 'A')
}

// "I-264 at Newburg Rd.", "I-65 NB @ MP 22.3 - at US 231", "I-64 at the 5.3 MM",
// "I-75 SB @ 35.6 - Laurel Co.", "KY80 EB @ MP 26.5".
export function kentuckyName(name: string): string {
  let side = ''
  let number = ''
  const place = name.replace(KY_ROAD, '').replace(/ - I-\d+(?= [NSEW]B)/, '')
    .replace(/^ ([NSEW]B|East|West|North|South)\b(?! of)/, (_, d: string) => {
      side = d
      return ''
    })
    .replace(/(?:(?:@|at|on)\s+)?(?:the\s+)?(?:\b(?:MP|MM|Mile) (\d+(?:\.\d+)?)|(\d+(?:\.\d+)?) MM\b|(?<=@ )(\d+\.\d+))/, (_, a, b, c) => {
      number = a ?? b ?? c
      return ''
    })
    .replace(/^(?:[-@\s]|at\b)+|[-@\s]+$|\s*-?\s*\w+ Co\.?$/g, '')
    .replace(/^(?:[-@\s]|at\b)+/, '')
  return list(place ? upper(place) : number ? mile(number) : name, place && place.includes(side) ? '' : side)
}

function kentucky(row: Row): CameraEntry | null {
  if (row.state !== 'Kentucky' || row.status !== 'Online') return null // the others are Indiana's
  const road = kentuckyRoad(row)
  const milepost = Number(row.milemarker) || undefined
  return {
    ...base(text(row.snapshot).replace('http://www.trimarc', 'https://www.trimarc'), row.latitude, row.longitude),
    title: kentuckyName(text(row.description)),
    road,
    place: row.county ? `${text(row.county)} County` : undefined,
    milepost: road === 'I-75' && text(row.highway) === 'I-71/75' && (milepost ?? 0) < 100 ? undefined : milepost,
  }
}

// ─── Illinois ────────────────────────────────────────────────────────────────

const IL_ROAD = /^(I-|US[ -]|IL )(\d+)(?:[/-](?:I-|US |IL )?\d+)*(?: \([^)]*\))?(?: [NSEW]B)?/i
const COUNTIES: Record<string, string> = { LAKECOUNTY: 'Lake County', DUPAGECOUNTY: 'DuPage County', KANECOUNTY: 'Kane County' }

// "US 12 at Cuba", "IL 40 (Knoxville Ave.) at Adams", "I-80 WB at Mile Post 65.8",
// "ED-002A (Devon) HD", "s/o Biesterfield Rd.". One place has a camera for each direction.
export function illinoisName(name: string, direction: string): string {
  const place = name.replace(IL_ROAD, '')
    .replace(/\s*\((?:cell|wireless)\)|\s+HD$|^HD\s+/gi, '')
    .replace(/^[A-Z]{2}-?\d+[A-Z]? \((.+)\)$/, '$1')
    .replace(/\s*\(mile ?post [\d.]+\)$/i, '')
    .replace(/^\s*(?:at|@|&|and)\s+/, '')
    .replace(/^mile ?post ([\d.]+)(?: \((.+)\))?$/i, (_, number, where) => (where ? upper(where) : mile(number)))
    .replace(/\b([nsew])\/o\b/gi, (_, d: string) => `${d.toUpperCase()} of`)
    .trim()
  return list(upper(place) || name, direction === 'NONE' ? '' : direction)
}

function illinois(row: Row): CameraEntry | null {
  const name = text(row.CameraLocation).replace(/^I-5I-/, 'I-') // their typo
  const where = base(row.SnapShot, row.y, row.x)
  const owner = /id=IL-(\w+)/.exec(text(row.ImgPath))?.[1]
  if (!owner) return null // Iowa's
  const road = IL_ROAD.exec(name)
  // Chicago's expressway cameras have the name of the cross street only.
  const expressway = owner === 'IDOTD1' || owner === 'ISTHA' ? nearestInterstate('IL', where.latitude, where.longitude) : null
  return {
    ...where,
    title: illinoisName(name, text(row.CameraDirection)),
    road: road ? road[1].toUpperCase().replace('US-', 'US ') + road[2] : expressway ?? COUNTIES[owner] ?? 'Other',
    place: road ? COUNTIES[owner] : undefined,
  }
}

// Without mileposts: along the direction the road mostly runs, west to east or south to north.
export function inOrder(cameras: CameraEntry[]): CameraEntry[] {
  return groupByRoad(cameras).flatMap(({ name: road, cameras: list }) => {
    const range = (values: number[]) => Math.max(...values) - Math.min(...values)
    const east = range(list.map((c) => c.longitude ?? 0)) * 0.75 > range(list.map((c) => c.latitude ?? 0))
    const at = (c: CameraEntry) => Math.round((east ? c.longitude ?? 0 : c.latitude ?? 0) * 1000)
    const streets = !/\d/.test(road)
    return list.sort((a, b) => (streets ? 0 : at(a) - at(b)) || a.title.localeCompare(b.title, 'en', { numeric: true }))
  })
}

// ─────────────────────────────────────────────────────────────────────────────

export function base(url: string | number | null, latitude: string | number | null, longitude: string | number | null) {
  return { cameraID: cameraID(text(url)), imageURL: text(url), latitude: Number(latitude) || undefined, longitude: Number(longitude) || undefined }
}

export const LAYERS = {
  IA: {
    url: layer('services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/Traffic_Cameras_View', 'Desc_,ImageName,ImageURL,Route,REGION,linear_reference,latitude,longitude'),
    read: iowa,
  },
  IL: {
    url: layer('services2.arcgis.com/aIrBD8yn1TDTEXoz/arcgis/rest/services/TrafficCamerasTM_Public', 'CameraLocation,CameraDirection,ImgPath,SnapShot,x,y'),
    read: illinois,
  },
  KY: {
    url: layer('services2.arcgis.com/CcI36Pduqd0OR4W9/arcgis/rest/services/trafficCamerasCur_Prd', 'description,highway,county,state,status,milemarker,snapshot,latitude,longitude'),
    read: kentucky,
  },
}

export function layerCameras(state: keyof typeof LAYERS, rows: Row[]): CameraEntry[] {
  const cameras = rows.flatMap((row) => LAYERS[state].read(row) ?? []).filter((c) => c.imageURL)
  return state === 'IL' ? inOrder(cameras) : cameras
}
