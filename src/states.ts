// The states Road View knows. Each has its own camera source, map and texts.
export type StateID = 'WA' | 'CA'

export interface State {
  name: string
  agency: string // who runs the cameras
  needsCode: boolean // cameras need an access code
  example: { road: string; place: string } // what to search for
}

export const STATES: Record<StateID, State> = {
  WA: { name: 'Washington', agency: 'WSDOT', needsCode: true, example: { road: 'I-90', place: 'Snoqualmie' } },
  CA: { name: 'California', agency: 'Caltrans', needsCode: false, example: { road: 'I-80', place: 'Truckee' } },
}

export const isState = (value: string): value is StateID => value in STATES
