import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk'

export type HudInput =
  | { type: 'up' | 'down' | 'click' | 'back' | 'hold' | 'release' | 'foreground' | 'background' }
  | { type: 'menu'; id: number }

// Maps a host event to an app input. Clicks have eventType 0, which the host
// leaves out of the JSON, so a missing type means click. Double-clicks come
// from the host; guessing them from two clicks would fire a click first.
export function toInput(event: EvenHubEvent): HudInput | null {
  if (event.menuItemClickEvent) {
    const id = event.menuItemClickEvent.itemID
    return id === undefined ? null : { type: 'menu', id }
  }
  const source = event.textEvent ?? event.sysEvent
  if (!source) return null
  switch (source.eventType ?? OsEventTypeList.CLICK_EVENT) {
    case OsEventTypeList.CLICK_EVENT: return { type: 'click' }
    case OsEventTypeList.DOUBLE_CLICK_EVENT: return { type: 'back' }
    case OsEventTypeList.SCROLL_TOP_EVENT: return { type: 'up' }
    case OsEventTypeList.SCROLL_BOTTOM_EVENT: return { type: 'down' }
    case OsEventTypeList.LONG_PRESS_EVENT: return { type: 'hold' }
    case OsEventTypeList.LONG_PRESS_RELEASE_EVENT: return { type: 'release' }
    case OsEventTypeList.FOREGROUND_EXIT_EVENT: return { type: 'background' }
    case OsEventTypeList.FOREGROUND_ENTER_EVENT: return { type: 'foreground' }
    default: return null
  }
}
