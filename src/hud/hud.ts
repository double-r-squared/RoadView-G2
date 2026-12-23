import { cachedSnapshot, fetchSnapshot, type Snapshot } from '../api'
import { log } from '../debug'
import { spokenQuery } from '../search'
import type { Voice } from '../speech'
import type { Store } from '../store'
import { errorText, type CameraEntry, type Road } from '../types'
import type { Display, ImageBox, Page, TextBox } from './display'
import { blankTile, renderTiles, type TileGrid } from './images'
import type { HudInput } from './input'
import { clock, fit, listeningRule, navText, plural, RULE, shortTitle, workingRule } from './text'

// Folders (Favorites, then every road) -> Cameras (list with a live preview)
// -> the preview, entered: the border moves to it, as in Autumn G2
// -> the same camera expanded under a one-line header.
// Search (from the menu, or by holding) listens, then opens the results as a
// camera list. Its panel and animated line follow Autumn G2.
type CameraView = 'list' | 'preview' | 'expanded'
type CameraScreen = { name: 'cameras'; folder: string; index: number; view: CameraView }
type SearchScreen = { name: 'search'; phase: 'listening' | 'working' | 'failed'; held: boolean; content: string }
type Screen = { name: 'folders' } | SearchScreen | CameraScreen

const W = 576
const H = 288
const PAD = 6
const PREVIEW_Y = 36 // centers the picture beside the list
const HEADING_H = 31 // one line of text above a list or picture
const MENU_COLOR = 2 // dimmer than the heading
const FOLDERS_NAV_W = 160
const CAMERAS_NAV_W = 200
const PANEL_W = 560
const RULE_W = 540
const MAX_LISTEN_MS = 6_000
const ANIMATION_MS = 100
const SETTLE_MS = 400 // wait for scrolling to stop before loading an image

const PREVIEW: TileGrid = { cols: 1, rows: 2, width: 288, height: 108 }
const EXPANDED: TileGrid = { cols: 2, rows: 2, width: 192, height: 126 }
const EXPANDED_Y = H - EXPANDED.rows * EXPANDED.height
const SIDE_X = EXPANDED.cols * EXPANDED.width + 4

const FAVORITES = 'Favorites'
const SEARCH = 'Search'
const MENU = { refresh: 1, roads: 2, favorites: 3, search: 4 }
const MENU_ITEMS = [
  { id: MENU.search, name: SEARCH },
  { id: MENU.refresh, name: 'Refresh' },
  { id: MENU.roads, name: 'Roads' },
  { id: MENU.favorites, name: FAVORITES },
]

const wrap = (i: number, n: number) => ((i % n) + n) % n

function tileBoxes(grid: TileGrid, x: number, y: number): ImageBox[] {
  return Array.from({ length: grid.cols * grid.rows }, (_, i) => ({
    name: `tile-${i}`,
    x: x + (i % grid.cols) * grid.width,
    y: y + Math.floor(i / grid.cols) * grid.height,
    w: grid.width,
    h: grid.height,
  }))
}

export class Hud {
  private screen: Screen = { name: 'folders' }
  private folderIndex = 0
  private lastRoads: unknown = null
  private lastFavorites: unknown = null
  private lastResults: unknown = null
  private openID = 0 // camera on screen, to find it again when the list changes
  private grid: TileGrid | null = null
  private loadID = 0 // changes whenever the wanted image changes
  private settleTimer: ReturnType<typeof setTimeout> | undefined
  private lastClock = ''
  private listenTimer: ReturnType<typeof setTimeout> | undefined
  private animation: ReturnType<typeof setInterval> | undefined
  private step = 0

  constructor(
    private readonly display: Display,
    private readonly store: Store,
    private readonly voice: Voice,
    private readonly exit: () => void,
  ) {}

  start(): void {
    this.lastRoads = this.store.roads
    this.lastFavorites = this.store.favoriteIDs
    this.lastResults = this.store.results
    this.store.subscribe(() => this.onStoreChange())
    setInterval(() => this.tick(), 5_000)
    this.showFolders()
  }

  // Phone: "Show on glasses".
  openCamera(camera: CameraEntry): void {
    const index = this.cameras(camera.road).findIndex((c) => c.cameraID === camera.cameraID)
    if (index < 0) return
    this.showCameras(camera.road, index, 'expanded')
  }

  input(input: HudInput): void {
    if (input.type === 'foreground') return this.redraw()
    if (input.type === 'menu') return this.onMenu(input.id)
    if (input.type === 'background') {
      if (this.screen.name === 'search') this.showFolders()
      return
    }
    if (this.screen.name === 'search') return this.onSearch(this.screen, input.type)
    if (input.type === 'hold') return this.startSearch(true)
    if (input.type === 'release') return
    if (this.screen.name === 'folders') this.onFolders(input.type)
    else this.onCameras(this.screen, input.type)
  }

