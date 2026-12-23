// Icons shown beside the name of an open camera group.
import airport from '../assets/group-icons/airport.svg?raw'
import favorites from '../assets/group-icons/favorites.svg?raw'
import ferry from '../assets/group-icons/ferry.svg?raw'
import highway from '../assets/group-icons/highway.svg?raw'
import search from '../assets/group-icons/search.svg?raw'
import { roadNumber } from '../conditions'
import type { CameraEntry } from '../types'

const ICONS = { airport, favorites, ferry, highway, search }
export type GroupIcon = keyof typeof ICONS

// Groups are named by WSDOT. One that is not a road counts as ferries or
// airports when its name, or every camera in it, says so.
export function groupIcon(name: string, cameras: CameraEntry[]): GroupIcon | null {
  if (roadNumber(name) !== null) return 'highway'
  const all = (word: RegExp) => word.test(name) || (cameras.length > 0 && cameras.every((c) => word.test(c.title)))
  if (all(/\bferr(y|ies)\b/i)) return 'ferry'
  if (all(/\b(airports?|airfield|airstrip)\b/i)) return 'airport'
  return null
}

export const iconSVG = (icon: GroupIcon): string => ICONS[icon]
