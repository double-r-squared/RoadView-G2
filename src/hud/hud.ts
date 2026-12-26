import { cachedSnapshot, fetchSnapshot, type Snapshot } from '../api'
import { log } from '../debug'
import { spokenQuery } from '../search'
import type { Voice } from '../speech'
import { STATES } from '../states'
import type { Store } from '../store'
import { errorText, type CameraEntry, type GlassesOptions, type PictureLook, type Road } from '../types'
import type { Display, ImageBox, Page, TextBox } from './display'
import { groupIcon, iconSVG, type GroupIcon } from './group-icon'
import { blankPicture, joinWheel, renderIcon, renderTiles, renderWheel, type PictureSize, type Tile, type WheelSize } from './images'
import type { HudInput } from './input'
import { MAP, renderRouteMap } from './route-map'
import { alignRight, clock, fit, fitsBox, LINE_HEIGHT, listeningRule, MARKER_W, navText, plural, RULE, shortTitle, workingRule } from './text'

// Folders (Favorites, then every road) -> Cameras (list with a live preview)
// -> the same camera expanded under a one-line header, where a click saves it
//    to the favorites or removes it.
// Search (from the menu, or by holding) listens, then opens the results as a
// camera list. Its panel and animated line follow Autumn G2.
type CameraView = 'list' | 'expanded'
type CameraScreen = { name: 'cameras'; folder: string; index: number; view: CameraView }
type SearchScreen = { name: 'search'; phase: 'listening' | 'working' | 'failed'; held: boolean; content: string }
// Every camera fills the same places; anything unknown is left out.
//   side         beside the preview: short facts, one per line
//   text         beside the expanded picture: everything, with the alerts in full
interface CameraInfo { side: string; text: string }
const NO_INFO: CameraInfo = { side: '', text: '' }
type Screen = { name: 'folders' } | SearchScreen | CameraScreen

const W = 576
const H = 288
const PAD = 6
const LABEL_X = PAD + MARKER_W // where the names in a list start
const HEADING_H = 31 // one line of text above a list or picture
const MENU_COLOR = 2 // dimmer than the heading
const NAV_W = 150
const LIST_PAD = 5
const NAV_LINES = Math.floor((H - 2 * PAD) / LINE_HEIGHT)
const LIST_LINES = Math.floor((H - HEADING_H - 2 * LIST_PAD) / LINE_HEIGHT) // under the title
const PANE_X = NAV_W + 4
const PANEL_W = 560
const RULE_W = 540
const MAX_LISTEN_MS = 6_000
const ANIMATION_MS = 100
const MAX_TEXT = 1_000 // limit for a new text box
const SETTLE_MS = 400 // wait for scrolling to stop before getting a folder ready
const LOAD_SETTLE_MS = 250 // the same before loading an image that is not ready
const LOADING = 'Loading...'
const NOTICE_MS = 2_500
// Neighbors whose pictures are made ready in advance, by distance in the
// direction of scrolling. The wheel shows both sides, so those go first there.
const BUFFER = { wheel: [1, -1, 2, 3], expanded: [1, 2, 3, -1] }
const PRELOAD = [0, 1, -1] // what a folder shows when it opens

// The preview is a wheel: the open camera in the middle, with the previous one
// above and the next one below, dimmed and fading out. One image can be at most
// 288x144. Here it never holds a part of a picture, which would show as tearing.
export const PREVIEW = { width: 288, height: 144 }
const EXPANDED = { width: 384, height: 240 } // 8:5
const WHEEL_GAP = 6
const MIN_IMAGE_H = 20 // smallest the glasses accept

// The wheel is centered in the height of the display, or of what a title across it
// leaves.
const titleHeight = ({ title }: GlassesOptions) => (title ? HEADING_H : 0)
const wheelY = (height: number, top: number) => top + Math.floor((H - top - height) / 2)

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const scaled = (width: number, percent: number) => Math.floor((width * clamp(percent, 25, 100)) / 100 / 8) * 8

// The same settings always give the same object, as pictures that are ready are
// kept by size.
function remember<T>(make: (percent: number, neighbors: number, top: number) => T) {
  const made = new Map<string, T>()
  return (percent: number, neighbors = 0, top = 0): T => {
    const key = `${percent} ${neighbors} ${top}`
    const size = made.get(key) ?? make(percent, neighbors, top)
    made.set(key, size)
    return size
  }
}

