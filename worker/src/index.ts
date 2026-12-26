// Cloudflare Worker for Road View.
// GET /proxy?url=<encoded-url>: CORS proxy for camera lists and image
// hosts. Only hosts in hosts.ts are forwarded. WSDOT's lists without an access
// code get Road View's own, and one copy is shared by everyone.
// GET /widget?cameras=<json>: content of the Dashboard widget, see widget.ts.
import { CAMERAS_URL, CONDITION_URLS } from '../../src/conditions'
import { isLayer } from './hosts'
import { fetchAllowed, UpstreamError } from './upstream'
import { FEED_TTL_S, widgetContent, type WidgetEnv } from './widget'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

const CALTRANS_LIST = /^https:\/\/cwwp2\.dot\.ca\.gov\/data\/d\d+\/cctv\/\w+\.csv$/
const NEW_MEXICO_LIST = 'https://servicev5.nmroads.com/RealMapWAR/GetCameraInfo'
const LIST_TTL_S = 3600
const keep = (seconds: number) =>
  ({ cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': seconds, '300-599': 0 } } }) as RequestInit

// WSDOT's lists, and for how long one copy serves everybody.
const WSDOT_LISTS = new Map([[CAMERAS_URL, LIST_TTL_S], ...Object.values(CONDITION_URLS).map((url): [string, number] => [url, FEED_TTL_S])])
const REFUSED = [400, 401, 403, 429]

// 401 tells the app to try the user's own code. WSDOT's error pages are not passed
// on, as they could repeat ours.
async function sharedList(url: string, seconds: number, code: string | undefined): Promise<Response> {
  if (!code) return reply('No shared access code', 401)
  const upstream = await fetchAllowed(`${url}?AccessCode=${encodeURIComponent(code)}`, keep(seconds))
  if (!upstream.ok) return reply('WSDOT did not answer', REFUSED.includes(upstream.status) ? 401 : 502)
  return new Response(upstream.body, { headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } })
}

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
      const shared = WSDOT_LISTS.get(raw)
      if (shared) return await sharedList(raw, shared, env.WSDOT_CODE)

      // Camera lists are large and rarely change. Cloudflare compresses Caltrans'
      // only when they are marked as text.
      const list = CALTRANS_LIST.test(raw)
      const upstream = await fetchAllowed(raw, list || isLayer(raw) || raw === NEW_MEXICO_LIST ? keep(LIST_TTL_S) : {})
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
