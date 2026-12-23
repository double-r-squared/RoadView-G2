import { AppLocationAccuracy, type AppLocation, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { log } from './debug'
import { errorText } from './types'

export type LocationState = AppLocation | 'off' | 'waiting' | 'unavailable'

// Follows the phone's location while a map is open. It stays on the phone: it
// is never saved, logged or sent anywhere.
export class LocationWatcher {
  state: LocationState = 'off'
  private session = 0
  private unsubscribe = () => {}

  constructor(
    private readonly bridge: Pick<EvenAppBridge,
      'getAppLocation' | 'startAppLocationUpdates' | 'stopAppLocationUpdates' | 'onAppLocationChanged'>,
    private readonly onChange: () => void,
  ) {}

  setActive(active: boolean): void {
    if (active === (this.state !== 'off')) return
    if (active) void this.start()
    else this.stop()
  }

  private set(state: LocationState): void {
    this.state = state
    this.onChange()
  }

  private async start(): Promise<void> {
    const session = ++this.session
    const current = () => session === this.session
    this.unsubscribe = this.bridge.onAppLocationChanged((location) => { if (current()) this.set(location) })
    this.set('waiting')
    try {
      // The first reading also makes the phone ask for permission.
      const location = await this.bridge.getAppLocation({ accuracy: AppLocationAccuracy.Medium, timeoutMs: 15_000 })
      if (!current()) return
      if (location) this.set(location)
      const updating = await this.bridge.startAppLocationUpdates({
        accuracy: AppLocationAccuracy.Medium, intervalMs: 5_000, distanceFilter: 50,
      })
      if (!current()) {
        if (this.state === 'off') await this.bridge.stopAppLocationUpdates()
        return
      }
      if (!location && !updating && this.state === 'waiting') this.set('unavailable')
    } catch (err) {
      log(`[location] ${errorText(err)}`)
      if (current() && this.state === 'waiting') this.set('unavailable')
    }
  }

  private stop(): void {
    this.session++
    this.unsubscribe()
    this.set('off')
    this.bridge.stopAppLocationUpdates().catch((err) => log(`[location] ${errorText(err)}`))
  }
}
