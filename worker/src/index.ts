// Cloudflare Worker: CORS proxy for the WSDOT API and camera image hosts.
// Usage: GET /proxy?url=<encoded-url>. Only hosts in hosts.ts are forwarded.
import { parseAllowedTarget } from './hosts'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

const MAX_REDIRECTS = 3

function reply(body: string | null, status: number): Response {
  return new Response(body, { status, headers: CORS_HEADERS })
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return reply(null, 204)
    if (request.method !== 'GET') return reply('Method not allowed', 405)

    const raw = new URL(request.url).searchParams.get('url')
    if (!raw) return reply('Missing ?url= parameter', 400)

    let target = parseAllowedTarget(raw)
    if (!target) return reply('Target not allowed', 403)

    // Redirects are followed by hand so each hop is checked against the list.
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let upstream: Response
      try {
        upstream = await fetch(target.href, {
          headers: { 'User-Agent': 'RoadView/1.0' },
          redirect: 'manual',
        })
      } catch {
        return reply('Upstream request failed', 502)
      }

      const location = upstream.headers.get('Location')
      if (upstream.status >= 300 && upstream.status < 400 && location) {
        target = parseAllowedTarget(new URL(location, target).href)
        if (!target) return reply('Redirect target not allowed', 403)
        continue
      }

      const response = new Response(upstream.body, upstream)
      response.headers.delete('Set-Cookie')
      for (const [key, value] of Object.entries(CORS_HEADERS)) response.headers.set(key, value)
      return response
    }
    return reply('Too many redirects', 502)
  },
}
