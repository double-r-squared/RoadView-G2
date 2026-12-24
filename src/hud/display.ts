import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ImageRawDataUpdateResult,
  MenuContainerProperty,
  RebuildPageContainer,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { log } from '../debug'
import { errorText } from '../types'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface TextBox extends Box {
  name: string
  content: string
  border?: boolean
  radius?: number
  padding?: number
  color?: number // brightness 0-4
}

export interface ImageBox extends Box {
  name: string
}

export interface Page {
  text: TextBox[]
  images?: ImageBox[] // drawn below the text
  menu?: { id: number; name: string }[]
  // Text box that receives input. The glasses scroll it when its text is too
  // long, and only report a scroll at its top or bottom.
  capture?: string
}

type BridgeDisplay = Pick<EvenAppBridge,
  'createStartUpPageContainer' | 'rebuildPageContainer' | 'textContainerUpgrade' | 'updateImageRawData'>

const PAGE = 0
const TEXT = 1
const IMAGE = 2

interface Job {
  priority: number
  key: string
  run: () => Promise<void>
}

const CALL_TIMEOUT_MS = 10_000
const IMAGE_SETTLE_MS = 100 // the host needs a moment to register new image containers

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

function same(a: number[] | undefined, b: number[]): boolean {
  return a === b || (a?.length === b.length && a.every((byte, i) => byte === b[i]))
}

function withTimeout<T>(call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Glasses did not respond')), CALL_TIMEOUT_MS)
  })
  return Promise.race([call, timeout]).finally(() => clearTimeout(timer))
}

// The only place that writes to the glasses. The host cannot take overlapping
// calls, so jobs run one at a time: page changes first, then text, then images.
// A new page drops everything queued for the old one, and a newer update to a
// container replaces an older one that has not been sent yet. A picture that is
// already on the glasses is not sent again.
export class Display {
  private jobs: Job[] = []
  private running = false
  private started = false
  private ids = new Map<string, number>()
  private imagesReadyAt = 0
  private shown = new Map<string, number[]>() // pictures on the current page

  constructor(private readonly bridge: BridgeDisplay) {}

  show(page: Page): void {
    this.jobs = []
    // Containers are drawn in zOrder: images, then text, then an invisible
    // full-canvas box that receives all input unless a text box does.
    const boxes: (TextBox | ImageBox)[] = [...(page.images ?? []), ...page.text]
    const ids = new Map(boxes.map((box, i) => [box.name, i + 1]))
    this.ids = ids
    const place = (box: Box & { name: string }) => ({
      containerID: ids.get(box.name),
      containerName: box.name,
      zOrderIndex: ids.get(box.name)! - 1,
      xPosition: box.x,
      yPosition: box.y,
      width: box.w,
      height: box.h,
    })
    const spec = {
      containerTotalNum: boxes.length + (page.capture ? 0 : 1),
      imageObject: (page.images ?? []).map((box) => new ImageContainerProperty(place(box))),
      textObject: [
        ...page.text.map((box) => new TextContainerProperty({
          ...place(box),
          content: box.content || ' ',
          borderWidth: box.border ? 1 : 0,
          borderColor: 4, // 0-15; below the headings, which use full brightness
          borderRadius: box.border ? box.radius ?? 4 : 0,
          paddingLength: box.padding ?? 6,
          textColor: box.color ?? 4,
          isEventCapture: box.name === page.capture ? 1 : 0,
        })),
        ...(page.capture ? [] : [new TextContainerProperty({
          containerID: boxes.length + 1,
          containerName: 'capture',
          zOrderIndex: boxes.length,
          xPosition: 0,
          yPosition: 0,
          width: 576,
          height: 288,
          paddingLength: 0,
          content: ' ',
          isEventCapture: 1,
        })]),
      ],
      menuObject: page.menu && new MenuContainerProperty({
        menuItems: page.menu.map(({ id, name }) => ({ itemID: id, itemName: name })) as never,
      }),
    }
    this.enqueue({
      priority: PAGE,
      key: 'page',
      run: async () => {
        this.shown.clear()
        if (!(await this.sendPage(spec))) throw new Error('Page was rejected')
        this.imagesReadyAt = Date.now() + IMAGE_SETTLE_MS
      },
    })
  }

  text(name: string, content: string): void {
    const id = this.ids.get(name)
    if (id === undefined) return
    this.enqueue({
      priority: TEXT,
      key: name,
      run: async () => {
        const ok = await withTimeout(this.bridge.textContainerUpgrade(new TextContainerUpgrade({
          containerID: id,
          containerName: name,
          contentOffset: 0,
          contentLength: content.length || 1,
          content: content || ' ',
        })))
        if (!ok) throw new Error('Text was rejected')
      },
    })
  }

  image(name: string, png: number[]): void {
    const id = this.ids.get(name)
    if (id === undefined) return
    this.enqueue({
      priority: IMAGE,
      key: name,
      run: async () => {
        if (same(this.shown.get(name), png)) return
        this.shown.delete(name) // unknown if this fails
        const start = Date.now()
        const result = await withTimeout(this.bridge.updateImageRawData(new ImageRawDataUpdate({
          containerID: id,
          containerName: name,
          imageData: png,
        })))
        if (!ImageRawDataUpdateResult.isSuccess(result)) throw new Error(`Image was rejected: ${result}`)
        this.shown.set(name, png)
        log(`[display] ${name}: ${(png.length / 1024).toFixed(1)} KB in ${Date.now() - start} ms`)
      },
    })
  }

  private async sendPage(spec: ConstructorParameters<typeof RebuildPageContainer>[0]): Promise<boolean> {
    if (!this.started) {
      const result = await withTimeout(
        this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(spec)))
      if (result === StartUpPageCreateResult.success) {
        this.started = true
        return true
      }
      // "invalid" is also what the host returns when a page already exists,
      // for example after the WebView reloads. Rebuilding works in that case.
      if (result !== StartUpPageCreateResult.invalid) return false
    }
    const ok = await withTimeout(this.bridge.rebuildPageContainer(new RebuildPageContainer(spec)))
    if (ok) this.started = true
    return ok
  }

  private enqueue(job: Job): void {
    this.jobs = this.jobs.filter((j) => j.key !== job.key)
    const at = this.jobs.findIndex((j) => j.priority > job.priority)
    this.jobs.splice(at === -1 ? this.jobs.length : at, 0, job)
    if (!this.running) void this.drain()
  }

  private async drain(): Promise<void> {
    this.running = true
    while (this.jobs.length) {
      const wait = this.jobs[0].priority === IMAGE ? this.imagesReadyAt - Date.now() : 0
      if (wait > 0) {
        await sleep(wait)
        continue // something more urgent may have arrived
      }
      const job = this.jobs.shift()!
      try {
        await job.run()
      } catch (err) {
        log(`[display] ${job.key}: ${errorText(err)}`)
      }
    }
    this.running = false
  }
}
