import { defineConfig, type Plugin } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { LocalTranscriber } from './tools/transcribe'
import proxyWorker from './worker/src/index'

// Runs the Cloudflare Worker's own handler inside the dev server, so /proxy
// behaves the same in development and production.
function devProxy(): Plugin {
  return {
    name: 'roadview-dev-proxy',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/proxy', async (req, res) => {
        const query = new URL(req.url ?? '/', 'http://dev').search
        const upstream = await proxyWorker.fetch(
          new Request(`http://dev/proxy${query}`, { method: req.method }),
          { WSDOT_CODE: process.env.WSDOT_CODE },
        )
        res.statusCode = upstream.status
        const type = upstream.headers.get('Content-Type')
        if (type) res.setHeader('Content-Type', type)
        res.setHeader('Cache-Control', 'no-store')
        res.end(Buffer.from(await upstream.arrayBuffer()))
      })
    },
  }
}

// Voice search in development: speech-to-text runs on this computer.
function devTranscribe(): Plugin {
  return {
    name: 'roadview-dev-transcribe',
    apply: 'serve',
    configureServer(server) {
      const local = new LocalTranscriber()
      server.httpServer?.once('listening', () => local.start())
      server.httpServer?.once('close', () => local.stop())
      server.middlewares.use('/transcribe', async (req, res) => {
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of req as AsyncIterable<Buffer>) {
          size += chunk.length
          if (size <= 1_000_000) chunks.push(chunk)
        }
        const reply = (status: number, body: object) => {
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(body))
        }
        if (req.method !== 'POST' || size > 1_000_000) return reply(400, { error: 'Expected a short WAV recording' })
        try {
          reply(200, { text: await local.transcribe(Buffer.concat(chunks)) })
        } catch (err) {
          server.config.logger.error(`[transcribe] ${String(err)}`)
          reply(502, { error: 'Transcription failed' })
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const isEvenHubBuild = mode === 'evenhub'
  return {
    server: { host: '0.0.0.0', port: 5173, strictPort: true },
    base: isEvenHubBuild ? './' : '/',
    plugins: [devProxy(), devTranscribe(), ...(isEvenHubBuild ? [viteSingleFile()] : [])],
    build: { target: 'es2022', emptyOutDir: true },
  }
})