  // ─── Input per screen ──────────────────────────────────────────────────────

  private onMenu(id: number): void {
    if (id === MENU.roads) return this.showFolders()
    if (id === MENU.favorites) return this.openFavorites()
    if (id === MENU.search) return this.startSearch(false)
    if (id !== MENU.refresh) return
    if (this.screen.name === 'cameras') this.loadImage(true)
    else void this.store.load()
  }

  private onFolders(type: string): void {
    if (type === 'back') return this.exit()
    const folders = this.folders()
    if (!folders.length) {
      if (type === 'click') void this.store.load()
      return
    }
    if (type === 'click') {
      const { name, cameras } = folders[this.folderIndex]
      if (cameras.length) this.showCameras(name, 0)
      return
    }
    this.folderIndex = wrap(this.folderIndex + (type === 'down' ? 1 : -1), folders.length)
    this.updateFolders()
  }

  private onCameras(screen: CameraScreen, type: string): void {
    const { folder, index, view } = screen
    if (type === 'click') {
      return this.showCameras(folder, index, view === 'list' ? 'preview' : view === 'preview' ? 'expanded' : 'list')
    }
    if (type === 'back') return view === 'list' ? this.showFolders() : this.showCameras(folder, index)
    const cameras = this.cameras(screen.folder)
    if (cameras.length < 2) return
    screen.index = wrap(screen.index + (type === 'down' ? 1 : -1), cameras.length)
    this.openID = cameras[screen.index].cameraID
    if (view === 'expanded') this.display.text('header', this.cameraHeader())
    else this.updateNav(this.cameraLabels(folder), screen.index, CAMERAS_NAV_W)
    this.changeImage()
  }

  // ─── Folders ───────────────────────────────────────────────────────────────

  private folders(): Road[] {
    const { roads, favorites } = this.store
    return roads.length ? [{ name: FAVORITES, cameras: favorites }, ...roads] : []
  }

  private cameras(folder: string): CameraEntry[] {
    if (folder === SEARCH) return this.store.results
    return this.folders().find((f) => f.name === folder)?.cameras ?? []
  }

  private showFolders(): void {
    this.enter({ name: 'folders' }, null)
    const labels = this.folders().map((f) => f.name)
    const x = FOLDERS_NAV_W + 4
    this.show({
      text: [
        this.navBox(labels, this.folderIndex, FOLDERS_NAV_W),
        this.box('preview', x, 0, W - x, 250, this.folderPreview()),
        this.box('clock', 476, 248, 100, 40, this.clockText()),
      ],
    })
  }

  private updateFolders(): void {
    this.updateNav(this.folders().map((f) => f.name), this.folderIndex, FOLDERS_NAV_W)
    this.display.text('preview', this.folderPreview())
  }

  // Favorites with nothing in it cannot be opened, so show why instead.
  private openFavorites(): void {
    if (this.store.favorites.length) return this.showCameras(FAVORITES, 0)
    this.folderIndex = 0
    this.showFolders()
  }

  private folderPreview(): string {
    const { status, accessCode } = this.store
    const folder = this.folders()[this.folderIndex]
    if (!folder) {
      if (status.kind === 'loading') return 'Road View\nLoading cameras...'
      if (status.kind === 'error') return `Road View\n${status.message}\n\nClick to retry`
      if (accessCode) return 'Road View\nNo cameras loaded\n\nClick to load'
      return 'Road View\n\nAdd your WSDOT access code\nin the phone app to begin'
    }
    const { name, cameras } = folder
    if (!cameras.length) return `${name}\nNone yet\n\nAdd cameras in the phone app`
    const px = W - FOLDERS_NAV_W - 4 - PAD * 2
    return [
      fit(name, px),
      plural(cameras.length, 'camera'),
      '',
      ...cameras.slice(0, 4).map((c) => fit(`· ${shortTitle(c.title)}`, px)),
      ...(cameras.length > 4 ? ['...'] : []),
    ].join('\n')
  }

  // ─── Search ────────────────────────────────────────────────────────────────

  // Opened from the menu (tap to finish) or by holding (release to finish).
  private startSearch(held: boolean): void {
    if (!this.store.roads.length) return this.showFolders()
    const screen: SearchScreen = { name: 'search', phase: 'listening', held, content: 'Listening...' }
    this.enter(screen, null)
    this.showSearch(screen)
    this.voice.start().catch((err) => this.failSearch(screen, errorText(err)))
    this.listenTimer = setTimeout(() => this.finishSearch(screen), MAX_LISTEN_MS)
    this.animation = setInterval(() => {
      this.step++
      this.display.text('footer', this.searchFooter(screen))
    }, ANIMATION_MS)
  }

