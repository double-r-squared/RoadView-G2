import { fetchSnapshot, proxied } from './api'
import backIcon from './assets/icons/guide-back.svg?raw'
import downIcon from './assets/icons/guide-chevron-drill-down.svg?raw'
import upIcon from './assets/icons/guide-chevron-drill-up.svg?raw'
import searchIcon from './assets/icons/guide-search.svg?raw'
import nextIcon from './assets/icons/guide-chevron-small-drill-in.svg?raw'
import copyIcon from './assets/icons/edit-copy.svg?raw'
import closeIcon from './assets/icons/edit-cross.svg?raw'
import pinIcon from './assets/icons/edit-pin.svg?raw'
import refreshIcon from './assets/icons/edit-restore.svg?raw'
import gearIcon from './assets/icons/menu-gear.svg?raw'
import infoIcon from './assets/icons/status-info.svg?raw'
import glassesIcon from './assets/icons/status-glasses.svg?raw'
import favoriteIcon from './assets/icons/status-fav.svg?raw'
import notFavoriteIcon from './assets/icons/status-unfav.svg?raw'
import autoIcon from './assets/icons/status-brightness-auto.svg?raw'
import lightIcon from './assets/icons/status-brightness.svg?raw'
import darkIcon from './assets/icons/status-undisturb.svg?raw'
import { copyText } from './clipboard'
import { clearLog, log, logEntries, onLogChange } from './debug'
import { PREVIEW, expandedImages, previewImages } from './hud/hud'
import { renderWhole } from './hud/images'
import { plural, shortTitle } from './hud/text'
import { NO_SECOND } from './widget'
import type { LocationWatcher } from './location'
import { inState, project } from './map/geometry'
import { RoadMap } from './map/road-map'
import { searchRoads } from './search'
import { STATES, type StateID } from './states'
import type { Store } from './store'
import { DEFAULT_LOOK, errorText, type CameraEntry, type PictureLook, type Road, type Theme } from './types'

export interface GlassesLink {
  connected: boolean
  detail: string
  connect(): Promise<void>
  open(camera: CameraEntry): void
  showing: number | null // camera on the glasses right now
}

type View = { name: 'roads' } | { name: 'road'; road: string } | { name: 'favorites' } | { name: 'settings' }
type Child = Node | string | false | null | undefined

const MAX_RESULTS = 50
const COPIED_MS = 2_000

const NEXT_THEME: Record<Theme, Theme> = { light: 'dark', dark: 'system', system: 'light' }
const THEME_ICON: Record<Theme, string> = { light: lightIcon, dark: darkIcon, system: autoIcon }

// All dynamic text goes through text nodes; only bundled icons use innerHTML.
function el(tag: string, className: string, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.append(...children.filter((c): c is Node | string => !!c))
  return node
}

function icon(svg: string): HTMLElement {
  const node = el('span', 'icon')
  node.innerHTML = svg
  node.setAttribute('aria-hidden', 'true')
  return node
}

function button(className: string, onClick: () => void, ...children: Child[]): HTMLButtonElement {
  const node = el('button', className, ...children) as HTMLButtonElement
  node.type = 'button'
  node.addEventListener('click', onClick)
  return node
}

function iconButton(svg: string, label: string, onClick: () => void, className = ''): HTMLButtonElement {
  const node = button(`icon-button ${className}`, onClick, icon(svg))
  node.setAttribute('aria-label', label)
  return node
}

