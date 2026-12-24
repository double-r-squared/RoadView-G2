import { parseAllowedTarget } from './hosts'

const MAX_REDIRECTS = 3

export class UpstreamError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

// Fetches from an allowed host. Redirects are followed by hand so each hop is
// checked against the list.
export async function fetchAllowed(raw: string, init: RequestInit = {}): Promise<Response> {
  let target = parseAllowedTarget(raw)
  if (!target) throw new UpstreamError('Target not allowed', 403)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let upstream: Response
    try {
      upstream = await fetch(target.href, { ...init, headers: { 'User-Agent': 'RoadView/1.0' }, redirect: 'manual' })
    } catch {
      throw new UpstreamError('Upstream request failed', 502)
    }
    const location = upstream.headers.get('Location')
    if (upstream.status < 300 || upstream.status >= 400 || !location) return upstream
    target = parseAllowedTarget(new URL(location, target).href)
    if (!target) throw new UpstreamError('Redirect target not allowed', 403)
  }
  throw new UpstreamError('Too many redirects', 502)
}