// Joins as many pictures as fit in one image: fewer images are sent faster, and
// what is in one image changes at once.
const previewSize = remember((percent, neighbors, top): WheelSize => {
  const width = scaled(PREVIEW.width, percent)
  const height = width / 2
  const wanted = Math.round((height * neighbors) / 100)
  const all = height + 2 * (wanted + WHEEL_GAP)
  if (all <= PREVIEW.height) return { width, height, strip: wanted, images: 1, joined: all, openY: wanted + WHEEL_GAP }
  const room = wheelY(height, top) - top - WHEEL_GAP
  const strip = clamp(wanted, MIN_IMAGE_H, Math.min(height, room))
  const two = height + WHEEL_GAP + strip
  if (two <= PREVIEW.height) return { width, height, strip, images: 2, joined: two, openY: 0 }
  return { width, height, strip, images: 3, joined: height, openY: 0 }
})

const expandedSize = remember((percent): PictureSize => {
  const width = scaled(EXPANDED.width, percent)
  return { width, height: Math.round((width * EXPANDED.height) / EXPANDED.width) }
})

// The expanded picture may be larger than one image: up to 60% it is one, up to
// 75% two, and above that a mosaic of four, which arrive one after another.
function tilesOf({ width, height }: PictureSize): (Tile & { name: string })[] {
  const split = (length: number, max: number) => {
    const first = length > max ? Math.ceil(length / 2) : length
    return first < length ? [[0, first], [first, length - first]] : [[0, length]]
  }
  return split(height, PREVIEW.height).flatMap(([y, h]) => split(width, PREVIEW.width).map(([x, w]) => ({ x, y, w, h })))
    .map((tile, i) => ({ ...tile, name: i ? `picture${i + 1}` : 'picture' }))
}

const isPreview = (size: PictureSize | null): size is WheelSize => !!size && 'strip' in size

// How many images the preview takes with its neighbors.
export function previewImages(options: GlassesOptions): number {
  return options.carousel ? previewSize(options.preview, options.neighbors, titleHeight(options)).images : 1
}

// The same for the expanded picture.
export function expandedImages({ full }: GlassesOptions): number {
  return tilesOf(expandedSize(full)).length
}

const WHEEL_X = PANE_X + 3
const STRIPS = [ // place: index in what renderWheel() returns
  { name: 'above', step: -1, place: 1 },
  { name: 'below', step: 1, place: 2 },
]
const EXPANDED_Y = 36
const MAP_BOX: ImageBox = { name: 'map', x: PANE_X + (W - PANE_X - MAP.width) / 2, y: 74, w: MAP.width, h: MAP.height } // centered under two lines of text
const ICON: ImageBox = { name: 'icon', x: 0, y: 6, w: 20, h: 20 } // left of the group name
const ICON_SIZE = 18
const STAR_W = 32

// The text beside the expanded picture.
function infoArea({ width }: PictureSize) {
  const x = width + 4
  return { x, y: EXPANDED_Y - PAD, w: W - x, h: H - EXPANDED_Y + PAD }
}

const FAVORITES = 'Favorites'
const SEARCH = 'Search'
const SAVED = '★'
const NOT_SAVED = '☆'
const MENU = { refresh: 1, favorites: 3, search: 4 }
const MENU_ITEMS = [
  { id: MENU.search, name: SEARCH },
  { id: MENU.refresh, name: 'Refresh' },
  { id: MENU.favorites, name: FAVORITES },
]

const wrap = (i: number, n: number) => ((i % n) + n) % n

export class Hud {
  private screen: Screen = { name: 'folders' }
  private folderIndex = 0
  private lastRoads: unknown = null
  private lastFavorites: unknown = null
  private lastResults: unknown = null
  onShow: (cameraID: number | null) => void = () => {} // told what the glasses show
  private keptFavorites: CameraEntry[] | null = null // see showCameras()
  private openID = 0 // camera on screen, to find it again when the list changes
  private size: PictureSize | null = null
  private info: CameraInfo = NO_INFO // shown for the open camera
  private lastOptions!: GlassesOptions // set by start()
  private lastLook!: PictureLook
  private lastConditions: unknown = null
  private note = '' // text over the picture
  private notice = '' // for a moment in place of the open camera's name
  private noticeTimer: ReturnType<typeof setTimeout> | undefined
  private direction = 1 // last scroll: 1 down, -1 up
  // Pictures ready to send, kept as long as their snapshot is.
  private ready = new WeakMap<Snapshot, Map<PictureSize, number[][]>>()
  private parts = new WeakMap<number[][], HTMLCanvasElement[]>() // of ready previews, to join
  private joinID = 0
  private mapID = 0
  private loadID = 0 // changes whenever the wanted image changes
  private settleTimer: ReturnType<typeof setTimeout> | undefined
  private lastClock = ''
  private listenTimer: ReturnType<typeof setTimeout> | undefined
  private animation: ReturnType<typeof setInterval> | undefined
  private step = 0

