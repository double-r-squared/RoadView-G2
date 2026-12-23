import { afterEach, expect, it, vi } from 'vitest'
import { getTextWidth } from '@evenrealities/pretext'
import { listeningRule, RULE, workingRule } from '../src/hud/text'
import { GlassesVoice } from '../src/speech'
import worker from '../worker/voice/index'

afterEach(() => vi.unstubAllGlobals())

const env = (success = true) => ({
  AI: { run: vi.fn(async (_model: string, _input: object) => ({ text: ' I-90 ' })) },
  LIMIT: { limit: async () => ({ success }) },
})

it('records only while listening and sends a WAV the Worker accepts', async () => {
  let emit!: (event: any) => void
  const bridge = { audioControl: vi.fn(async () => true), onEvenHubEvent: vi.fn((fn: any) => { emit = fn; return () => {} }) }
  const ai = env()
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => worker.fetch(new Request(new URL(url, 'https://x.dev'), { method: init.method, headers: init.headers, body: init.body }), ai))
  const voice = new GlassesVoice(bridge as never)
  const audio = { audioEvent: { audioPcm: new Uint8Array(16_000) } }
  emit(audio)
  await voice.start()
  emit(audio)
  expect(await voice.stop()).toBe('I-90')
  const sent = atob((ai.AI.run.mock.calls[0][1] as { audio: string }).audio)
  expect(sent.length).toBe(44 + 16_000)
  expect(bridge.audioControl.mock.calls).toEqual([[true, 'glasses'], [false]])
  await voice.start()
  expect(await voice.stop()).toBe('')
})

it('turns away oversized, malformed and excessive requests', async () => {
  const post = (body: Uint8Array<ArrayBuffer>, e = env()) =>
    worker.fetch(new Request('https://x.dev/transcribe', { method: 'POST', body }), e).then((r) => r.status)
  expect(await post(new Uint8Array(400_000))).toBe(413)
  expect(await post(new Uint8Array(100))).toBe(400)
  expect(await post(new Uint8Array(100), env(false))).toBe(429)
})

it('keeps every animation frame the same width', () => {
  for (let i = 0; i < 48; i++) {
    for (const rule of [listeningRule(i), workingRule(i)]) {
      expect(rule).toHaveLength(RULE.length)
      expect(getTextWidth(rule)).toBeLessThanOrEqual(540)
    }
  }
})
