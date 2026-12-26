// Hosts that serve camera data and images of WSDOT and Caltrans. Used by the Cloudflare Worker
// and by the Vite dev proxy, so both environments accept the same cameras.
export const ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'cwwp2.dot.ca.gov',
  'wsdot.wa.gov',
  'www.wsdot.wa.gov',
  'images.wsdot.wa.gov',
  'cam.pangbornairport.com',
  'w28webcam.blob.core.windows.net',
  'flyykm.com',
  'webcam.io',
  'www.nps.gov',
  'sunmountainlodge.com',
  'www.seattle.gov',
  'tripcheck.com',
  'www.tripcheck.com',
  'home.lewiscounty.com',
])

export function parseAllowedTarget(raw: string): URL | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  const plain = (url.protocol === 'https:' || url.protocol === 'http:')
    && url.port === '' && url.username === '' && url.password === ''
  // webcam.io spreads its pictures over numbered servers.
  const allowed = ALLOWED_HOSTS.has(url.hostname) || url.hostname.endsWith('.webcam.io')
  return plain && allowed ? url : null
}
