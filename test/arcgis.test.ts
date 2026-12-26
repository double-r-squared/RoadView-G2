import { describe, expect, it } from 'vitest'
import { getTextWidth } from '@evenrealities/pretext'
import { fitName } from '../src/hud/text'
import { illinoisName, iowaName, kentuckyName, layerCameras, LAYERS } from '../src/arcgis'
import { newMexicoCameras, newMexicoName } from '../src/new-mexico'
import { nearestInterstate, roadLines, setMap } from '../src/map/geometry'
import { searchCameras } from '../src/search'
import { parseAllowedTarget } from '../worker/src/hosts'

describe('cameras of Iowa, Illinois, Kentucky and New Mexico', () => {
  it('names Iowa\'s by place and view', () => {
    for (const [name, view, title] of [
      ['AM - I-35 @ MM 104.3 (E 1st St - Huxley)', '', 'E 1st St - Huxley'],
      ['I-80 @ MM 86', '', 'Mile 86'],
      ['RWIS - US 34 MM 49 @ Red Oak', 'R38: West View', 'Red Oak, West View'],
      ['RWIS - I-380 MM 20 @ Cedar Rapids I-380', 'R9: I-380 NB Bridge', 'Cedar Rapids, I-380 NB Bridge'],
      ['RWIS - IA 3 MM 17 @ Akron (mini)', 'RWIS - IA 3 MM 17 @ Akron (mini)', 'Akron'],
      ['Rest Area: I-80 EB MM 270 near Wilton', 'RA80EB270 - Center', 'Wilton rest area, Center, EB'],
      ['WWD - I-35 @ US 34 in Osceola (55)', '', 'US 34 in Osceola'],
      ['WWD - US 30 @ MM 254.5 (C St SW -19)', '', 'C St SW'],
      ['D2 - I-35 @ MM 196.3 near Clear Lake (D2TV01)', '', 'Near Clear Lake'],
      ['SC - Gordon Dr @ Court St (42)', '', 'Gordon Dr at Court St'],
    ]) expect(iowaName(name, view || name)).toBe(title)
  })

  it('names Kentucky\'s by place, or by mile', () => {
    for (const [name, title] of [
      ['I-264 at Newburg Rd.', 'Newburg Rd.'],
      ['I-65 MP 77.5', 'Mile 77.5'],
      ['I-64 at the 5.3 MM', 'Mile 5.3'],
      ['I-75 SB @ 35.6 - Laurel Co.', 'Mile 35.6, SB'],
      ['I-65 NB @ MP 22.3 - at US 231', 'US 231, NB'],
      ['I-71/I-75 at Dixie Hwy', 'Dixie Hwy'],
      ['KY80 EB @ MP 26.5', 'Mile 26.5, EB'],
      ['I-275 East of KY 212/Airport', 'East of KY 212/Airport'],
      ['Clays Ferry Bridge - I-75 NB @ MP 97.9', 'Clays Ferry Bridge NB'],
      ['2nd and Main', '2nd and Main'],
    ]) expect(kentuckyName(name)).toBe(title)
  })

  it('names Illinois\' by cross street and direction', () => {
    for (const [name, direction, title] of [
      ['US 12 at Cuba', 'E', 'Cuba, E'],
      ['IL 40 (Knoxville Ave.) at McClure Ave.', 'N', 'McClure Ave., N'],
      ['I-80 WB at Mile Post 65.8', 'E', 'Mile 65.8, E'],
      ['I-57 at Marion (Mile Post 56.56)', 'N', 'Marion, N'],
      ['ED-002A (Devon) HD', 'NONE', 'Devon'],
      ['s/o Biesterfield Rd.', 'NONE', 'S of Biesterfield Rd.'],
      ['IL 53 at Long Grove (Cell)', 'W', 'Long Grove, W'],
      ['Lewis at Sunset', 'N', 'Lewis at Sunset, N'],
    ]) expect(illinoisName(name, direction)).toBe(title)
  })

  it('names New Mexico\'s and puts them in order', () => {
    for (const [name, road, title] of [
      ['I-25 NB @ Lohman', 'I-25', 'Lohman, NB'],
      ['I-25NB @ Central', 'I-25', 'Central, NB'],
      ['I-40 @ Sedillo Hill WB', 'I-40', 'Sedillo Hill, WB'],
      ['I-10 Lordsburg @ MM 12', 'I-10', 'Lordsburg, mile 12'],
      ['I-25 SB Frontage Rd @ Candelaria', 'I-25', 'Frontage Rd at Candelaria, SB'],
      ['I-10 / I-25 Interchange I-25', 'I-25', 'I-10/I-25 interchange'],
      ['US 64/87 @ Capulin', 'US 64', 'Capulin'],
      ['PDN EB @ Edith', 'Paseo del Norte', 'Edith, EB'],
      ['Coors @ N of I-40', 'Coors Blvd', 'N of I-40'],
      ['Jefferson @ PDN', 'Other', 'Jefferson at Paseo del Norte'],
      ['Vaughn', 'Other', 'Vaughn'],
    ]) expect(newMexicoName(name)).toEqual({ road, title })
    const camera = (title: string, lat: number, enabled = true) => ({ title, lat, lon: -106, grouping: 'Santa Fe Area', enabled, snapshotFile: `http://ss.nmroads.com/snapshots/${title}.jpg` })
    const cameras = newMexicoCameras([camera('I-25 @ B', 36), camera('I-25 @ A', 35), camera('I-25 @ C', 37, false)])
    expect(cameras.map((c) => [c.title, c.place])).toEqual([['A', 'Santa Fe'], ['B', 'Santa Fe']])
  })

  it('puts them on their roads', () => {
    const row = (CameraLocation: string, owner: string, x: number, y: number) =>
      ({ CameraLocation, CameraDirection: 'N', ImgPath: `https://travelmidwest.com/showCamera?id=IL-${owner}-1`, SnapShot: `https://cctv.travelmidwest.com/${CameraLocation}.jpg`, x, y })
    const cameras = layerCameras('IL', [
      row('US 12 at Ela', 'LAKECOUNTY', -88.1, 42.19), row('US 12 at Cuba', 'LAKECOUNTY', -88.07, 42.17), row('Lewis at Sunset', 'LAKECOUNTY', -87.9, 42.3),
      row('I-90/94 @ Addison St', 'IDOTD1', -87.7, 41.95), row('Harlem Ave. HD', 'IDOTD1', -87.803, 41.7985), row('Main St. at Adams St.', 'IDOTD4', -89.6, 40.7), row('I-74 at I-80', 'x', -90.3, 41.5),
    ])
    expect(cameras.map((c) => [c.road, c.title])).toEqual([
      ['I-55', 'Harlem Ave., N'], ['I-74', 'I-80, N'], ['I-90', 'Addison St, N'], ['Lake County', 'Lewis at Sunset, N'], ['Other', 'Main St. at Adams St., N'],
      ['US 12', 'Ela, N'], ['US 12', 'Cuba, N'], // west to east
    ])
    expect(nearestInterstate('IL', 40, -91)).toBeNull()
    const kentucky = layerCameras('KY', [
      { description: 'US 41 ALT SB @ MP 0.3', highway: null, county: 'Christian', state: 'Kentucky', status: 'Online', milemarker: 0.3, snapshot: 'http://www.trimarc.org/a.jpg', latitude: 36.6, longitude: -87.4 },
      { description: 'I-71/I-75', highway: 'I-71/75', county: 'Boone', state: 'Kentucky', status: 'Online', milemarker: 77, snapshot: 'https://www.trimarc.org/b.jpg', latitude: 38.9, longitude: -84.6 },
      { description: 'I-65 at SR 60', highway: null, county: null, state: null, status: null, milemarker: null, snapshot: 'http://pws.trafficwise.org/c.jpg', latitude: 38, longitude: -85 },
    ])
    expect(kentucky.map((c) => [c.road, c.milepost, c.imageURL])).toEqual([['US 41A', 0.3, 'https://www.trimarc.org/a.jpg'], ['I-75', undefined, 'https://www.trimarc.org/b.jpg']])
    expect(searchCameras([{ name: 'IL 83', cameras: [{ cameraID: 1, title: 'Rollins, N', road: 'IL 83', imageURL: '' }] }], 'IL83')).toHaveLength(1)
  })

  it('has their maps', () => {
    for (const [state, roads] of [['IA', ['I-80', 'US 30', 'IA 9']], ['IL', ['I-55', 'US 12', 'IL 83']], ['KY', ['I-65', 'US 41A', 'KY 841']], ['NM', ['I-25', 'US 550', 'NM 528']]] as const) {
      setMap(state)
      for (const road of roads) expect(roadLines(road).length, road).toBeGreaterThan(0)
      expect(roadLines('Lake County')).toEqual([])
    }
    setMap('WA')
  })

  it('lets the proxy read only these map layers', () => {
    for (const { url } of Object.values(LAYERS)) expect(parseAllowedTarget(url)).not.toBeNull()
    expect(parseAllowedTarget('https://services2.arcgis.com/someone/arcgis/rest/services/x/FeatureServer/0/query?f=json')).toBeNull()
    expect(parseAllowedTarget('https://services.arcgis.com/')).toBeNull()
  })
})

describe('names in the list on the glasses', () => {
  it('keep their direction when they are cut', () => {
    const [north, plain] = [fitName('Fayette Street and Main Street, N', 110), fitName('Fayette Street and Main Street', 110)]
    expect(north).toMatch(/^Fay.*, N$/)
    expect(getTextWidth(north)).toBeLessThanOrEqual(110)
    expect(plain).toMatch(/^Fay/)
    expect(fitName('Cuba, E', 110)).toBe('Cuba, E')
  })
})
