// Entry point on Cloudflare: adds the picture converter, a WebAssembly file that
// only Cloudflare's bundler can import. Development uses index.ts directly.
import worker from './index'
import { pictureConverter } from './picture'
import module from './picture.wasm'
import type { WidgetEnv } from './widget'

const convert = pictureConverter(module)

export default {
  fetch: (request: Request, env: WidgetEnv): Promise<Response> =>
    worker.fetch(request, { WSDOT_CODE: env.WSDOT_CODE, convert }),
}
