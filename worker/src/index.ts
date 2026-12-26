// Cloudflare Worker for Road View.
// GET /proxy?url=<encoded-url>: CORS proxy for camera lists and image
// hosts. Only hosts in hosts.ts are forwarded.
// GET /widget?cameras=<json>: content of the Dashboard widget, see widget.ts.
import { isLayer } from './hosts'
import { fetchAllowed, UpstreamError } from './upstream'
import { widgetContent, type WidgetEnv } from './widget'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

const CALTRANS_LIST = /^https:\/\/cwwp2\.dot\.ca\.gov\/data\/d\d+\/cctv\/\w+\.csv$/
const NEW_MEXICO_LIST = 'https://servicev5.nmroads.com/RealMapWAR/GetCameraInfo'
const LIST_CACHE = { cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 3600, '300-599': 0 } } } as RequestInit

function reply(body: string | null, status: number): Response {
  return new Response(body, { status, headers: CORS_HEADERS })
}

export default {
  async fetch(request: Request, env: WidgetEnv = {}): Promise<Response> {
    if (request.method === 'OPTIONS') return reply(null, 204)
    if (request.method !== 'GET') return reply('Method not allowed', 405)

    const { pathname, searchParams } = new URL(request.url)
    if (pathname === '/widget') {
      return Response.json(await widgetContent(searchParams.get('cameras') ?? '', env), {
        headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store' },
      })
    }

    const raw = searchParams.get('url')
    if (!raw) return reply('Missing ?url= parameter', 400)
    try {
      // Camera lists are large and rarely change. Cloudflare compresses Caltrans'
      // only when they are marked as text.
      const list = CALTRANS_LIST.test(raw)
      const upstream = await fetchAllowed(raw, list || isLayer(raw) || raw === NEW_MEXICO_LIST ? LIST_CACHE : {})
      const response = new Response(upstream.body, upstream)
      if (list && upstream.ok) response.headers.set('Content-Type', 'text/plain; charset=utf-8')
      response.headers.delete('Set-Cookie')
      for (const [key, value] of Object.entries(CORS_HEADERS)) response.headers.set(key, value)
      return response
    } catch (err) {
      if (err instanceof UpstreamError) return reply(err.message, err.status)
      throw err
    }
  },
}
