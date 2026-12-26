import { AccessCodeError, fetchRoads } from './api'
import { conditionsFor, type ConditionData, type Conditions } from './conditions'
import { log } from './debug'
import { fetchConditions } from './fetch-conditions'
import { setMap } from './map/geometry'
import { searchCameras } from './search'
import { STATES, isState, type StateID } from './states'
import { DEFAULT_LOOK, errorText, type CameraEntry, type GlassesOptions, type LoadStatus, type PictureLook, type Road, type Theme } from './types'
import { NO_SECOND, WIDGET_CAMERAS, chosenCameras, widgetCameras, type WidgetChoice } from './widget'

export interface KeyValueStorage {
  get(key: string): Promise<string>
  set(key: string, value: string): Promise<unknown>
}

function parseIDs(raw: string): number[] {
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? [...new Set(value.filter(Number.isInteger) as number[])] : []
  } catch {
    return []
  }
}

const DEFAULT_OPTIONS: GlassesOptions = { carousel: true, icons: false, title: false, nearby: true, preview: 100, full: 100, neighbors: 50 }

// Saved settings over the defaults, leaving out anything of the wrong type.
function parseSettings<T extends object>(raw: string, defaults: T): T {
  const settings = { ...defaults }
  try {
    const saved = JSON.parse(raw) as Partial<Record<keyof T, unknown>> | null
    for (const key of Object.keys(defaults) as (keyof T)[]) {
      const value = saved?.[key]
      if (typeof value === typeof defaults[key]) settings[key] = value as T[keyof T]
    }
  } catch {
    // nothing saved yet
  }
  return settings
}

const DEFAULT_WIDGET: WidgetChoice = { first: 0, second: 0 }

const CONDITIONS_TTL_MS = 2 * 60_000

// App state shared by the phone UI and the glasses HUD.
export class Store {
  state: StateID = 'WA'
  roads: Road[] = [] // of that state
  favoriteIDs: number[] = [] // of every state
  accessCode = '' // the user's own for WSDOT, for when Road View's does not work
  private sharedCodeFailed = false
  theme: Theme = 'dark'
  options: GlassesOptions = DEFAULT_OPTIONS // replaced, never changed in place
  look: PictureLook = DEFAULT_LOOK // replaced, never changed in place
  widget: WidgetChoice = DEFAULT_WIDGET
  showLocation = false // on the phone's road map
  query = '' // search text, shared by the phone and the glasses
  results: CameraEntry[] = []
  status: LoadStatus = { kind: 'idle' }
  conditionData: ConditionData | null = null

  private storage: KeyValueStorage | null = null
  private listeners = new Set<() => void>()
  private byID = new Map<number, CameraEntry>()
  private loadID = 0
  private conditionsAt = 0
  private widgetSaved = ''

  subscribe(fn: () => void): void {
    this.listeners.add(fn)
  }

  private changed(): void {
    for (const fn of this.listeners) fn()
  }

  private save(key: string, value: string): void {
    this.storage?.set(key, value).catch((err) => log(`[store] Save ${key}: ${errorText(err)}`))
  }

  async restore(storage: KeyValueStorage): Promise<void> {
    const read = (key: string) => storage.get(key).then((v) => v ?? '', () => '')
    const [code, favorites, theme, options, showLocation, look, widget, state] = await Promise.all(
      ['accessCode', 'favorites', 'theme', 'glassesOptions', 'showLocation', 'pictureLook', 'widgetChoice', 'state'].map(read),
    )
    this.storage = storage
    if (isState(state)) this.state = state
    setMap(this.state)
    this.accessCode = code
    this.favoriteIDs = parseIDs(favorites)
    this.options = parseSettings(options, DEFAULT_OPTIONS)
    this.look = parseSettings(look, DEFAULT_LOOK)
    this.widget = parseSettings(widget, DEFAULT_WIDGET)
    this.showLocation = showLocation === 'on'
    if (theme === 'light' || theme === 'dark' || theme === 'system') this.theme = theme
    this.changed()
  }

  setRoads(roads: Road[]): void {
    this.roads = roads
    this.byID = new Map(roads.flatMap((r) => r.cameras).map((c) => [c.cameraID, c]))
    this.results = searchCameras(roads, this.query)
    this.status = { kind: 'ready' }
    // In a state without favorites yet, the widget keeps those of the last one.
    if (this.favorites.length || !this.favoriteIDs.length) this.saveWidget()
    this.changed()
  }

  // Whether cameras can be loaded, or the user has to add an access code.
  get canLoad(): boolean {
    return !STATES[this.state].needsCode || !this.sharedCodeFailed || !!this.accessCode
  }

  // Shows another state's cameras. Favorites of the others are kept.
  setState(state: StateID): void {
    if (state === this.state) return
    this.state = state
    this.save('state', state)
    setMap(state)
    this.clearCameras()
    void this.load()
  }

