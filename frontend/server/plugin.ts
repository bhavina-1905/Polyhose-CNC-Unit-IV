import type { Plugin } from 'vite'

/** Mounts the read-only IOsense API at /api inside the Vite dev server. Credentials never reach the browser. */
export function polyhoseApi(env: Record<string, string>, base = '/'): Plugin {
  return {
    name: 'polyhose-api',
    configureServer(server) {
      // Path-prefix proxies (code-server style /proxy/<port>/) usually strip the prefix before forwarding, others keep it.
      // Accept both: API requests are normalised to /api/..., everything else to <base>/...
      const prefix = base.replace(/\/$/, '')
      server.middlewares.use((req, _res, next) => {
        let url = req.url ?? '/'
        if (prefix && (url === prefix || url.startsWith(`${prefix}/`) || url.startsWith(`${prefix}?`))) url = url.slice(prefix.length) || '/'
        if (url.startsWith('/api/') || url === '/api') req.url = url
        else if (prefix) req.url = `${prefix}${url.startsWith('/') ? url : `/${url}`}`
        next()
      })
      let handler: ((req: any, res: any) => Promise<void>) | null = null
      let failure: string | null = null
      const load = async () => {
        try {
          const mod = await server.ssrLoadModule('/server/api.ts')
          const auth = await server.ssrLoadModule('/server/auth.ts')
          handler = auth.withAuth(mod.createApi({
            username: env.IOSENSE_USERNAME ?? '',
            password: env.IOSENSE_PASSWORD ?? '',
            dataUrl: env.IOSENSE_DATA_URL || 'connector.iosense.io',
            origin: env.IOSENSE_ORIGIN || 'https://iosense.io',
          }), { code: env.APP_ACCESS_CODE, requireCode: false }) // dev: open only when no code is configured
          failure = null
        } catch (e) {
          failure = e instanceof Error ? e.message : 'failed to start API'
          handler = null
        }
      }
      server.middlewares.use('/api', async (req, res) => {
        if (!handler && !failure) await load()
        if (!handler) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: failure ?? 'API not ready' }))
          return
        }
        await handler(req, res)
      })
      // Reload API (and clear caches) when a server file changes.
      server.watcher.on('change', (f) => {
        if (/[\\/]server[\\/].*\.ts$/.test(f) && !/\.test\.ts$/.test(f)) { handler = null; failure = null }
      })
    },
  }
}
