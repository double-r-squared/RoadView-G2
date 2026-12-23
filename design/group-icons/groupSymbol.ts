// Picks the icon for a camera group. Not used by the app; see README.md.
import { roadNumber } from '../../src/conditions'
import type { CameraEntry } from '../../src/types'

export type SymbolName = 'favorites' | 'search' | 'highway' | 'ferry' | 'airport'

// Groups are named by WSDOT. One that is not a road counts as ferries or
// airports when its name, or every camera in it, says so.
export function groupSymbol(name: string, cameras: CameraEntry[]): SymbolName | null {
  if (roadNumber(name) !== null) return 'highway'
  const all = (word: RegExp) => word.test(name) || (cameras.length > 0 && cameras.every((c) => word.test(c.title)))
  if (all(/\bferr(y|ies)\b/i)) return 'ferry'
  if (all(/\b(airports?|airfield|airstrip)\b/i)) return 'airport'
  return null
}
