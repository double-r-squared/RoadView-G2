// Hosts that serve camera data and images of the states in src/states.ts. Used by the Cloudflare
// Worker and by the Vite dev proxy, so both environments accept the same cameras.
export const ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'cwwp2.dot.ca.gov',
  'atmsqf.iowadot.gov',
  'cctv.travelmidwest.com',
  'www.lakecountypassage.com',
  'www.trimarc.org',
  'servicev5.nmroads.com',
  'ss.nmroads.com',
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

// ArcGIS serves everybody's maps, so only the camera layers of Iowa, Illinois and Kentucky.
const LAYERS = /^https:\/\/services2?\.arcgis\.com\/(?:8lRhdTsQyJpO52F1\/arcgis\/rest\/services\/Traffic_Cameras_View|aIrBD8yn1TDTEXoz\/arcgis\/rest\/services\/TrafficCamerasTM_Public|CcI36Pduqd0OR4W9\/arcgis\/rest\/services\/trafficCamerasCur_Prd)\/FeatureServer\/0\/query\?/
export const isLayer = (url: string): boolean => LAYERS.test(url)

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
  const allowed = ALLOWED_HOSTS.has(url.hostname) || url.hostname.endsWith('.webcam.io') || isLayer(url.href)
  return plain && allowed ? url : null
}