  // Fetches the camera list. A failed refresh keeps the list already loaded.
  async load(code = this.accessCode): Promise<void> {
    const { state } = this
    const id = ++this.loadID
    this.status = { kind: 'loading' }
    this.changed()
    try {
      const roads = await fetchRoads(state, code, !!code && code !== this.accessCode)
      if (id !== this.loadID) return
      this.sharedCodeFailed = false
      if (code !== this.accessCode) {
        this.accessCode = code
        this.save('accessCode', code)
      }
      this.setRoads(roads)
      this.refreshConditions()
    } catch (err) {
      if (id !== this.loadID) return
      if (err instanceof AccessCodeError && !err.own) this.sharedCodeFailed = true
      // Keep a new code when the network failed; drop it when WSDOT refused it.
      if (code !== this.accessCode && !(err instanceof AccessCodeError)) {
        this.accessCode = code
        this.save('accessCode', code)
      }
      log(`[store] Load failed: ${errorText(err)}`)
      this.status = { kind: 'error', message: errorText(err) }
      this.changed()
    }
  }

  // Called whenever a camera is opened, so data is only fetched while someone is
  // looking. It is reused for two minutes unless a refresh is forced.
  refreshConditions(force = false): void {
    const { accessCode: code, state } = this
    if (state !== 'WA' || (!force && Date.now() - this.conditionsAt < CONDITIONS_TTL_MS)) return
    this.conditionsAt = Date.now()
    void fetchConditions(code, this.conditionData).then((data) => {
      if (code === this.accessCode && state === this.state) this.setConditions(data)
    })
  }

  setConditions(data: ConditionData): void {
    this.conditionData = data
    this.changed()
  }

  conditions(camera: CameraEntry): Conditions | null {
    return conditionsFor(camera, this.conditionData)
  }

  clearAccessCode(): void {
    this.accessCode = ''
    this.save('accessCode', '')
    this.sharedCodeFailed = false // try again
    this.clearCameras()
    void this.load()
  }

  private clearCameras(): void {
    this.loadID++
    this.conditionData = null
    this.conditionsAt = 0
    this.roads = []
    this.byID.clear()
    this.query = ''
    this.results = []
    this.status = { kind: 'idle' }
    this.changed()
  }

  setQuery(query: string): void {
    this.query = query
    this.results = searchCameras(this.roads, query)
    this.changed()
  }

  // Favorites in saved order, without those of other states or no longer listed.
  get favorites(): CameraEntry[] {
    return this.favoriteIDs.flatMap((id) => this.byID.get(id) ?? [])
  }

  isFavorite(id: number): boolean {
    return this.favoriteIDs.includes(id)
  }

  toggleFavorite(id: number): void {
    this.favoriteIDs = this.isFavorite(id)
      ? this.favoriteIDs.filter((x) => x !== id)
      : [...this.favoriteIDs, id]
    this.save('favorites', JSON.stringify(this.favoriteIDs))
    this.saveWidget()
    this.changed()
  }

  get widgetShows(): CameraEntry[] {
    return chosenCameras(this.favorites, this.widget)
  }

  setWidget(choice: WidgetChoice): void {
    this.widget = choice
    this.save('widgetChoice', JSON.stringify(choice))
    this.saveWidget()
    this.changed()
  }

  onWidget(id: number): boolean {
    return this.widgetShows.some((c) => c.cameraID === id)
  }

  // Puts a camera on the widget, or takes it off. The widget shows favorites, so
  // a new one is saved as well. With two already there, the older one gives way
  // and is returned. The last one stays: null.
  toggleWidget(id: number): { added: boolean; replaced?: CameraEntry } | null {
    const shown = this.widgetShows
    const added = !this.onWidget(id)
    if (!added && shown.length < 2) return null
    const kept = shown.filter((c) => c.cameraID !== id).slice(-(WIDGET_CAMERAS - 1)).map((c) => c.cameraID)
    if (added) kept.push(id)
    if (added && !this.isFavorite(id)) {
      this.favoriteIDs = [...this.favoriteIDs, id]
      this.save('favorites', JSON.stringify(this.favoriteIDs))
    }
    this.setWidget({ first: kept[0], second: kept[1] ?? NO_SECOND })
    return { added, replaced: added && shown.length === WIDGET_CAMERAS ? shown[0] : undefined }
  }

  // The Dashboard widget runs without the app and reads this instead.
  private saveWidget(): void {
    const value = widgetCameras(this.widgetShows)
    if (value === this.widgetSaved) return
    this.widgetSaved = value
    this.save('widgetCameras', value)
  }

  setTheme(theme: Theme): void {
    this.theme = theme
    this.save('theme', theme)
    this.changed()
  }

  setLook(look: PictureLook): void {
    this.look = look
    this.save('pictureLook', JSON.stringify(look))
    this.changed()
  }

  setShowLocation(on: boolean): void {
    this.showLocation = on
    this.save('showLocation', on ? 'on' : 'off')
    this.changed()
  }

  setOption<K extends keyof GlassesOptions>(key: K, value: GlassesOptions[K]): void {
    this.options = { ...this.options, [key]: value }
    this.save('glassesOptions', JSON.stringify(this.options))
    this.changed()
  }
}