export class PhoneUI {
  private view: View = { name: 'roads' }
  private openCamera: number | null = null
  private imageVersion = Date.now()
  private logOpen = false
  private explained = new Set<string>() // cards with their explanation open
  private codeDraft = ''
  private codeState: 'hidden' | 'copied' | 'shown' = 'hidden'
  private codeTimer: ReturnType<typeof setTimeout> | undefined
  private listScroll = 0 // position of the road list or search results
  private listQuery = ''
  private scrollBox: HTMLElement | null = null
  // The road page keeps its map and picture while the rest is drawn again.
  private readonly map = new RoadMap((camera) => this.selectCamera(camera))
  private readonly picture = el('div', 'picture')
  private pictureKey = ''
  private selected: number | null = null
  private ordered: { road: Road; cameras: CameraEntry[] } | null = null
  private readonly lookPreview = el('div', 'look-preview')
  private lookShown = ''
  private lookBusy = false
  private location: LocationWatcher | null = null
  private readonly locationText = el('span', 'dim')
  private typing = false
  private readonly searchInput = this.createSearchInput()
  private readonly clearSearch = iconButton(closeIcon, 'Clear search', () => {
    this.store.setQuery('')
    this.searchInput.focus()
  })
  private readonly searchField = el('div', 'search', icon(searchIcon), this.searchInput, this.clearSearch)
  private lastConditions: unknown = null
  private readonly conditions = el('div', 'conditions')
  private readonly rootContent = el('div', 'stack')

  constructor(
    private readonly root: HTMLElement,
    private readonly store: Store,
    private readonly glasses: GlassesLink,
  ) {
    store.subscribe(() => {
      // New conditions alone must not redraw the page and reload the picture.
      const { conditionData } = store
      const onlyConditions = conditionData && conditionData !== this.lastConditions
      this.lastConditions = conditionData
      if (onlyConditions) this.updateConditions()
      else this.render()
    })
    document.addEventListener('visibilitychange', () => this.syncLocation())
    this.render()
  }

  render(): void {
    // Replacing the search box while someone types would drop the keyboard, so
    // only the results below it change.
    if (this.typing) return this.updateRoot()
    this.applyTheme()
    const focused = document.activeElement?.id
    const scroll = window.scrollY
    onLogChange(null)
    this.root.replaceChildren(...this.content())
    this.root.classList.toggle('fixed', this.view.name === 'roads' || this.view.name === 'road')
    this.syncLocation()
    this.restoreListScroll()
    this.map.layout()
    if (focused) document.getElementById(focused)?.focus()
    window.scrollTo(0, scroll)
  }

  private go(view: View): void {
    this.view = view
    this.codeState = 'hidden'
    this.openCamera = null
    this.selected = null
    this.imageVersion = Date.now()
    this.render()
    window.scrollTo(0, 0)
  }

