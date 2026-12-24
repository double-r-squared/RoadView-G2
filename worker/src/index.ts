// Cloudflare Worker for Road View.
// GET /proxy?url=<encoded-url>: CORS proxy for the WSDOT API and camera image
// hosts. Only hosts in hosts.ts are forwarded.
// GET /widget?cameras=<json>: content of the Dashboard widget, see widget.ts.
import { fetchAllowed, UpstreamError } from './upstream'
import { widgetContent, type WidgetEnv } from './widget'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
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
      const upstream = await fetchAllowed(raw)
      const response = new Response(upstream.body, upstream)
      response.headers.delete('Set-Cookie')
      for (const [key, value] of Object.entries(CORS_HEADERS)) response.headers.set(key, value)
      return response
    } catch (err) {
      if (err instanceof UpstreamError) return reply(err.message, err.status)
      throw err
    }
  },
}
