import { AudioInputSource, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { StateID } from './states'

export interface Voice {
  start(): Promise<void>
  stop(): Promise<string> // what was heard, or ''
  cancel(): void
}

// The dev server transcribes on this computer (tools/transcribe.ts). Releases
// use worker/voice, a separate Worker from the camera proxy.
const TRANSCRIBE_URL = import.meta.env.DEV
  ? '/transcribe'
  : 'https://roadview-voice.roadview.workers.dev/transcribe'
const TIMEOUT_MS = 15_000
const SAMPLE_RATE = 16_000 // the glasses send 16-bit mono PCM
const MIN_BYTES = SAMPLE_RATE * 2 * 0.3
const MAX_BYTES = SAMPLE_RATE * 2 * 10

export function wav(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const size = chunks.reduce((n, c) => n + c.length, 0)
  const out = new Uint8Array(44 + size)
  const view = new DataView(out.buffer)
  const tag = (at: number, text: string) => out.set(new TextEncoder().encode(text), at)
  tag(0, 'RIFF')
  view.setUint32(4, 36 + size, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, size, true)
  let at = 44
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

type MicBridge = Pick<EvenAppBridge, 'audioControl' | 'onEvenHubEvent'>

// Records from the glasses only between start() and stop() or cancel(). Audio
// is kept in memory and sent once, for transcription.
export class GlassesVoice implements Voice {
  private chunks: Uint8Array[] = []
  private size = 0
  private recording = false
  private mic: Promise<unknown> = Promise.resolve() // keeps on/off calls in order

  constructor(private readonly bridge: MicBridge, private readonly state: () => StateID = () => 'WA') {
    bridge.onEvenHubEvent(({ audioEvent }) => {
      if (!this.recording || !audioEvent || this.size >= MAX_BYTES) return
      this.chunks.push(audioEvent.audioPcm)
      this.size += audioEvent.audioPcm.length
    })
  }

  async start(): Promise<void> {
    this.chunks = []
    this.size = 0
    this.recording = true
    if (!(await this.setMic(true))) {
      this.recording = false
      throw new Error('Microphone unavailable')
    }
  }

  async stop(): Promise<string> {
    const { chunks, size } = this
    this.cancel()
    if (size < MIN_BYTES) return ''
    const res = await fetch(`${TRANSCRIBE_URL}?state=${this.state()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wav(chunks),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => { throw new Error('Voice search is offline') })
    if (res.status === 429) throw new Error('Too many searches. Wait a minute')
    if (!res.ok) throw new Error(`Voice search failed (${res.status})`)
    const { text } = await res.json() as { text?: unknown }
    return typeof text === 'string' ? text.trim() : ''
  }

  cancel(): void {
    if (this.recording) void this.setMic(false)
    this.recording = false
    this.chunks = []
    this.size = 0
  }

  private setMic(on: boolean): Promise<boolean> {
    const call = this.mic.then(() => on
      ? this.bridge.audioControl(true, AudioInputSource.Glasses)
      : this.bridge.audioControl(false)).catch(() => false)
    this.mic = call
    return call
  }
}

// Development only (?say=snoqualmie): answers without a microphone or network.
export function cannedVoice(text: string): Voice {
  return {
    start: async () => {},
    stop: () => new Promise((done) => setTimeout(() => done(text), 2_500)),
    cancel: () => {},
  }
}
