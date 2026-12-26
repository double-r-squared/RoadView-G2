// Sample data for development (?demo=1): runs both UIs without an access code.
// Cameras and readings are WSDOT data from one morning, without timestamps so
// they never go stale; the pictures are live. Not included in release builds.
import { wsdotCameras } from './api'
import { groupByRoad } from './types'
import type { ConditionData } from './conditions'
import data from './demo-data.json'
import type { Store } from './store'

const missing = {
  CameraID: 1, Title: 'US 101 at MP 247: Missing picture', ImageURL: 'https://images.wsdot.wa.gov/demo/missing.jpg',
  IsActive: true, CameraLocation: { RoadName: 'US 101' },
}

export function startDemo(store: Store): void {
  store.accessCode = 'DEMO'
  store.favoriteIDs = data.cameras.filter((_, i) => i % 3 === 0).map((c) => c.CameraID)
  store.refreshConditions = () => {}
  store.load = async () => {
    store.setRoads(groupByRoad(wsdotCameras([...data.cameras, missing])))
    store.setConditions(data as ConditionData)
  }
  void store.load()
}
