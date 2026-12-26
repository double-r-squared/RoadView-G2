// The states Road View knows. Each has its own camera source, map and texts.
export type StateID = 'WA' | 'CA' | 'IL' | 'IA' | 'KY' | 'NM'

export interface State {
  name: string
  agency: string // who runs the cameras
  needsCode: boolean // its lists need an access code: Road View's, or else the user's
  example: { road: string; place: string } // what to search for
}

export const STATES: Record<StateID, State> = {
  WA: { name: 'Washington', agency: 'WSDOT', needsCode: true, example: { road: 'I-90', place: 'Snoqualmie' } },
  CA: { name: 'California', agency: 'Caltrans', needsCode: false, example: { road: 'I-80', place: 'Truckee' } },
  IL: { name: 'Illinois', agency: 'Illinois DOT', needsCode: false, example: { road: 'I-90', place: 'Peoria' } },
  IA: { name: 'Iowa', agency: 'Iowa DOT', needsCode: false, example: { road: 'I-80', place: 'Des Moines' } },
  KY: { name: 'Kentucky', agency: 'KYTC', needsCode: false, example: { road: 'I-65', place: 'Louisville' } },
  NM: { name: 'New Mexico', agency: 'NMDOT', needsCode: false, example: { road: 'I-25', place: 'Santa Fe' } },
}

export const isState = (value: string): value is StateID => value in STATES
