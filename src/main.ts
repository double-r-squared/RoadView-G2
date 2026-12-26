import { waitForEvenAppBridge, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { log } from './debug'
import { Display } from './hud/display'
import { Hud } from './hud/hud'
import { LocationWatcher } from './location'
import { toInput } from './hud/input'
import { cannedVoice, GlassesVoice } from './speech'
import { isState } from './states'
import { PhoneUI, type GlassesLink } from './phone'
import { Store, type KeyValueStorage } from './store'
import './style.css'
import { errorText } from './types'

const HOST_WAIT_MS = 3_000
const BRIDGE_TIMEOUT_MS = 8_000

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

// The SDK hands out a bridge object even in a plain browser. The handler below
// is only there inside the Even app and the simulator.
async function findBridge(): Promise<EvenAppBridge | null> {
  const deadline = Date.now() + HOST_WAIT_MS
  while (!('flutter_inappwebview' in window)) {
    if (Date.now() > deadline) return null
    await sleep(50)
  }
  return Promise.race([waitForEvenAppBridge(), sleep(BRIDGE_TIMEOUT_MS).then(() => null)])
}

const browserStorage: KeyValueStorage = {
  get: async (key) => localStorage.getItem(`roadview.${key}`) ?? '',
  set: async (key, value) => localStorage.setItem(`roadview.${key}`, value),
}

const memoryStorage: KeyValueStorage = { get: async () => '', set: async () => {} }

const store = new Store()
let bridge: EvenAppBridge | null = null
let hud: Hud | null = null

const glasses: GlassesLink = {
  connected: false,
  detail: '',
  async connect() {
    if (!bridge) {
      glasses.detail = 'Open Road View in the Even app to use your glasses.'
      return phone.render()
    }
    try {
      const device = await bridge.getDeviceInfo()
      setGlasses(device?.status.isConnected() ?? false, device?.status.batteryLevel)
      if (!glasses.connected) glasses.detail = 'Not connected. Check the glasses in the Even app.'
    } catch (err) {
      setGlasses(false)
      glasses.detail = errorText(err)
    }
    phone.render()
  },
  open: (camera) => hud?.openCamera(camera),
  showing: null,
}

function setGlasses(connected: boolean, battery?: number): void {
  glasses.connected = connected
  glasses.detail = connected && battery !== undefined ? `Battery ${battery}%` : ''
}

const phone = new PhoneUI(document.getElementById('app')!, store, glasses)

async function boot(): Promise<void> {
  const demo = import.meta.env.DEV && new URLSearchParams(location.search).has('demo')
  bridge = await findBridge()
  log(bridge ? '[boot] Even app bridge ready' : '[boot] No Even app bridge, phone UI only')

  await store.restore(demo ? memoryStorage : bridge
    ? { get: (key) => bridge!.getLocalStorage(key), set: (key, value) => bridge!.setLocalStorage(key, value) }
    : browserStorage)

  // In development, ?state=CA starts in that state.
  const state = import.meta.env.DEV ? new URLSearchParams(location.search).get('state') : null
  if (state && isState(state)) store.setState(state)

  // In development, ?at=47.6,-122.3 stands in for the phone's location.
  const at = import.meta.env.DEV ? new URLSearchParams(location.search).get('at')?.split(',').map(Number) : null
  const source = at ? {
    getAppLocation: async () => ({ latitude: at[0], longitude: at[1] }),
    startAppLocationUpdates: async () => true,
    stopAppLocationUpdates: async () => true,
    onAppLocationChanged: () => () => {},
  } : bridge
  if (source) phone.useLocation((onChange) => new LocationWatcher(source, onChange))

  if (bridge) {
    const connected = bridge
    const say = import.meta.env.DEV ? new URLSearchParams(location.search).get('say') : null
    const voice = say === null ? new GlassesVoice(connected, () => store.state) : cannedVoice(say)
    hud = new Hud(new Display(connected), store, voice, () => {
      // Mode 1 asks the user to confirm before closing.
      connected.shutDownPageContainer(1).catch((err) => log(`[boot] Exit: ${errorText(err)}`))
    })
    hud.onShow = (cameraID) => {
      if (glasses.showing === cameraID) return
      glasses.showing = cameraID
      phone.updateShowing()
    }
    hud.start()
    connected.onEvenHubEvent((event) => {
      const input = toInput(event)
      if (input) hud!.input(input)
    })
    connected.onDeviceStatusChanged((status) => {
      const before = `${glasses.connected}${glasses.detail}`
      setGlasses(status.isConnected(), status.batteryLevel)
      if (`${glasses.connected}${glasses.detail}` !== before) phone.render()
    })
    void glasses.connect()
  }

  if (import.meta.env.DEV && demo) {
    const { startDemo } = await import('./demo')
    startDemo(store)
  } else {
    await store.load()
  }
}

boot().catch((err) => log(`[boot] ${errorText(err)}`))
