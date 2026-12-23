// Sample data for development (?demo=1): runs both UIs without an access code. The pictures are
// live WSDOT snapshots. Not included in release builds.
import type { Store } from './store'
import type { Road } from './types'

const IMAGES = ['nw/520vc00430', 'nw/520vc00170', 'nw/520vc00620', 'nw/405vc01370', 'sc/090vc05200']

const SAMPLE: Record<string, string[]> = {
  'I-5': [
    'I-5 at MP 0.4: Interstate Bridge', 'I-5 at MP 104.5: Capitol Blvd', 'I-5 at MP 133.1: Tacoma Dome',
    'I-5 at MP 163.7: Spokane St', 'I-5 at MP 165.5: Seneca St', 'I-5 at MP 168.0: Ship Canal Bridge South End',
    'I-5 at MP 172.0: Northgate Way', 'I-5 at MP 182.5: 44th Ave W', 'I-5 at MP 194.0: Everett Ave', 'I-5 at MP 276.3: Peace Arch',
  ],
  'I-90': ['I-90 at MP 2: 3rd Ave S and Edgar Martinez Dr', 'I-90 at MP 52: Snoqualmie Summit', 'I-90 at MP 70: Easton'],
  'I-405': ['I-405 at MP 13.7: NE 8th St', 'I-405 at MP 20.6: NE 124th St'],
  'SR 20': ['SR 20 at MP 134: Newhalem'],
  'SR 520': ['SR 520 at MP 1.7: Montlake Blvd', 'SR 520 at MP 4.3: Evergreen Point', 'SR 520 at MP 6.2: 108th Ave NE'],
  'US 2': ['US 2 at MP 64.6: Stevens Pass Summit', 'US 2 at MP 99: Leavenworth'],
  'US 12': ['US 12 at MP 151: White Pass Summit'],
  'US 97': ['US 97 at MP 164: Blewett Pass'],
  'US 101': ['US 101 at MP 247: Port Angeles'],
}

let id = 9000
const demoRoads: Road[] = Object.entries(SAMPLE).map(([name, titles]) => ({
  name,
  cameras: titles.map((title) => ({
    cameraID: ++id,
    title,
    road: name,
    imageURL: name === 'US 101'
      ? 'https://images.wsdot.wa.gov/demo/missing.jpg'
      : `https://images.wsdot.wa.gov/${IMAGES[id % IMAGES.length]}.jpg`,
  })),
}))

const demoFavorites = [9004, 9012, 9017, 9019, 9021, 9022]

export function startDemo(store: Store): void {
  store.accessCode = 'DEMO'
  store.favoriteIDs = demoFavorites
  store.load = async () => store.setRoads([...demoRoads])
  void store.load()
}