  constructor(
    private readonly display: Display,
    private readonly store: Store,
    private readonly voice: Voice | null, // null: no voice search
    private readonly exit: () => void,
  ) {}

  start(): void {
    this.lastRoads = this.store.roads
    this.lastFavorites = this.store.favoriteIDs
    this.lastResults = this.store.results
    this.lastOptions = this.store.options
    this.lastLook = this.store.look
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
    if (input.type === 'hold') {
      if (this.screen.name === 'cameras' && this.screen.view === 'expanded') return this.toggleWidget()
      return this.startSearch(true)
    }
    if (input.type === 'release') return
    if (this.screen.name === 'folders') this.onFolders(input.type)
    else this.onCameras(this.screen, input.type)
  }

  // ─── Input per screen ──────────────────────────────────────────────────────

  private onMenu(id: number): void {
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
      return view === 'list' ? this.showCameras(folder, index, 'expanded') : this.store.toggleFavorite(this.openID)
    }
    if (type === 'back') return view === 'list' ? this.showFolders() : this.showList(folder, index)
    const cameras = this.cameras(screen.folder)
    if (cameras.length < 2) return
    this.direction = type === 'down' ? 1 : -1
    this.select(screen, wrap(screen.index + this.direction, cameras.length))
  }

  // Puts the open camera on the Dashboard widget or takes it off, and says so.
  private toggleWidget(): void {
    const result = this.store.toggleWidget(this.openID)
    this.notice = !result ? 'The widget needs one camera'
      : !result.added ? 'Removed from widget'
        : result.replaced ? `On widget, replaces ${shortTitle(result.replaced.title)}` : 'Added to widget'
    this.display.text('header', this.cameraHeader())
    clearTimeout(this.noticeTimer)
    this.noticeTimer = setTimeout(() => {
      this.notice = ''
      if (this.screen.name === 'cameras') this.display.text('header', this.cameraHeader())
    }, NOTICE_MS)
  }

  // Changes the open camera on the page that is already there. A new page would
  // clear the pictures, so that is only for text that may be scrolled down: the
  // glasses keep the scroll position of a box.
  private select(screen: CameraScreen, index: number): void {
    const { folder, view } = screen
    screen.index = index
    this.notice = ''
    this.openID = this.cameras(folder)[index].cameraID
    this.onShow(this.openID)
    const info = this.cameraInfo()
    const area = infoArea(this.size!)
    if (info.text !== this.info.text && !fitsBox(this.info.text, area.w - PAD * 2, area.h - PAD * 2)) {
      return this.showCameras(folder, index, view, true)
    }
    this.showInfo(info)
    this.display.text('header', this.cameraHeader())
    if (view === 'expanded') this.display.text('star', this.starText())
    else this.updateNav(this.cameraLabels(folder), index, NAV_W)
    this.changeImage()
  }

  // ─── Folders ───────────────────────────────────────────────────────────────

  private folders(): Road[] {
    const { roads, favorites } = this.store
    return roads.length ? [{ name: FAVORITES, cameras: favorites }, ...roads] : []
  }

  private cameras(folder: string): CameraEntry[] {
    if (folder === SEARCH) return this.store.results
    if (folder === FAVORITES && this.keptFavorites) return this.keptFavorites
    return this.folders().find((f) => f.name === folder)?.cameras ?? []
  }

  private showFolders(): void {
    this.enter({ name: 'folders' }, null)
    const labels = this.folders().map((f) => f.name)
    const x = NAV_W + 4
    this.show({
      text: [
        this.navBox(labels, this.folderIndex, NAV_W),
        this.box('preview', x, 0, W - x, 250, this.folderPreview()),
        this.box('clock', 476, 248, 100, 40, this.clockText()),
      ],
      images: [MAP_BOX],
    })
    void this.showMap()
    this.preloadFolder()
  }

  private updateFolders(): void {
    this.updateNav(this.folders().map((f) => f.name), this.folderIndex, NAV_W)
    this.display.text('preview', this.folderPreview())
    void this.showMap()
    this.preloadFolder()
  }

  // The map of the selected folder. It replaces the previous one in place, and
  // the display skips it when nothing changed.
  private async showMap(): Promise<void> {
    const id = ++this.mapID
    const folder = this.folders()[this.folderIndex]
    try {
      const png = folder?.cameras.length
        ? await renderRouteMap(folder.name, folder.cameras, this.store.options.nearby)
        : await blankPicture(MAP.width, MAP.height)
      if (id === this.mapID) this.display.image(MAP_BOX.name, png)
    } catch (err) {
      log(`[hud] Map: ${errorText(err)}`)
    }
  }

  // Once scrolling stops on a folder, makes its first pictures ready, so opening
  // it only has to send them.
  private preloadFolder(): void {
    clearTimeout(this.settleTimer)
    const cameras = this.folders()[this.folderIndex]?.cameras ?? []
    if (!cameras.length) return
    const id = ++this.loadID
    this.settleTimer = setTimeout(async () => {
      this.fetchAhead(cameras, 0, PRELOAD)
      for (const step of PRELOAD) {
        if (id !== this.loadID) return
        const camera = cameras[wrap(step, cameras.length)]
        // A failure is reported when the folder is opened.
        if (!this.readyPictures(camera, this.previewSize)) await this.prepare(camera, this.previewSize).catch(() => {})
      }
    }, SETTLE_MS)
  }

  // Starts these downloads together. Whoever needs one of them joins it.
  private fetchAhead(cameras: CameraEntry[], index: number, steps: number[]): void {
    for (const step of steps) fetchSnapshot(cameras[wrap(index + step, cameras.length)].imageURL).catch(() => {})
  }

  // Favorites with nothing in it cannot be opened, so show why instead.
  private openFavorites(): void {
    if (this.store.favorites.length) return this.showCameras(FAVORITES, 0)
    this.folderIndex = 0
    this.showFolders()
  }

  private folderPreview(): string {
    const { status, canLoad } = this.store
    const folder = this.folders()[this.folderIndex]
    if (!folder) {
      if (status.kind === 'loading') return 'Road View\nLoading cameras...'
      if (status.kind === 'error') return `Road View\n${status.message}\n\nClick to retry`
      if (canLoad) return 'Road View\nNo cameras loaded\n\nClick to load'
      return 'Road View\n\nAdd your WSDOT access code\nin the phone app to begin,\nor choose another state'
    }
    const { name, cameras } = folder
    if (!cameras.length) return `${name}\nNone yet\n\nAdd cameras in the phone app`
    const px = W - NAV_W - 4 - PAD * 2
    return `${fit(name, px)}\n${plural(cameras.length, 'camera')}`
  }

  // ─── Search ────────────────────────────────────────────────────────────────

  // Opened from the menu (tap to finish) or by holding (release to finish).
  private startSearch(held: boolean): void {
    const { voice } = this
    if (!voice) return
    if (!this.store.roads.length) return this.showFolders()
    const screen: SearchScreen = { name: 'search', phase: 'listening', held, content: 'Listening...' }
    this.enter(screen, null)
    this.showSearch(screen)
    voice.start().catch((err) => this.failSearch(screen, errorText(err)))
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
    if (!this.voice || this.screen !== screen || screen.phase !== 'listening') return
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
    log(`[hud] Search: ${message.replace(/".*"/, '(what was heard)')}`)
    this.stopListening()
    screen.phase = 'failed'
    screen.content = message
    this.display.text('panel', fit(message, PANEL_W - 24))
    this.display.text('footer', this.searchFooter(screen))
  }

  private showSearch(screen: SearchScreen): void {
    const { road, place } = STATES[this.store.state].example
    const x = (W - PANEL_W) / 2
    this.show({
      text: [
        { ...this.box('hint', x, 60, PANEL_W, 68, `Say a road or a place,\nlike "${road}" or "${place}"`), color: 2 },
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
    this.voice?.cancel()
  }

  // ─── Cameras ───────────────────────────────────────────────────────────────

  // Back from an expanded camera, to its place in the list. One that is no
  // longer a favorite has left that list, which may now be empty.
  private showList(folder: string, index: number): void {
    this.keptFavorites = null
    const cameras = this.cameras(folder)
    if (!cameras.length) return this.showFolders()
    const found = cameras.findIndex((c) => c.cameraID === this.openID)
    this.showCameras(folder, found >= 0 ? found : Math.min(index, cameras.length - 1))
  }

  private showCameras(folder: string, index: number, view: CameraView = 'list', scrolling = false): void {
    // While a favorite is expanded the list stays as it was, so a camera that is
    // removed stays open and another click saves it again.
    this.keptFavorites = folder === FAVORITES && view === 'expanded' ? this.cameras(FAVORITES) : null
    const row = this.folders().findIndex((f) => f.name === folder)
    if (row >= 0) this.folderIndex = row
    this.openID = this.cameras(folder)[index].cameraID
    this.enter({ name: 'cameras', folder, index, view }, view === 'expanded' ? this.expandedSize : this.previewSize)
    const info = this.info = this.cameraInfo()
    // A picture that is ready replaces the old one directly.
    const note = this.note = this.readyPictures(this.cameras(folder)[index], this.size!) ? '' : LOADING
    if (view === 'expanded') {
      const area = infoArea(this.size!)
      this.show({
        capture: 'info',
        text: [
          { ...this.headingBox(this.cameraHeader(), W), x: 2, w: W - STAR_W - 2, y: 2, h: HEADING_H - 2, padding: 0 },
          { ...this.box('star', W - STAR_W, 2, STAR_W, HEADING_H - 2, this.starText()), padding: 0 },
          this.box('note', 0, EXPANDED_Y, area.x - 4, 60, note),
          this.box('info', area.x, area.y, area.w, area.h, info.text),
        ],
        images: tilesOf(this.size!).map((tile) => ({ ...tile, y: EXPANDED_Y + tile.y })),
      })
    } else {
      const icon = this.store.options.icons ? this.iconFor(folder) : null
      const size = this.previewSize
      const { width, height, strip, openY } = size
      const joined = this.isJoined
      const sideX = WHEEL_X + width + 2
      const top = titleHeight(this.store.options)
      const y = wheelY(height, top)
      const list = this.navBox(this.cameraLabels(folder), index, NAV_W)
      this.show({
        text: [
          { ...this.headingBox(this.cameraHeader(), W), x: LABEL_X - 2, w: top ? W - LABEL_X + 2 : NAV_W - LABEL_X + 2 },
          { ...list, y: HEADING_H, h: H - HEADING_H, padding: LIST_PAD, color: MENU_COLOR, border: true },
          this.box('note', WHEEL_X, wheelY(PREVIEW.height, top), PREVIEW.width, 60, this.noteText()),
          { ...this.box('side', sideX, y, W - sideX - 2, H - y, this.sideText()), padding: 1 },
        ],
        images: [
          { name: 'picture', x: WHEEL_X, y: joined ? y - openY : y, w: width, h: joined ? size.joined : height },
          ...this.strips.map(({ name, step }) => ({
            name, x: WHEEL_X, y: step < 0 ? y - WHEEL_GAP - strip : y + height + WHEEL_GAP, w: width, h: strip,
          })),
          ...(icon ? [ICON] : []),
        ],
      })
      if (icon) void this.drawIcon(folder, icon)
    }
    if (scrolling && note) this.settleTimer = setTimeout(() => this.loadImage(), LOAD_SETTLE_MS)
    else this.loadImage()
  }

  private iconFor(folder: string): GroupIcon | null {
    if (folder === FAVORITES) return 'favorites'
    if (folder === SEARCH) return 'search'
    return groupIcon(folder, this.cameras(folder))
  }

  private async drawIcon(folder: string, icon: GroupIcon): Promise<void> {
    try {
      const png = await renderIcon(iconSVG(icon), ICON_SIZE, ICON.w)
      if (this.screen.name === 'cameras' && this.screen.folder === folder) this.display.image(ICON.name, png)
    } catch (err) {
      log(`[hud] Icon ${icon}: ${errorText(err)}`)
    }
  }

  private cameraLabels(folder: string): string[] {
    return this.cameras(folder).map((c) => shortTitle(c.title))
  }

  // The road and name of the open camera. The list only names its folder, or starts
  // with it: that is the road unless it is Favorites or Search.
  private cameraHeader(): string {
    if (this.screen.name !== 'cameras') return ''
    const { folder, index, view } = this.screen
    const px = view === 'expanded' ? W - STAR_W - PAD : W - LABEL_X - PAD
    if (this.notice) return fit(this.notice, px)
    const { title, road } = this.cameras(folder)[index]
    if (view === 'list' && !this.store.options.title) return fit(folder, NAV_W - LABEL_X - PAD)
    const names = view === 'list' && folder !== road ? [folder, road] : [road]
    return fit([...names, shortTitle(title)].join(' · '), px)
  }

  private starText(): string {
    return alignRight(this.store.isFavorite(this.openID) ? SAVED : NOT_SAVED, STAR_W - 4)
  }

  // Fills the template for the open camera. The preview only counts alerts, and
  // leaves the road report to the expanded view.
  private cameraInfo(): CameraInfo {
    if (this.screen.name !== 'cameras') return NO_INFO
    const { folder, index, view } = this.screen
    const known = this.store.conditions(this.cameras(folder)[index])
    if (!known) return NO_INFO
    const { traffic, road, sky, wind } = known
    if (view === 'expanded') {
      const facts = [known.temperature, ...traffic, ...road, ...sky, ...wind].filter(Boolean).join('\n')
      const alerts = known.alerts.map((text) => `ALERT:\n${text}`)
      return { side: '', text: [facts, ...alerts].filter(Boolean).join('\n\n').slice(0, MAX_TEXT) }
    }
    const count = known.alerts.length ? [plural(known.alerts.length, 'alert')] : []
    return {
      side: [known.temperature, ...traffic.map((line) => line.replace(' and ', ' & ')), ...sky, ...wind, ...count].filter(Boolean).join('\n'),
      text: '',
    }
  }

  private showInfo(info: CameraInfo): void {
    const before = this.info
    this.info = info
    if (info.side !== before.side) this.display.text('side', this.sideText())
    if (info.text !== before.text) this.display.text('info', info.text)
  }

  // New conditions arrived for the camera on screen.
  private updateInfo(): void {
    if (this.screen.name === 'cameras') this.showInfo(this.cameraInfo())
  }

  // Loading or an error goes where the picture will be. In the preview the last
  // picture stays until the next one replaces it, so Loading goes beside it.
  private updateCamera(state: string): void {
    if (state === this.note) return
    this.note = state
    this.display.text('note', this.noteText())
    this.display.text('side', this.sideText())
  }

  private noteText(): string {
    return isPreview(this.size) && (this.note === LOADING || this.isSmall) ? '' : this.note
  }

  private sideText(): string {
    return this.note === LOADING || this.isSmall ? this.note || this.info.side : this.info.side
  }

  // A small preview has no room for an error, so that goes beside it too.
  private get isSmall(): boolean {
    return isPreview(this.size) && this.size!.width < PREVIEW.width
  }

  // ─── Images ────────────────────────────────────────────────────────────────

  // The selection moved. A picture from the buffer is sent right away; others
  // load when scrolling stops, or now if only the conversion is left. The old
  // picture is never blanked: that would send as much as the new one needs.
  private changeImage(): void {
    if (this.screen.name !== 'cameras' || !this.size) return
    const camera = this.cameras(this.screen.folder)[this.screen.index]
    if (cachedSnapshot(camera.imageURL)) return this.loadImage()
    this.loadID++
    this.updateCamera(LOADING)
    clearTimeout(this.settleTimer)
    this.settleTimer = setTimeout(() => this.loadImage(), LOAD_SETTLE_MS)
  }

  private clearPicture(id: number): void {
    const { size } = this
    if (!size) return
    if (this.isJoined) return void this.sendJoined(id)
    for (const { name, w, h } of isPreview(size) ? [{ name: 'picture', w: size.width, h: size.height }] : tilesOf(size)) {
      void blankPicture(w, h).then((blank) => {
        if (id === this.loadID) this.display.image(name, blank)
      })
    }
  }

  private loadImage(fresh = false): void {
    if (this.screen.name !== 'cameras') return
    clearTimeout(this.settleTimer)
    this.store.refreshConditions(fresh)
    const camera = this.cameras(this.screen.folder)[this.screen.index]
    void this.loadCamera(++this.loadID, camera, fresh)
    this.fetchAhead(this.cameras(this.screen.folder), this.screen.index, this.bufferSteps(this.size!))
  }

  private async loadCamera(id: number, camera: CameraEntry, fresh: boolean): Promise<void> {
    const size = this.size!
    if (fresh && !isPreview(size)) this.display.text('header', 'Refreshing...')
    try {
      const pngs = (!fresh && this.readyPictures(camera, size)) || await this.prepare(camera, size, fresh)
      if (id !== this.loadID) return
      if (!isPreview(size)) this.display.text('header', this.cameraHeader())
      this.updateCamera('')
      if (this.isJoined) void this.sendJoined(id)
      else if (isPreview(size)) this.display.image('picture', pngs[0])
      else tilesOf(size).forEach(({ name }, i) => this.display.image(name, pngs[i]))
    } catch (err) {
      if (id !== this.loadID) return
      log(`[hud] ${camera.title}: ${errorText(err)}`)
      this.clearPicture(id)
      if (!isPreview(size)) this.display.text('header', this.cameraHeader())
      this.updateCamera(errorText(err))
    }
    void this.fillBuffer(id, size)
  }

  private get previewSize(): WheelSize {
    return previewSize(this.store.options.preview, this.store.options.neighbors, titleHeight(this.store.options))
  }

  private get expandedSize(): PictureSize {
    return expandedSize(this.store.options.full)
  }

  // Whether the open camera shares its image with a neighbor.
  private get isJoined(): boolean {
    return isPreview(this.size) && previewImages(this.store.options) < 3 && this.store.options.carousel
  }

  // Neighbors with an image of their own.
  private get strips(): typeof STRIPS {
    if (!isPreview(this.size) || !this.store.options.carousel) return []
    return STRIPS.slice(0, this.size.images - 1)
  }

  // Sends the open camera and the neighbors that share its image, as far as they
  // are ready.
  private async sendJoined(id: number): Promise<void> {
    const { size, screen } = this
    if (screen.name !== 'cameras' || !isPreview(size)) return
    const join = ++this.joinID
    const cameras = this.cameras(screen.folder)
    const part = (step: number, place: number) => {
      if (step && cameras.length < 2) return undefined
      const pngs = this.readyPictures(cameras[wrap(screen.index + step, cameras.length)], size)
      return pngs && this.parts.get(pngs)?.[place]
    }
    const png = await joinWheel(size.images === 1 ? part(-1, 1) : undefined, part(0, 0), part(1, 2), size)
    if (id === this.loadID && join === this.joinID) this.display.image('picture', png)
  }

  private bufferSteps(size: PictureSize): number[] {
    return (isPreview(size) ? BUFFER.wheel : BUFFER.expanded).map((step) => step * this.direction)
  }

  private readyPictures(camera: CameraEntry, size: PictureSize): number[][] | undefined {
    const snapshot = cachedSnapshot(camera.imageURL)
    return snapshot ? this.ready.get(snapshot)?.get(size) : undefined
  }

  private async prepare(camera: CameraEntry, size: PictureSize, fresh = false): Promise<number[][]> {
    const { ready, store: { look } } = this // replaced when the look of the pictures changes
    const snapshot = await fetchSnapshot(camera.imageURL, fresh)
    let pngs: number[][]
    if (isPreview(size)) {
      const wheel = await renderWheel(snapshot.image, size, look)
      pngs = wheel.pngs
      if (size.images < 3) this.parts.set(pngs, wheel.parts)
    } else pngs = await renderTiles(snapshot.image, size, tilesOf(size), look)
    ready.set(snapshot, (ready.get(snapshot) ?? new Map()).set(size, pngs))
    return pngs
  }

  // The glasses cannot hold hidden pictures: stacked images can only change
  // order with a new page, which clears them. So the next three and the previous
  // one wait here, fetched and converted, and only have to be sent. Each is kept
  // in both sizes, starting with the ones visible in the wheel.
  private async fillBuffer(id: number, shown: PictureSize): Promise<void> {
    if (this.screen.name !== 'cameras') return
    const { folder, index } = this.screen
    const cameras = this.cameras(folder)
    const other = isPreview(shown) ? this.expandedSize : this.previewSize
    const steps = this.bufferSteps(shown)
    const wanted: [number, PictureSize][] = [
      ...steps.map((step): [number, PictureSize] => [step, shown]),
      [0, other],
      ...steps.map((step): [number, PictureSize] => [step, other]),
    ]
    const strips = cameras.length > 1 ? this.strips : []
    // With two cameras, the previous and the next one are the same.
    const showStrips = (only?: CameraEntry) => strips.forEach(({ name, step, place }) => {
      const camera = cameras[wrap(index + step, cameras.length)]
      const pngs = this.readyPictures(camera, shown)
      if (pngs && (!only || only === camera)) this.display.image(name, pngs[place])
    })
    showStrips()
    for (const [step, size] of wanted) {
      if (id !== this.loadID) return // moved on; the new camera fills its own
      const camera = cameras[wrap(index + step, cameras.length)]
      if (!camera || this.readyPictures(camera, size)) continue
      try {
        await this.prepare(camera, size)
        if (id !== this.loadID) return
        if (size === shown) showStrips(camera)
        if (size === shown && this.isJoined && (step === 1 || step === -1)) void this.sendJoined(id)
      } catch (err) {
        log(`[hud] Buffer ${camera.title}: ${errorText(err)}`)
        const strip = strips.find((s) => s.step === step)
        if (strip && size === shown && isPreview(shown)) {
          const blank = await blankPicture(shown.width, shown.strip)
          if (id === this.loadID) this.display.image(strip.name, blank)
        }
      }
    }
  }

  // ─── Shared layout ─────────────────────────────────────────────────────────

  private enter(screen: Screen, size: PictureSize | null): void {
    clearTimeout(this.settleTimer)
    this.stopListening()
    this.loadID++
    this.notice = ''
    this.screen = screen
    if (screen.name !== 'cameras') this.keptFavorites = null
    this.size = size
    this.onShow(screen.name === 'cameras' ? this.openID : null)
  }

  private show(page: Page): void {
    this.display.show({ ...page, menu: this.voice ? MENU_ITEMS : MENU_ITEMS.filter((item) => item.id !== MENU.search) })
  }

  private box(name: string, x: number, y: number, w: number, h: number, content: string): TextBox {
    return { name, x, y, w, h, content }
  }

  // Its own box, so it can be brighter than the list or text below it.
  private headingBox(content: string, width: number): TextBox {
    return { ...this.box('header', 4, 0, width - 4, HEADING_H, content), padding: 2 }
  }

  private navBox(labels: string[], index: number, width: number): TextBox {
    return { ...this.box('nav', 0, 0, width, H, this.navText(labels, index, width)), border: true }
  }

  private updateNav(labels: string[], index: number, width: number): void {
    this.display.text('nav', this.navText(labels, index, width))
  }

  private navText(labels: string[], index: number, width: number): string {
    return navText(labels, index, width - PAD * 2 - 2, this.screen.name === 'folders' ? NAV_LINES : LIST_LINES)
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
    const conditionsChanged = this.store.conditionData !== this.lastConditions
    this.lastConditions = this.store.conditionData
    const { options } = this.store
    const lookChanged = this.store.look !== this.lastLook
    const changed = (...keys: (keyof GlassesOptions)[]) => keys.some((key) => options[key] !== this.lastOptions[key])
    const boxesChanged = this.screen.name === 'cameras' && this.screen.view === 'expanded' ? changed('full') : changed('carousel', 'icons', 'title', 'preview', 'neighbors')
    if (lookChanged) this.ready = new WeakMap()
    if (changed('full', 'preview', 'neighbors')) {
      log(`[hud] Preview ${options.preview}%, carousel ${options.neighbors}%, ${plural(previewImages(options), 'image')}; full view ${options.full}%, ${plural(expandedImages(options), 'image')}`)
    }
    this.lastOptions = options
    this.lastLook = this.store.look
    const { screen } = this

    if (screen.name === 'folders') {
      this.folderIndex = Math.min(this.folderIndex, roads.length)
      return this.updateFolders()
    }
    if (screen.name === 'search') return
    if (roadsChanged && this.keptFavorites) {
      const byID = new Map(roads.flatMap((r) => r.cameras).map((c) => [c.cameraID, c]))
      this.keptFavorites = this.keptFavorites.flatMap((c) => byID.get(c.cameraID) ?? [])
    }
    if (roadsChanged || (resultsChanged && screen.folder === SEARCH) || (favoritesChanged && screen.folder === FAVORITES && screen.view === 'list')) {
      // Stay on the open camera, or the nearest one if it left the list.
      const cameras = this.cameras(screen.folder)
      if (!cameras.length) {
        this.folderIndex = Math.min(this.folderIndex, roads.length)
        return this.showFolders()
      }
      const found = cameras.findIndex((c) => c.cameraID === this.openID)
      const index = found >= 0 ? found : screen.folder === SEARCH ? 0 : Math.min(screen.index, cameras.length - 1)
      // A single camera has no neighbors, so theirs have to go.
      if (screen.view === 'list' && cameras.length < 2) return this.showCameras(screen.folder, index)
      return this.select(screen, index)
    }
    if (favoritesChanged && screen.view === 'expanded') this.display.text('star', this.starText())
    if (boxesChanged) return this.showCameras(screen.folder, screen.index, screen.view)
    if (lookChanged) this.loadImage() // sent over the old one
    if (conditionsChanged) this.updateInfo()
  }
}
