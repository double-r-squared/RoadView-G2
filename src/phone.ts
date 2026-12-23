import { proxied } from './api'
import backIcon from './assets/icons/guide-back.svg?raw'
import downIcon from './assets/icons/guide-chevron-drill-down.svg?raw'
import upIcon from './assets/icons/guide-chevron-drill-up.svg?raw'
import searchIcon from './assets/icons/guide-search.svg?raw'
import nextIcon from './assets/icons/guide-chevron-small-drill-in.svg?raw'
import copyIcon from './assets/icons/edit-copy.svg?raw'
import closeIcon from './assets/icons/edit-cross.svg?raw'
import refreshIcon from './assets/icons/edit-restore.svg?raw'
import gearIcon from './assets/icons/menu-gear.svg?raw'
import glassesIcon from './assets/icons/status-glasses.svg?raw'
import favoriteIcon from './assets/icons/status-fav.svg?raw'
import notFavoriteIcon from './assets/icons/status-unfav.svg?raw'
import autoIcon from './assets/icons/status-brightness-auto.svg?raw'
import lightIcon from './assets/icons/status-brightness.svg?raw'
import darkIcon from './assets/icons/status-undisturb.svg?raw'
import { copyText } from './clipboard'
import { clearLog, logEntries, onLogChange } from './debug'
import { plural } from './hud/text'
import { searchRoads } from './search'
import type { Store } from './store'
import type { CameraEntry, GlassesOptions, Road, Theme } from './types'