  private onSearch(screen: SearchScreen, type: string): void {
    if (type === 'back') return this.showFolders()
    if (screen.phase === 'listening') {
      if (type === (screen.held ? 'release' : 'click')) this.finishSearch(screen)
    } else if (screen.phase === 'failed') {
      if (type === 'click' || type === 'hold') this.startSearch(type === 'hold')
    }
  }

  private finishSearch(screen: SearchScreen): void {
    if (this.screen !== screen || screen.phase !== 'listening') return
    clearTimeout(this.listenTimer)
    screen.phase = 'working'
    screen.content = 'Searching...'
    this.step = 0
    this.display.text('panel', screen.content)
    this.display.text('footer', this.searchFooter(screen))
    this.voice.stop().then((heard) => {
      if (this.screen !== screen) return
      if (!heard) return this.failSearch(screen, 'Did not catch that')
      const query = spokenQuery(this.store.roads, heard)
      if (!query) return this.failSearch(screen, `No cameras for "${heard}"`)
      this.store.setQuery(query)
      this.showCameras(SEARCH, 0)
    }).catch((err) => this.failSearch(screen, errorText(err)))
  }

  private failSearch(screen: SearchScreen, message: string): void {
    if (this.screen !== screen) return
    log(`[hud] Search: ${message}`)
    this.stopListening()
    screen.phase = 'failed'
    screen.content = message
    this.display.text('panel', fit(message, PANEL_W - 24))
    this.display.text('footer', this.searchFooter(screen))
  }

  private showSearch(screen: SearchScreen): void {
    const x = (W - PANEL_W) / 2
    this.show({
      text: [
        { ...this.box('hint', x, 60, PANEL_W, 68, 'Say a road or a place,\nlike "I-90" or "Snoqualmie"'), color: 2 },
        { ...this.box('panel', x, 136, PANEL_W, 104, fit(screen.content, PANEL_W - 24)), border: true, radius: 12, padding: 10 },
        { ...this.box('footer', (W - RULE_W) / 2, 176, RULE_W, 56, this.searchFooter(screen)), padding: 0, color: 2 },
      ],
    })
  }

  private searchFooter({ phase, held }: SearchScreen): string {
    if (phase === 'listening') return `${listeningRule(this.step)}\n[${held ? 'Release' : 'Tap'} to search]`
    if (phase === 'working') return `${workingRule(this.step)}\n[Double-tap to cancel]`
    return `${RULE}\n[Tap to try again]`
  }

  private stopListening(): void {
    clearTimeout(this.listenTimer)
    clearInterval(this.animation)
    this.step = 0
    this.voice.cancel()
  }

  // ─── Cameras ───────────────────────────────────────────────────────────────

  private showCameras(folder: string, index: number, view: CameraView = 'list'): void {
    const row = this.folders().findIndex((f) => f.name === folder)
    if (row >= 0) this.folderIndex = row
    this.openID = this.cameras(folder)[index].cameraID
    this.enter({ name: 'cameras', folder, index, view }, view === 'expanded' ? EXPANDED : PREVIEW)
    if (view === 'expanded') {
      this.show({
        text: [
          this.headingBox(this.cameraHeader(), W),
          this.box('note', SIDE_X, EXPANDED_Y, W - SIDE_X, H - EXPANDED_Y, 'Loading...'),
        ],
        images: tileBoxes(EXPANDED, 0, EXPANDED_Y),
      })
    } else {
      const x = CAMERAS_NAV_W + 4
      const list = this.navBox(this.cameraLabels(folder), index, CAMERAS_NAV_W)
      this.show({
        text: [
          this.headingBox(fit(folder, CAMERAS_NAV_W - PAD * 2), CAMERAS_NAV_W),
          { ...list, y: HEADING_H, h: H - HEADING_H, padding: 5, color: MENU_COLOR, border: view === 'list' },
          this.box('note', x, PREVIEW_Y, W - x, 60, 'Loading...'),
          ...(view === 'preview' ? [{ ...this.box('focus', x, 0, W - x, H, ''), border: true }] : []),
        ],
        images: tileBoxes(PREVIEW, x + PAD, PREVIEW_Y),
      })
    }
    this.loadImage()
  }

  private cameraLabels(folder: string): string[] {
    return this.cameras(folder).map((c) => shortTitle(c.title))
  }

  private cameraHeader(): string {
    if (this.screen.name !== 'cameras') return ''
    const { title, road } = this.cameras(this.screen.folder)[this.screen.index]
    return fit(`${shortTitle(title)} · ${road}`, W - PAD * 2)
  }

  // Loading or error, and empty once the picture is there. The list view shows
  // it where the picture goes.
  private updateCamera(state: string): void {
    this.display.text('note', state)
  }

  // ─── Images ────────────────────────────────────────────────────────────────

