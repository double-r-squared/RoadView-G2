import { afterEach, describe, expect, it, vi } from 'vitest'
import { conditionsFor, parseDate, roadNumber, type ConditionData } from '../src/conditions'
import { fetchConditions } from '../src/fetch-conditions'
import type { CameraEntry } from '../src/types'

const NOW = 1_800_000_000_000
const date = (ago = 0) => `/Date(${NOW - ago}-0800)/`
const HOUR = 3_600_000
const camera: CameraEntry = {
  cameraID: 1, title: 'Cam', imageURL: '', road: 'I-5', latitude: 47.24, longitude: -122.41, milepost: 134.8,
}
const at = (road: string, north = 0, extra = {}) => ({ RoadName: road, Latitude: 47.24 + north / 69, Longitude: -122.41, ...extra })
const flow = (road: string, direction: string, value: number | string, north = 0, ago = 0) =>
  ({ FlowReadingValue: value, FlowStationLocation: at(road, north, { Direction: direction }), Time: date(ago) })
const alert = (text: string, north: number, extra = {}) =>
  ({ EventCategory: 'Construction', EventStatus: 'Open', HeadlineDescription: text, StartRoadwayLocation: at('005', north), ...extra })
const see = (data: Partial<ConditionData>, cam = camera) =>
  conditionsFor(cam, { flow: [], alerts: [], weather: [], passes: [], ...data }, NOW)

afterEach(() => vi.unstubAllGlobals())

describe('conditions', () => {
  it('reads WSDOT road names and dates', () => {
    expect(['I-5', '005', 'US 2', 'SR 520', '005RL005EXP', 'Other', null].map(roadNumber)).toEqual([5, 5, 2, 520, null, null, null])
    expect(parseDate('/Date(928174800000-0700)/')).toBe(928174800000)
    expect(parseDate(null)).toBeNull()
  })

  it('takes the nearest live flow reading in each direction', () => {
    expect(see({ flow: [
      flow('005', 'SB', 4), flow('005', 'NB', 3, 0.4), flow('005', 'NB', 'WideOpen', 0.1),
      flow('005', 'NB', 0), flow('705', 'NB', 3), flow('005', 'EB', 3, 0.6), flow('005', 'WB', 3, 0, HOUR),
    ] })?.traffic).toEqual(['NB: Clear', 'SB: Stop and go'])
  })

  it('keeps alerts that matter here, nearest first', () => {
    const result = see({ alerts: [
      alert('Far', 4), alert('Second', 2), alert('First', 1), alert('First', 1),
      alert('Over', 0, { EndTime: date(HOUR) }), alert('Closed', 0, { EventStatus: 'Closed' }),
      alert('Next week', 0, { StartTime: date(-100 * HOUR) }), alert('Toilets', 0, { EventCategory: 'Rest Area' }),
      alert('Other road', 0, { StartRoadwayLocation: at('090') }),
      alert('Spans it', 40, { StartRoadwayLocation: at('005', 40, { MilePost: 100 }), EndRoadwayLocation: at('005', -40, { MilePost: 200 }) }),
    ] })
    expect(result?.alerts).toEqual(['Spans it', 'First', 'Second'])
  })

  it('shows fresh weather nearby, and nothing when there is none', () => {
    const reading = { Latitude: 47.25, Longitude: -122.41, ReadingTime: date(), TemperatureInFahrenheit: 39.2, WindSpeedInMPH: 5 }
    expect(see({ weather: [reading] })).toEqual({ temperature: '39°F', traffic: [], road: [], sky: [], wind: ['Wind: 5 mph'], alerts: [] })
    expect(see({ weather: [{ ...reading, ReadingTime: date(4 * HOUR) }] })).toBeNull()
    expect(see({ weather: [{ ...reading, Latitude: 48 }] })).toBeNull()
    expect(see({ weather: [reading] }, { ...camera, latitude: 0 })).toBeNull()
  })

  it('leaves out other states, which have the same roads and mileposts', () => {
    const alert = { HeadlineDescription: 'Lane closed', StartRoadwayLocation: { RoadName: 'I-5', MilePost: 90 }, EndRoadwayLocation: { RoadName: 'I-5', MilePost: 110 } }
    const at = (latitude: number) => conditionsFor(
      { cameraID: 1, title: '', imageURL: '', road: 'I-5', latitude, longitude: -122, milepost: 100 }, { flow: [], weather: [], passes: [], alerts: [alert] })
    expect(at(47)?.alerts).toEqual(['Lane closed'])
    expect(at(37)).toBeNull()
  })
  it('describes a mountain pass', () => {
    const tires = 'Traction Tires Advised.'
    const pass = {
      MountainPassName: 'Stevens Pass US 2', Latitude: 47.24, Longitude: -122.41, DateUpdated: date(), TemperatureInFahrenheit: 23,
      WeatherCondition: 'Overcast.', RoadCondition: 'Compact snow and ice.',
      RestrictionOne: { TravelDirection: 'Eastbound', RestrictionText: tires }, RestrictionTwo: { TravelDirection: 'Westbound', RestrictionText: tires },
    }
    const us2 = { ...camera, road: 'US 2' }
    expect(see({ passes: [pass] }, us2)).toEqual({
      temperature: '23°F', traffic: [], road: ['Road: Compact snow and ice.'], sky: ['Sky: Overcast'], wind: [], alerts: [tires],
    })
    expect(see({ passes: [{ ...pass, RestrictionOne: { RestrictionText: 'No restrictions' } }] }, us2)?.alerts).toEqual([`Westbound: ${tires}`])
    expect(see({ passes: [{ ...pass, DateUpdated: date(300 * HOUR), RestrictionOne: null, RestrictionTwo: null }] }, us2)).toEqual({
      temperature: '', traffic: [], road: ['Road: Compact snow and ice.'], sky: [], wind: [], alerts: [],
    })
    expect(see({ passes: [pass] })).toBeNull()
  })

  it('keeps the old data of a source that fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('TrafficFlow')) throw new TypeError('offline')
      return Response.json(url.includes('Alerts') ? [alert('New', 0)] : [])
    }))
    const old = [flow('005', 'NB', 1)]
    const data = await fetchConditions('code', { flow: old, alerts: [], weather: [], passes: [] })
    expect(data.flow).toBe(old)
    expect(data.alerts).toHaveLength(1)
  })
})
