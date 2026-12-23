// Traffic flow, weather, mountain pass reports and alerts near a camera, all
// from the WSDOT Traveler Information API.
import { getJSON } from './api'
import { log } from './debug'
import { errorText, type CameraEntry } from './types'

interface Location {
  RoadName?: string | null
  Direction?: string | null
  MilePost?: number | null
  Latitude?: number | null
  Longitude?: number | null
}

export interface FlowStation {
  FlowReadingValue: number | string // the docs show both forms
  FlowStationLocation?: Location | null
  Time?: string | null
}

export interface HighwayAlert {
  EventCategory?: string | null
  EventStatus?: string | null
  HeadlineDescription?: string | null
  StartRoadwayLocation?: Location | null
  EndRoadwayLocation?: Location | null
  StartTime?: string | null
  EndTime?: string | null
}

export interface WeatherReading {
  Latitude?: number | null
  Longitude?: number | null
  ReadingTime?: string | null
  TemperatureInFahrenheit?: number | null
  WindSpeedInMPH?: number | null
}

interface Restriction {
  RestrictionText?: string | null
  TravelDirection?: string | null
}

export interface PassReport {
  MountainPassName?: string | null
  Latitude?: number | null
  Longitude?: number | null
  DateUpdated?: string | null
  TemperatureInFahrenheit?: number | null
  RoadCondition?: string | null
  WeatherCondition?: string | null
  RestrictionOne?: Restriction | null
  RestrictionTwo?: Restriction | null
}

export interface ConditionData {
  flow: FlowStation[]
  alerts: HighwayAlert[]
  weather: WeatherReading[]
  passes: PassReport[]
}

export interface Conditions {
  temperature: string
  traffic: string[] // "NB: Clear", one per direction
  road: string[] // "Road: Bare and dry", from pass reports
  sky: string[]
  wind: string[]
  alerts: string[]
}

const API = 'https://wsdot.wa.gov/Traffic/api'
const URLS: Record<keyof ConditionData, string> = {
  flow: `${API}/TrafficFlow/TrafficFlowREST.svc/GetTrafficFlowsAsJson`,
  alerts: `${API}/HighwayAlerts/HighwayAlertsREST.svc/GetAlertsAsJson`,
  weather: `${API}/WeatherInformation/WeatherInformationREST.svc/GetCurrentWeatherInformationAsJson`,
  passes: `${API}/MountainPassConditions/MountainPassConditionsREST.svc/GetMountainPassConditionsAsJson`,
}

// Each source loads on its own. One that fails keeps what it had before.
export async function fetchConditions(accessCode: string, before: ConditionData | null): Promise<ConditionData> {
  const data: ConditionData = { flow: [], alerts: [], weather: [], passes: [], ...before }
  await Promise.all((Object.keys(URLS) as (keyof ConditionData)[]).map(async (key) => {
    try {
      data[key] = (await getJSON(URLS[key], accessCode)) as never
    } catch (err) {
      log(`[conditions] ${key}: ${errorText(err)}`)
    }
  }))
  log(`[conditions] ${data.flow.length} flow, ${data.alerts.length} alerts, ${data.weather.length} weather, ${data.passes.length} passes`)
  return data
}

// ─── Matching ────────────────────────────────────────────────────────────────

const FLOW_MILES = 0.5
const ALERT_MILES = 3
const WEATHER_MILES = 5
const PASS_MILES = 3
const MAX_ALERTS = 3
const MIN_WIND_MPH = 5

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const FLOW_MAX_AGE = 30 * MINUTE
const WEATHER_MAX_AGE = 3 * HOUR
const PASS_WEATHER_MAX_AGE = 12 * HOUR
const ALERT_LEAD = 24 * HOUR // show work that starts within a day

const FLOW_NAMES = ['Unknown', 'WideOpen', 'Moderate', 'Heavy', 'StopAndGo', 'NoData']
const FLOW_LABELS: Record<string, string> = {
  WideOpen: 'Clear', Moderate: 'Moderate', Heavy: 'Heavy', StopAndGo: 'Stop and go',
}
const DIRECTIONS = ['NB', 'SB', 'EB', 'WB']
// Notices that say nothing about the drive past a camera.
const QUIET_ALERTS = new Set(['restarea', 'roadreport', 'passreport', 'specialevent'])

// "I-5", "US 2" and "005" name roads. "005RL005EXP" is an express lane or ramp
// with its own traffic, so it does not count as the road itself.
export function roadNumber(name: string | null | undefined): number | null {
  const match = /^(?:(?:I|US|SR|WA)[-\s]*)?0*(\d{1,3})$/i.exec(name?.trim() ?? '')
  return match ? Number(match[1]) : null
}

