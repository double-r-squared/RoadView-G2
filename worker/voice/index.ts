// Cloudflare Worker: turns a short WAV recording into text for voice search.
// Audio is passed to Workers AI and never stored or logged.

import { hint } from './hint'

const MODEL = '@cf/openai/whisper-large-v3-turbo'
const MAX_BYTES = 44 + 16_000 * 2 * 10 // 10 seconds of 16 kHz 16-bit mono

export interface Env {
  AI: { run(model: string, input: object): Promise<{ text?: string }> }
  LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

const reply = (status: number, body: object) => Response.json(body, { status, headers: CORS })

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    const { pathname, searchParams } = new URL(request.url)
    if (pathname !== '/transcribe') return reply(404, { error: 'Not found' })
    if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' })
    if (Number(request.headers.get('Content-Length')) > MAX_BYTES) return reply(413, { error: 'Recording too long' })

    const { success } = await env.LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' })
    if (!success) return reply(429, { error: 'Too many requests' })

    const audio = new Uint8Array(await request.arrayBuffer())
    if (audio.length > MAX_BYTES) return reply(413, { error: 'Recording too long' })
    if (audio.length <= 44 || String.fromCharCode(...audio.subarray(0, 4)) !== 'RIFF') {
      return reply(400, { error: 'Expected a WAV recording' })
    }
    try {
      const { text } = await env.AI.run(MODEL, { audio: base64(audio), language: 'en', initial_prompt: hint(searchParams.get('state')) })
      return reply(200, { text: text ?? '' })
    } catch {
      return reply(502, { error: 'Transcription failed' })
    }
  },
}