  // The selection moved: clear the old picture at once so it is never shown
  // under the new title, then load when scrolling stops.
  private changeImage(): void {
    this.loadID++
    this.clearTiles(this.loadID)
    this.updateCamera('Loading...')
    clearTimeout(this.settleTimer)
    this.settleTimer = setTimeout(() => this.loadImage(), SETTLE_MS)
  }

  private clearTiles(id: number): void {
    const grid = this.grid
    if (!grid) return
    void blankTile(grid.width, grid.height).then((blank) => {
      if (id !== this.loadID) return
      for (let i = 0; i < grid.cols * grid.rows; i++) this.display.image(`tile-${i}`, blank)
    })
  }

  private loadImage(fresh = false): void {
    if (this.screen.name !== 'cameras') return
    clearTimeout(this.settleTimer)
    const camera = this.cameras(this.screen.folder)[this.screen.index]
    void this.loadCamera(++this.loadID, camera, fresh)
  }

  private async loadCamera(id: number, camera: CameraEntry, fresh: boolean): Promise<void> {
    const grid = this.grid!
    // Text sits on top of the picture, so only the expanded view can say this.
    if (fresh && grid === EXPANDED) this.updateCamera('Refreshing...')
    try {
      const snapshot = await this.snapshot(camera, fresh)
      const tiles = await renderTiles(snapshot.image, grid)
      if (id !== this.loadID) return
      this.updateCamera('')
      tiles.forEach((png, i) => this.display.image(`tile-${i}`, png))
    } catch (err) {
      if (id !== this.loadID) return
      log(`[hud] ${camera.title}: ${errorText(err)}`)
      this.clearTiles(id)
      this.updateCamera(errorText(err))
    }
  }

  private async snapshot(camera: CameraEntry, fresh: boolean): Promise<Snapshot> {
    return (!fresh && cachedSnapshot(camera.imageURL)) || fetchSnapshot(camera.imageURL, fresh)
  }

  // ─── Shared layout ─────────────────────────────────────────────────────────

  private enter(screen: Screen, grid: TileGrid | null): void {
    clearTimeout(this.settleTimer)
    this.stopListening()
    this.loadID++
    this.screen = screen
    this.grid = grid
  }

  private show(page: Page): void {
    this.display.show({ ...page, menu: MENU_ITEMS })
  }

  private box(name: string, x: number, y: number, w: number, h: number, content: string): TextBox {
    return { name, x, y, w, h, content }
  }

  // Its own box, so it can be brighter than the list or text below it.
  private headingBox(content: string, width: number): TextBox {
    return { ...this.box('header', 4, 0, width - 4, HEADING_H, content), padding: 2 }
  }

  private navBox(labels: string[], index: number, width: number): TextBox {
    return { ...this.box('nav', 0, 0, width, H, navText(labels, index, width - PAD * 2 - 2)), border: true }
  }

  private updateNav(labels: string[], index: number, width: number): void {
    this.display.text('nav', navText(labels, index, width - PAD * 2 - 2))
  }

  private clockText(): string {
    this.lastClock = clock()
    return this.lastClock
  }

  private tick(): void {
    if (this.screen.name === 'folders' && clock() !== this.lastClock) {
      this.display.text('clock', this.clockText())
    }
  }

  // ─── Keeping up with the store ─────────────────────────────────────────────

  private redraw(): void {
    const { screen } = this
    if (screen.name === 'folders') this.showFolders()
    else if (screen.name === 'search') this.showSearch(screen)
    else this.showCameras(screen.folder, screen.index, screen.view)
  }

  private onStoreChange(): void {
    const { roads, favoriteIDs, results } = this.store
    const roadsChanged = roads !== this.lastRoads
    const favoritesChanged = favoriteIDs !== this.lastFavorites
    const resultsChanged = results !== this.lastResults
    this.lastRoads = roads
    this.lastResults = results
    this.lastFavorites = favoriteIDs
    const { screen } = this

    if (screen.name === 'folders') {
      this.folderIndex = Math.min(this.folderIndex, roads.length)
      return this.updateFolders()
    }
    if (screen.name === 'search') return
    if (roadsChanged || (resultsChanged && screen.folder === SEARCH) || (favoritesChanged && screen.folder === FAVORITES)) {
      // Stay on the open camera, or the nearest one if it left the list.
      const cameras = this.cameras(screen.folder)
      if (!cameras.length) {
        this.folderIndex = Math.min(this.folderIndex, roads.length)
        return this.showFolders()
      }
      const found = cameras.findIndex((c) => c.cameraID === this.openID)
      const index = found >= 0 ? found : screen.folder === SEARCH ? 0 : Math.min(screen.index, cameras.length - 1)
      this.showCameras(screen.folder, index, screen.view)
    }
  }
}
