import { describe, expect, it } from 'vitest'
import { searchCameras, searchRoads, spokenQuery } from '../src/search'
import type { Road } from '../src/types'

let id = 0
const road = (name: string, ...titles: string[]): Road => ({
  name, cameras: titles.map((title) => ({ cameraID: ++id, title, imageURL: '', road: name })),
})
const roads = [
  road('I-5', 'I-5 at MP 90.1: Seneca St', 'I-5 at MP 168: Ship Canal'),
  road('I-90', 'I-90 at MP 52: Snoqualmie Summit', 'I-90 at MP 70: Easton'),
  road('SR 20', 'SR 20 at MP 134: Newhalem'),
  road('US 2', 'US 2 at MP 64.6: Stevens Pass Summit'),
]
const find = (q: string) => searchCameras(roads, q).map((c) => c.title.split(': ')[1])

describe('search', () => {
  it('finds a road however it is written, and not mileposts', () => {
    for (const q of ['I-90', 'i 90', 'I90', '90', 'interstate 90', 'highway 90']) {
      expect(find(q)).toEqual(['Snoqualmie Summit', 'Easton'])
      expect(searchRoads(roads, q).map((r) => r.name)).toEqual(['I-90'])
    }
  })
  it('matches the start of words, all of them, with exact words first', () => {
    expect(find('summit')).toEqual(['Snoqualmie Summit', 'Stevens Pass Summit'])
    expect(find('90 sum')).toEqual(['Snoqualmie Summit'])
    expect(find('2')).toEqual(['Stevens Pass Summit', 'Newhalem'])
    expect(find('ummit')).toEqual([])
    expect(find(' - ')).toEqual([])
  })
  it('puts the road that was named before cameras that only mention it', () => {
    const all = [road('I-405', 'I-405 at MP 14.8: SR 520 Interchange'), road('SR 520', 'SR 520 at MP 4: Evergreen Point')]
    expect(searchCameras(all, 'SR 520').map((c) => c.road)).toEqual(['SR 520', 'I-405'])
  })
  it('understands spoken requests', () => {
    const all = [...roads, road('SR 520', 'SR 520 at MP 4: Evergreen Point'), road('I-405', 'I-405 at MP 13: NE 8th St')]
    const top = (heard: string) => searchCameras(all, spokenQuery(all, heard))[0]?.road
    expect(top('Show me I-90.')).toBe('I-90')
    expect(top('Interstate ninety')).toBe('I-90')
    expect(top('eye 90')).toBe('I-90')
    expect(top('S.R. 520')).toBe('SR 520')
    expect(top('state route five twenty')).toBe('SR 520')
    expect(top('four oh five')).toBe('I-405')
    expect(top('U.S. two')).toBe('US 2')
    expect(top('Snoqualmie Pass')).toBe('I-90')
    expect(top('Evergreen Point please')).toBe('SR 520')
    expect(top('Noqualmie Summit.')).toBe('I-90')
    expect(top('It\'s 2.')).toBe('US 2')
    expect(top('4.05.')).toBe('I-405')
    expect(searchCameras(all, spokenQuery(all, 'Seneca Street'))).toHaveLength(1)
    expect(spokenQuery(all, 'banana')).toBe('')
  })
})