export interface GlassesLink {
  connected: boolean
  detail: string
  connect(): Promise<void>
  open(camera: CameraEntry): void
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
  private codeDraft = ''
  private codeState: 'hidden' | 'copied' | 'shown' = 'hidden'
  private codeTimer: ReturnType<typeof setTimeout> | undefined
  private listScroll = 0 // position of the road list or search results
  private listQuery = ''
  private scrollBox: HTMLElement | null = null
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
    this.root.classList.toggle('fixed', this.view.name === 'roads')
    this.restoreListScroll()
    if (focused) document.getElementById(focused)?.focus()
    window.scrollTo(0, scroll)
  }

  private go(view: View): void {
    this.view = view
    this.codeState = 'hidden'
    this.openCamera = null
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
    if (view.name === 'favorites') return this.cameraView('Favorites', store.favorites, true)
    if (view.name === 'road') {
      const road = store.roads.find((r) => r.name === view.road)
      if (road) return this.cameraView(road.name, road.cameras, false)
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
    const primary = store.accessCode
      ? button('button yellow wide', () => void store.load(),
          icon(refreshIcon), loading ? 'Loading cameras...' : store.roads.length ? 'Refresh cameras' : 'Load cameras')
      : button('button yellow wide', () => this.go({ name: 'settings' }), 'Add access code')
    primary.disabled = loading

    if (store.query.trim() && store.roads.length) return this.searchResults()
    return [
      primary,
      store.status.kind === 'error' && el('p', 'notice error', store.status.message),
      store.roads.length > 0 && el('section', 'card list',
        this.folderRow('Favorites', store.favorites.length ? plural(store.favorites.length, 'camera') : 'None yet', { name: 'favorites' })),
      store.roads.length > 0 && this.scrolling(el('section', 'card list', ...store.roads.map((r) => this.roadRow(r)))),
      !store.roads.length && !loading && this.empty('No cameras yet', store.accessCode
        ? 'Load the camera list to browse live WSDOT cameras.'
        : 'Road View needs a free WSDOT access code to show live highway cameras.'),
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
    if (!results.length) return [this.empty('No matches', 'Try a road like I-90 or a place like Snoqualmie.')]
    return [this.scrolling(
      roads.length > 0 && el('section', 'card list', ...roads.map((r) => this.roadRow(r))),
      el('section', 'card list', ...results.slice(0, MAX_RESULTS).map((c) => this.cameraRow(c, true))),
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

  private cameraView(title: string, cameras: CameraEntry[], showRoad: boolean): HTMLElement[] {
    return [
      this.header(title, cameras.length ? String(cameras.length) : ''),
      el('main', '', cameras.length
        ? el('section', 'card list', ...cameras.map((c) => this.cameraRow(c, showRoad)))
        : this.empty('No favorites yet', 'Open a road and tap the heart next to a camera. Favorites is the first folder on the glasses.')),
    ]
  }

  private cameraRow(camera: CameraEntry, showRoad: boolean): HTMLElement {
    const open = this.openCamera === camera.cameraID
    const favorite = this.store.isFavorite(camera.cameraID)
    const toggle = button('row', () => {
      this.openCamera = open ? null : camera.cameraID
      if (!open) this.store.refreshConditions()
      this.render()
    }, el('span', 'row-text',
      el('span', 'title', camera.title),
      showRoad && el('span', 'dim', camera.road)))
    toggle.setAttribute('aria-expanded', String(open))
    const heart = iconButton(favorite ? favoriteIcon : notFavoriteIcon,
      favorite ? 'Remove from favorites' : 'Add to favorites',
      () => this.store.toggleFavorite(camera.cameraID), favorite ? 'on' : '')
    heart.setAttribute('aria-pressed', String(favorite))
    return el('div', 'camera', el('div', 'camera-head', toggle, heart), open && this.cameraDetail(camera))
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
      this.accessCard(), this.glassesCard(), this.optionsCard(), this.logCard())]
  }

  private cardTitle(title: string, dot?: 'good' | 'bad' | 'idle'): HTMLElement {
    return el('h2', '', dot && el('span', `dot ${dot}`), title)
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

  private accessCard(): HTMLElement {
    const { store } = this
    const { status, accessCode } = store
    const dot = status.kind === 'ready' ? 'good' : status.kind === 'error' ? 'bad' : 'idle'
    const error = status.kind === 'error' && el('p', 'notice error', status.message)

    if (accessCode) {
      const count = store.roads.reduce((n, r) => n + r.cameras.length, 0)
      return el('section', 'card',
        this.cardTitle('WSDOT access', dot),
        el('div', 'field', el('span', 'dim', 'Code'), this.codeValue(accessCode),
          iconButton(copyIcon, 'Copy access code', () => void this.copyCode()),
          iconButton(closeIcon, 'Remove access code', () => {
            this.codeState = 'hidden'
            store.clearAccessCode()
          })),
        el('div', 'field', el('span', 'dim', 'Cameras'),
          el('span', 'value', status.kind === 'loading' ? 'Loading...' : count ? `${count} on ${plural(store.roads.length, 'road')}` : 'Not loaded'),
          iconButton(refreshIcon, 'Refresh cameras', () => void store.load())),
        error)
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
    return el('section', 'card', this.cardTitle('WSDOT access', dot), form, error,
      el('p', 'dim', 'Stored on this phone. ', link))
  }

  private glassesCard(): HTMLElement {
    const { glasses } = this
    return el('section', 'card split',
      el('div', '', this.cardTitle('Glasses', glasses.connected ? 'good' : 'bad'),
        glasses.detail && el('p', 'dim', glasses.detail)),
      !glasses.connected && button('button yellow', () => void glasses.connect(), icon(glassesIcon), 'Connect'))
  }

  // Switches for the camera preview on the glasses, applied right away.
  private optionsCard(): HTMLElement {
    const { options } = this.store
    return el('section', 'card list',
      this.optionRow('carousel', 'Carousel', 'Show the previous and next camera above and below'),
      this.optionRow('fade', 'Fade edges', 'Fade those two to black', !options.carousel),
      this.optionRow('icons', 'Group icons', 'Show an icon beside the road or group name'))
  }

  private optionRow(key: keyof GlassesOptions, title: string, detail: string, disabled = false): HTMLElement {
    const on = this.store.options[key]
    const row = button('row', () => this.store.setOption(key, !on),
      el('span', 'row-text', el('span', 'title', title), el('span', 'dim', detail)),
      el('span', 'switch'))
    row.id = `option-${key}`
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