  private applyTheme(): void {
    if (this.store.theme === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = this.store.theme
  }

  private content(): HTMLElement[] {
    const { view, store } = this
    if (view.name === 'settings') return this.settingsView()
    if (view.name === 'favorites') return this.favoritesView()
    if (view.name === 'road') {
      const road = store.roads.find((r) => r.name === view.road)
      if (road) return this.roadView(road)
      this.view = { name: 'roads' }
    }
    return this.rootView()
  }

  // ─── Roads ─────────────────────────────────────────────────────────────────

  private updateRoot(): void {
    const { searchInput, store } = this
    if (searchInput.value !== store.query) searchInput.value = store.query
    this.clearSearch.hidden = !store.query
    if (store.query !== this.listQuery) this.listScroll = 0
    this.listQuery = store.query
    this.scrollBox = null
    this.rootContent.replaceChildren(...this.rootItems().filter((c): c is Node => c instanceof Node))
    this.restoreListScroll()
  }

  // The list scrolls on its own, so search, Refresh and Favorites stay in view.
  private scrolling(...items: Child[]): HTMLElement {
    const box = el('div', 'stack scroll', ...items)
    box.addEventListener('scroll', () => { if (box.isConnected) this.listScroll = box.scrollTop })
    // Dragging through the results puts the keyboard away.
    box.addEventListener('touchmove', () => this.searchInput.blur(), { passive: true })
    this.scrollBox = box
    return box
  }

  private restoreListScroll(): void {
    if (this.scrollBox?.isConnected) this.scrollBox.scrollTop = this.listScroll
  }

  private rootItems(): Child[] {
    const { store } = this
    const loading = store.status.kind === 'loading'
    const { agency } = STATES[store.state]
    const primary = store.canLoad
      ? button('button yellow wide', () => void store.load(),
          icon(refreshIcon), loading ? 'Loading cameras...' : store.roads.length ? 'Refresh cameras' : 'Load cameras')
      : button('button yellow wide', () => this.go({ name: 'settings' }), 'Add access code')
    primary.disabled = loading
    // Road View's own code may work again later.
    const retry = !store.canLoad && button('button muted wide', () => void store.load(), loading ? 'Loading cameras...' : 'Try again')
    if (retry) retry.disabled = loading

    if (store.query.trim() && store.roads.length) return this.searchResults()
    return [
      primary,
      retry,
      store.status.kind === 'error' && el('p', 'notice error', store.status.message),
      store.roads.length > 0 && el('section', 'card list',
        this.folderRow('Favorites', store.favorites.length ? plural(store.favorites.length, 'camera') : 'None yet', { name: 'favorites' })),
      store.roads.length > 0 && this.scrolling(el('section', 'card list', ...store.roads.map((r) => this.roadRow(r)))),
      !store.roads.length && !loading && this.empty('No cameras yet', store.canLoad
        ? `Load the camera list to browse live ${agency} cameras.`
        : 'Road View cannot reach WSDOT with its own access code. Add a free one of yours, try again later, or choose another state in Settings.'),
    ]
  }

  private folderRow(title: string, detail: string, view: View): HTMLElement {
    return button('row', () => this.go(view),
      el('span', 'row-text', el('span', 'title', title), el('span', 'dim', detail)),
      icon(nextIcon))
  }

  private roadRow(road: Road): HTMLElement {
    return this.folderRow(road.name, plural(road.cameras.length, 'camera'), { name: 'road', road: road.name })
  }

  // ─── Search ────────────────────────────────────────────────────────────────

  private createSearchInput(): HTMLInputElement {
    const input = el('input', '') as HTMLInputElement
    input.id = 'search'
    input.placeholder = 'Search roads and cameras'
    input.autocomplete = 'off'
    input.autocapitalize = 'off'
    input.spellcheck = false
    input.enterKeyHint = 'search'
    input.setAttribute('aria-label', 'Search roads and cameras')
    input.addEventListener('input', () => {
      this.typing = true
      this.store.setQuery(input.value)
      this.typing = false
    })
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.blur() })
    return input
  }

  private searchResults(): Child[] {
    const { store } = this
    const { results } = store
    const roads = searchRoads(store.roads, store.query)
    const { road, place } = STATES[store.state].example
    if (!results.length) return [this.empty('No matches', `Try a road like ${road} or a place like ${place}.`)]
    return [this.scrolling(
      roads.length > 0 && el('section', 'card list', ...roads.map((r) => this.roadRow(r))),
      el('section', 'card list', ...results.slice(0, MAX_RESULTS).map((c) => this.cameraRow(c))),
      results.length > MAX_RESULTS && el('p', 'dim more', `${results.length - MAX_RESULTS} more. Keep typing to narrow it down.`),
    )]
  }

  private rootView(): HTMLElement[] {
    const { store } = this
    this.updateRoot()
    return [
      el('header', 'root-header',
        iconButton(THEME_ICON[store.theme], `Theme: ${store.theme}`, () => store.setTheme(NEXT_THEME[store.theme])),
        iconButton(gearIcon, 'Settings', () => this.go({ name: 'settings' }))),
      el('main', '', store.roads.length > 0 && this.searchField, this.rootContent),
    ]
  }

  private empty(title: string, detail: string): HTMLElement {
    return el('div', 'empty', el('p', 'title', title), el('p', 'dim', detail))
  }

  private header(title: string, detail = ''): HTMLElement {
    return el('header', 'page-header',
      iconButton(backIcon, 'Back', () => this.go({ name: 'roads' })),
      el('h1', '', title),
      detail && el('span', 'dim', detail))
  }

  // ─── Cameras ───────────────────────────────────────────────────────────────

  private favoritesView(): HTMLElement[] {
    const cameras = this.store.favorites
    return [
      this.header('Favorites', cameras.length ? String(cameras.length) : ''),
      el('main', '', cameras.length
        ? el('section', 'card list', ...cameras.map((c) => this.cameraRow(c)))
        : this.empty('No favorites yet', 'Open a road and tap the heart next to a camera. Favorites is the first folder on the glasses.')),
    ]
  }

  private heart(camera: CameraEntry): HTMLButtonElement {
    const favorite = this.store.isFavorite(camera.cameraID)
    const heart = iconButton(favorite ? favoriteIcon : notFavoriteIcon,
      favorite ? 'Remove from favorites' : 'Add to favorites',
      () => this.store.toggleFavorite(camera.cameraID), favorite ? 'on' : '')
    heart.setAttribute('aria-pressed', String(favorite))
    return heart
  }

  // Puts a camera on the Dashboard widget. The last one there cannot be taken off.
  private pin(camera: CameraEntry): HTMLButtonElement {
    const { store } = this
    const on = store.onWidget(camera.cameraID)
    const pin = iconButton(pinIcon, on ? 'Remove from widget' : 'Show on widget',
      () => void store.toggleWidget(camera.cameraID), on ? 'on' : '')
    pin.setAttribute('aria-pressed', String(on))
    return pin
  }

  private cameraRow(camera: CameraEntry): HTMLElement {
    const open = this.openCamera === camera.cameraID
    const toggle = button('row', () => {
      this.openCamera = open ? null : camera.cameraID
      if (!open) this.store.refreshConditions()
      this.render()
    }, el('span', 'row-text',
      el('span', 'title', camera.title),
      el('span', 'dim', [camera.road, camera.place].filter(Boolean).join(' · '))))
    toggle.setAttribute('aria-expanded', String(open))
    return el('div', 'camera', el('div', 'camera-head', toggle, this.pin(camera), this.heart(camera)), open && this.cameraDetail(camera))
  }

  // ─── Road map ──────────────────────────────────────────────────────────────

  // Along the road by milepost, so the arrows follow it.
  private along(road: Road): CameraEntry[] {
    if (this.ordered?.road !== road) {
      const cameras = [...road.cameras].sort((a, b) => (a.milepost ?? Infinity) - (b.milepost ?? Infinity) || 0)
      this.ordered = { road, cameras }
    }
    return this.ordered.cameras
  }

  private roadView(road: Road): HTMLElement[] {
    const { store, glasses } = this
    const cameras = this.along(road)
    const camera = cameras.find((c) => c.cameraID === this.selected)
      ?? cameras.find((c) => store.isFavorite(c.cameraID)) ?? cameras[0]
    this.selected = camera.cameraID
    this.map.show(road.name, cameras, camera.cameraID, store.favoriteIDs)
    this.showPicture(camera)
    const step = (by: number) => {
      const at = cameras.findIndex((c) => c.cameraID === this.selected)
      this.selectCamera(cameras[(at + by + cameras.length) % cameras.length])
    }
    const showing = glasses.connected && glasses.showing === camera.cameraID
    const show = iconButton(glassesIcon, 'Show on glasses', () => glasses.open(camera), showing ? 'on' : '')
    show.setAttribute('aria-pressed', String(showing))
    show.disabled = !glasses.connected
    const arrow = (label: string, by: number, className: string) => {
      const node = iconButton(nextIcon, label, () => step(by), `arrow ${className}`)
      node.id = className
      node.disabled = cameras.length < 2
      return node
    }
    return [
      this.header(road.name, String(cameras.length)),
      el('main', '', this.map.element, el('section', 'card camera road-camera',
        el('div', 'camera-head', el('p', 'title', shortTitle(camera.title)), show, this.pin(camera), this.heart(camera)),
        el('div', 'picture-row',
          arrow('Previous camera', -1, 'previous'), this.picture, arrow('Next camera', 1, 'next')))),
    ]
  }

  private selectCamera(camera: CameraEntry): void {
    this.selected = camera.cameraID
    this.imageVersion = Date.now()
    this.render()
  }

  private showPicture(camera: CameraEntry): void {
    const key = `${camera.cameraID} ${this.imageVersion}`
    if (key === this.pictureKey) return
    this.pictureKey = key
    this.picture.replaceChildren('Loading image...')
    const img = new Image()
    const done = (content: Node | string) => { if (key === this.pictureKey) this.picture.replaceChildren(content) }
    img.alt = camera.title
    img.onload = () => done(img)
    img.onerror = () => done('Image unavailable')
    img.src = `${proxied(camera.imageURL)}&v=${this.imageVersion}`
  }

  // The glasses moved to another camera.
  updateShowing(): void {
    if (this.view.name === 'road') this.render()
  }

  // ─── Location ──────────────────────────────────────────────────────────────

  useLocation(create: (onChange: () => void) => LocationWatcher): void {
    this.location = create(() => this.updateLocation())
    this.syncLocation()
  }

  // Only followed while it can be seen: on a road map, or in Settings to ask
  // for permission and say whether it works.
  private syncLocation(): void {
    const visible = !document.hidden && (this.view.name === 'road' || this.view.name === 'settings')
    this.location?.setActive(this.store.showLocation && visible)
    this.updateLocation()
  }

  private updateLocation(): void {
    const state = this.location?.state ?? 'off'
    const point = typeof state === 'object' ? project(state.latitude, state.longitude) : null
    this.map.setLocation(point)
    this.locationText.textContent = state === 'waiting' ? 'Finding you...'
      : state === 'unavailable' ? 'Not available. Allow location for the Even app in your phone settings.'
      : point && !inState(point) ? `You are outside ${STATES[this.store.state].name}, so the map leaves you out.`
      : 'Show where you are on the road map'
  }

  // Traffic, weather and alerts for the open camera.
  private updateConditions(): void {
    const camera = this.store.roads.flatMap((r) => r.cameras).find((c) => c.cameraID === this.openCamera)
    const known = camera && this.store.conditions(camera)
    this.conditions.replaceChildren(...(known ? [
      ...[known.temperature, ...known.traffic, ...known.road, ...known.sky, ...known.wind].filter(Boolean).map((line) => el('p', '', line)),
      ...known.alerts.map((text) => el('p', 'alert', text)),
    ] : []))
  }

  private cameraDetail(camera: CameraEntry): HTMLElement {
    this.updateConditions()
    const frame = el('div', 'frame', 'Loading image...')
    const img = new Image()
    img.alt = camera.title
    img.onload = () => frame.replaceChildren(img)
    img.onerror = () => frame.replaceChildren('Image unavailable')
    img.src = `${proxied(camera.imageURL)}&v=${this.imageVersion}`
    const show = button('button yellow', () => this.glasses.open(camera), icon(glassesIcon), 'Show on glasses')
    show.disabled = !this.glasses.connected
    return el('div', 'camera-detail',
      frame,
      this.conditions,
      el('div', 'actions', show, iconButton(refreshIcon, 'Refresh image', () => {
        this.imageVersion = Date.now()
        this.store.refreshConditions(true)
        this.render()
      })))
  }

  // ─── Settings ──────────────────────────────────────────────────────────────

  private settingsView(): HTMLElement[] {
    return [this.header('Settings'), el('main', '',
      this.camerasCard(), this.glassesCard(), this.optionsCard(), this.widgetCard(), this.lookCard(), this.sizeCard(), this.mapCard(), this.logCard())]
  }

  private cardTitle(title: string, dot?: 'good' | 'bad' | 'idle'): HTMLElement {
    return el('h2', '', dot && el('span', `dot ${dot}`), title)
  }

  // A title with an info button that shows or hides what the card does.
  private explainedTitle(title: string, ...lines: (string | false)[]): HTMLElement[] {
    const open = this.explained.has(title)
    const info = iconButton(infoIcon, `About ${title.toLowerCase()}`, () => {
      if (!this.explained.delete(title)) this.explained.add(title)
      this.render()
    }, 'info')
    info.setAttribute('aria-expanded', String(open))
    return [el('div', 'split', this.cardTitle(title), info), ...(open ? lines.filter(Boolean).map((line) => el('p', 'dim', line)) : [])]
  }

  private codeValue(code: string): HTMLElement {
    const text = { hidden: `••••${code.slice(-4)}`, copied: 'Copied', shown: code }[this.codeState]
    const value = el('span', `value ${this.codeState === 'shown' ? 'selectable' : ''}`, text)
    value.setAttribute('role', 'status')
    return value
  }

  // When the phone refuses to copy, the code is shown to be selected by hand.
  private async copyCode(): Promise<void> {
    clearTimeout(this.codeTimer)
    this.codeState = await copyText(this.store.accessCode) ? 'copied' : 'shown'
    if (this.view.name !== 'settings') {
      this.codeState = 'hidden'
      return
    }
    this.render()
    if (this.codeState === 'shown') return
    this.codeTimer = setTimeout(() => {
      this.codeState = 'hidden'
      if (this.view.name === 'settings') this.render()
    }, COPIED_MS)
  }

  private statePicker(): HTMLElement {
    const { store } = this
    const select = el('select', 'input', ...Object.entries(STATES).map(([id, { name }]) => new Option(name, id))) as HTMLSelectElement
    select.id = 'state'
    select.value = store.state
    select.addEventListener('change', () => store.setState(select.value as StateID))
    return el('label', 'picker', el('span', '', 'State'), select)
  }

  // Which state's cameras to show, and the access code if it needs one.
  private camerasCard(): HTMLElement {
    const { store } = this
    const { status, accessCode } = store
    const { needsCode } = STATES[store.state]
    const dot = status.kind === 'ready' ? 'good' : status.kind === 'error' ? 'bad' : 'idle'
    const error = status.kind === 'error' && el('p', 'notice error', status.message)

    if (store.canLoad) {
      const count = store.roads.reduce((n, r) => n + r.cameras.length, 0)
      return el('section', 'card',
        this.cardTitle('Cameras', dot),
        this.statePicker(),
        needsCode && accessCode && el('div', 'field', el('span', 'dim', 'Your code'), this.codeValue(accessCode),
          iconButton(copyIcon, 'Copy access code', () => void this.copyCode()),
          iconButton(closeIcon, 'Remove access code', () => {
            this.codeState = 'hidden'
            store.clearAccessCode()
          })),
        el('div', 'field', el('span', 'dim', 'Loaded'),
          el('span', 'value', status.kind === 'loading' ? 'Loading...' : count ? `${count} on ${plural(store.roads.length, 'road')}` : 'Not loaded'),
          iconButton(refreshIcon, 'Refresh cameras', () => void store.load())),
        error,
        needsCode && accessCode && el('p', 'dim', 'Used only when Road View\'s own code does not work.'),
        !needsCode && el('p', 'dim', `Pictures from ${STATES[store.state].agency}. Traffic, weather and alerts are for Washington.`))
    }

    const input = el('input', 'input') as HTMLInputElement
    input.id = 'access-code'
    input.placeholder = 'Access code'
    input.autocomplete = 'off'
    input.autocapitalize = 'off'
    input.spellcheck = false
    input.value = this.codeDraft
    input.setAttribute('aria-label', 'WSDOT access code')
    input.addEventListener('input', () => { this.codeDraft = input.value })
    const form = el('form', 'inline-form', input, el('button', 'button yellow', status.kind === 'loading' ? 'Loading...' : 'Save'))
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const code = this.codeDraft.trim()
      if (code && store.status.kind !== 'loading') void store.load(code).then(() => { if (store.accessCode) this.codeDraft = '' })
    })
    const link = el('a', '', 'Get a free code') as HTMLAnchorElement
    link.href = 'https://wsdot.wa.gov/traffic/api/'
    link.target = '_blank'
    link.rel = 'noreferrer'
    return el('section', 'card', this.cardTitle('Cameras', dot), this.statePicker(), form, error,
      el('p', 'dim', 'Road View\'s own WSDOT code is not working right now. Add a free one of yours, stored on this phone. ', link))
  }

  private glassesCard(): HTMLElement {
    const { glasses } = this
    return el('section', 'card split',
      el('div', '', this.cardTitle('Glasses', glasses.connected ? 'good' : 'bad'),
        glasses.detail && el('p', 'dim', glasses.detail)),
      !glasses.connected && button('button yellow', () => void glasses.connect(), icon(glassesIcon), 'Connect'))
  }

  // Switches for the previews on the glasses, applied right away.
  private optionsCard(): HTMLElement {
    return el('section', 'card list',
      this.optionRow('carousel', 'Carousel', 'Show the previous and next camera above and below'),
      this.optionRow('icons', 'Group icons', 'Show an icon beside the road or group name'),
      this.optionRow('title', 'Camera name in title', 'Show it beside the road name in the camera list; the carousel gets less room'),
      this.optionRow('nearby', 'Nearby roads', 'Show other roads around the one on the map; off is faster'))
  }

  // Which favorites the Dashboard widget shows.
  private widgetCard(): HTMLElement {
    const { store } = this
    const { favorites } = store
    const [first, second] = store.widgetShows
    if (!first) return el('section', 'card', this.cardTitle('Dashboard widget'), el('p', 'dim', 'Tap the pin next to a camera to show it on your Dashboard.'))
    const picker = (id: string, label: string, value: number, cameras: CameraEntry[], none: boolean, pick: (id: number) => void) => {
      const select = el('select', 'input',
        ...cameras.map((c) => new Option(`${c.road}: ${shortTitle(c.title)}`, String(c.cameraID))),
        none && new Option('None', String(NO_SECOND))) as HTMLSelectElement
      select.id = id
      select.value = String(value)
      select.addEventListener('change', () => pick(Number(select.value)))
      return el('label', 'picker', el('span', '', label), select)
    }
    return el('section', 'card', this.cardTitle('Dashboard widget'),
      picker('widget-first', 'Camera', first.cameraID, favorites, false,
        (id) => store.setWidget({ ...store.widget, first: id })),
      picker('widget-second', 'Second', second?.cameraID ?? NO_SECOND, favorites.filter((c) => c !== first), true,
        (id) => store.setWidget({ first: first.cameraID, second: id })),
      el('p', 'dim', second ? 'You can also tap the pin next to a camera. Choose None to show one camera with more details.' : 'One camera, with its alert written out. Tap the pin next to another to add it.'))
  }

  // Sliders for the picture on the glasses. The preview follows the finger; the
  // glasses get the new look when it lets go.
  private lookCard(): HTMLElement {
    const { store } = this
    const draft: PictureLook = { ...store.look }
    const slider = (key: keyof PictureLook, label: string) => {
      const input = el('input', '') as HTMLInputElement
      input.type = 'range'
      input.id = `look-${key}`
      input.min = '0'
      input.max = '100'
      input.step = '5'
      input.value = String(draft[key])
      const value = el('span', 'dim', input.value)
      input.addEventListener('input', () => {
        draft[key] = Number(input.value)
        value.textContent = input.value
        void this.previewLook(draft)
      })
      input.addEventListener('change', () => store.setLook({ ...draft }))
      return el('label', 'slider', el('span', '', label), input, value)
    }
    const changed = store.options.neighbors !== 50 || (Object.keys(DEFAULT_LOOK) as (keyof PictureLook)[]).some((key) => store.look[key] !== DEFAULT_LOOK[key])
    const reset = button('button muted', () => {
      store.setLook(DEFAULT_LOOK)
      store.setOption('neighbors', 50)
    }, 'Reset')
    reset.disabled = !changed
    void this.previewLook(draft)
    return el('section', 'card look',
      ...this.explainedTitle('Picture on glasses',
        'Contrast, brightness and sharpness change every picture on the glasses. The one below shows the result.',
        'Carousel is how much of the previous and next picture shows, as far as there is room. A smaller preview leaves more.',
        'Edge fade is how those two fade to black.'),
      this.lookPreview,
      slider('contrast', 'Contrast'), slider('brightness', 'Brightness'), slider('sharpness', 'Sharpness'),
      this.percentSlider('neighbors', 'Carousel', 15), slider('fade', 'Edge fade'),
      reset)
  }

  private percentSlider(key: 'preview' | 'full' | 'neighbors', label: string, min = 25): HTMLElement {
    const { store } = this
    const input = el('input', '') as HTMLInputElement
    Object.assign(input, { type: 'range', id: `picture-${key}`, min: String(min), max: '100', step: '5' })
    input.value = String(store.options[key])
    const percent = el('span', 'dim', `${input.value}%`)
    input.addEventListener('input', () => { percent.textContent = `${input.value}%` })
    input.addEventListener('change', () => store.setOption(key, Number(input.value)))
    return el('label', 'slider', el('span', '', label), input, percent)
  }

  private sizeCard(): HTMLElement {
    const { store } = this
    const { options } = store
    const full = expandedImages(options)
    const wheel = previewImages(options)
    const reset = button('button muted', () => {
      store.setOption('preview', 100)
      store.setOption('full', 100)
    }, 'Reset')
    reset.disabled = options.preview === 100 && options.full === 100
    return el('section', 'card',
      ...this.explainedTitle('Sizing',
        'Preview is the picture beside the camera list. Full view is the one you see after opening a camera. Smaller pictures are quicker to send.',
        full === 1
          ? 'Full view is now sent as 1 image, so it changes all at once.'
          : `Full view is now sent as ${full} images that arrive one by one. At 60% or less it is 1.`,
        options.carousel && (wheel === 1
          ? 'Preview and carousel are now sent as 1 image, which is fastest.'
          : `Preview and carousel are now sent as ${wheel} images. Lower either one to join them, which is faster.`)),
      this.percentSlider('preview', 'Preview'), this.percentSlider('full', 'Full view'),
      reset)
  }

  // Draws exactly what the glasses would get, one at a time.
  private async previewLook(look: PictureLook): Promise<void> {
    const cameras = this.store.roads.flatMap((r) => r.cameras)
    const camera = cameras.find((c) => c.cameraID === this.glasses.showing) ?? this.store.favorites[0] ?? cameras[0]
    this.lookPreview.hidden = !camera
    const key = () => `${camera.cameraID} ${JSON.stringify(look)}`
    if (!camera || this.lookBusy || this.lookShown === key()) return
    this.lookBusy = true
    const drawn = key()
    try {
      if (!this.lookPreview.childNodes.length) this.lookPreview.textContent = 'Loading image...'
      const snapshot = await fetchSnapshot(camera.imageURL)
      const png = await renderWhole(snapshot.image, PREVIEW, look)
      const img = new Image()
      img.alt = `Preview of ${camera.title} on the glasses`
      img.src = `data:image/png;base64,${btoa(png.map((byte) => String.fromCharCode(byte)).join(''))}`
      await img.decode()
      this.lookPreview.replaceChildren(img)
    } catch (err) {
      log(`[look] ${errorText(err)}`)
      this.lookPreview.textContent = 'Image unavailable'
    }
    this.lookShown = drawn
    this.lookBusy = false
    if (key() !== drawn) void this.previewLook(look) // moved on meanwhile
  }

  private mapCard(): HTMLElement {
    const { store } = this
    return el('section', 'card list',
      this.switchRow('show-location', 'My location', this.locationText, store.showLocation, () => store.setShowLocation(!store.showLocation)))
  }

  private optionRow(key: 'carousel' | 'icons' | 'title' | 'nearby', title: string, detail: string, disabled = false): HTMLElement {
    const on = this.store.options[key]
    return this.switchRow(`option-${key}`, title, el('span', 'dim', detail), on, () => this.store.setOption(key, !on), disabled)
  }

  private switchRow(id: string, title: string, detail: HTMLElement, on: boolean, toggle: () => void, disabled = false): HTMLElement {
    const row = button('row', toggle,
      el('span', 'row-text', el('span', 'title', title), detail),
      el('span', 'switch'))
    row.id = id
    row.disabled = disabled
    row.setAttribute('role', 'switch')
    row.setAttribute('aria-checked', String(on))
    return row
  }

  private logCard(): HTMLElement {
    const title = el('div', 'split', this.cardTitle('Debug log'),
      iconButton(this.logOpen ? upIcon : downIcon, this.logOpen ? 'Hide debug log' : 'Show debug log', () => {
        this.logOpen = !this.logOpen
        this.render()
      }))
    if (!this.logOpen) return el('section', 'card', title)
    const output = el('pre', 'log')
    const update = () => {
      output.textContent = logEntries().join('\n') || 'Empty'
      output.scrollTop = output.scrollHeight
    }
    update()
    onLogChange(update)
    return el('section', 'card', title, output, button('button muted', clearLog, 'Clear'))
  }
}