// WSDOT dates look like "/Date(928174800000-0700)/": UTC milliseconds.
export function parseDate(value: string | null | undefined): number | null {
  const match = /\/Date\((-?\d+)/.exec(value ?? '')
  return match ? Number(match[1]) : null
}

function olderThan(value: string | null | undefined, age: number, now: number): boolean {
  const time = parseDate(value)
  return time !== null && now - time > age
}

interface Point { Latitude?: number | null; Longitude?: number | null }

function miles(camera: CameraEntry, point: Point | null | undefined): number {
  if (!camera.latitude || !camera.longitude || !point?.Latitude || !point.Longitude) return Infinity
  const rad = Math.PI / 180
  const x = (point.Longitude - camera.longitude) * rad * Math.cos(camera.latitude * rad)
  const y = (point.Latitude - camera.latitude) * rad
  return Math.hypot(x, y) * 3959
}

function nearest<T>(items: T[], distance: (item: T) => number, limit: number): T | undefined {
  let best: T | undefined
  let bestDistance = limit
  for (const item of items) {
    const d = distance(item)
    if (d <= bestDistance) [best, bestDistance] = [item, d]
  }
  return best
}

const tidy = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim()

function trafficTexts(camera: CameraEntry, road: number, stations: FlowStation[], now: number): string[] {
  const label = (s: FlowStation) =>
    FLOW_LABELS[typeof s.FlowReadingValue === 'number' ? FLOW_NAMES[s.FlowReadingValue] : s.FlowReadingValue]
  const usable = stations.filter((s) => label(s)
    && roadNumber(s.FlowStationLocation?.RoadName) === road && !olderThan(s.Time, FLOW_MAX_AGE, now))
  return DIRECTIONS.flatMap((direction) => {
    const station = nearest(usable.filter((s) => s.FlowStationLocation?.Direction?.trim() === direction),
      (s) => miles(camera, s.FlowStationLocation), FLOW_MILES)
    return station ? [`${direction}: ${label(station)}`] : []
  })
}

function alertMiles(camera: CameraEntry, road: number, alert: HighwayAlert): number {
  const { StartRoadwayLocation: start, EndRoadwayLocation: end } = alert
  if (roadNumber(start?.RoadName) !== road && roadNumber(end?.RoadName) !== road) return Infinity
  const [from, to] = [start?.MilePost, end?.MilePost]
  if (from && to && camera.milepost && roadNumber(start?.RoadName) === roadNumber(end?.RoadName)
    && camera.milepost >= Math.min(from, to) && camera.milepost <= Math.max(from, to)) return 0
  return Math.min(miles(camera, start), miles(camera, end))
}

function alertTexts(camera: CameraEntry, road: number, alerts: HighwayAlert[], now: number): string[] {
  const texts = alerts
    .filter((a) => {
      const [start, end] = [parseDate(a.StartTime), parseDate(a.EndTime)]
      return !QUIET_ALERTS.has((a.EventCategory ?? '').toLowerCase().replace(/[^a-z]/g, ''))
        && a.EventStatus?.toLowerCase() !== 'closed'
        && (start === null || start - now < ALERT_LEAD) && (end === null || end > now)
    })
    .map((a) => ({ text: tidy(a.HeadlineDescription), distance: alertMiles(camera, road, a) }))
    .filter((a) => a.text && a.distance <= ALERT_MILES)
    .sort((a, b) => a.distance - b.distance)
    .map((a) => a.text)
  return [...new Set(texts)].slice(0, MAX_ALERTS)
}

function restrictionTexts({ RestrictionOne, RestrictionTwo }: PassReport): string[] {
  const list = [RestrictionOne, RestrictionTwo]
    .map((r) => ({ text: tidy(r?.RestrictionText), direction: tidy(r?.TravelDirection) }))
    .filter((r) => r.text && !/^no restrictions?\.?$/i.test(r.text))
  if (list.length === 2 && list[0].text === list[1].text) return [list[0].text]
  return list.map((r) => (r.direction ? `${r.direction}: ${r.text}` : r.text))
}

// What to show beside a camera, or null when nothing is known nearby.
export function conditionsFor(camera: CameraEntry, data: ConditionData | null, now = Date.now()): Conditions | null {
  const road = roadNumber(camera.road)
  if (!data || !camera.latitude || !camera.longitude) return null

  const pass = road === null ? undefined : nearest(
    data.passes.filter((p) => new RegExp(`\\b(?:I|US|SR)[-\\s]*${road}\\b`).test(p.MountainPassName ?? '')),
    (p) => miles(camera, p), PASS_MILES)
  const passNow = pass && !olderThan(pass.DateUpdated, PASS_WEATHER_MAX_AGE, now) ? pass : undefined
  const station = nearest(
    data.weather.filter((w) => w.TemperatureInFahrenheit != null && !olderThan(w.ReadingTime, WEATHER_MAX_AGE, now)),
    (w) => miles(camera, w), WEATHER_MILES)

  const temperature = passNow?.TemperatureInFahrenheit ?? station?.TemperatureInFahrenheit
  const wind = Math.round(station?.WindSpeedInMPH ?? 0)
  const alerts = [
    ...(pass ? restrictionTexts(pass) : []),
    ...(road === null ? [] : alertTexts(camera, road, data.alerts, now)),
  ]
  const field = (name: string, value: string) => (value ? [`${name}: ${value}`] : [])
  const known: Conditions = {
    temperature: temperature == null ? '' : `${Math.round(temperature)}°F`,
    traffic: road === null ? [] : trafficTexts(camera, road, data.flow, now),
    road: field('Road', tidy(pass?.RoadCondition)),
    sky: field('Sky', tidy(passNow?.WeatherCondition).replace(/\.$/, '')),
    wind: field('Wind', wind >= MIN_WIND_MPH ? `${wind} mph` : ''),
    alerts,
  }
  return Object.values(known).some((value) => value.length) ? known : null
}
