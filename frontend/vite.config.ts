import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { polyhoseApi } from './server/plugin.ts'

// https://vite.dev/config/
export default defineConfig(({ mode, command }) => {
  // '' prefix: also load non-VITE_ vars (IOsense credentials). They stay server-side.
  const env = loadEnv(mode, process.cwd(), '')
  // Public path when served behind a path-prefix proxy, e.g. /unsCodeServer/proxy/5173/ (see .env.example).
  const raw = env.APP_BASE || '/'
  const devBase = `/${raw.replace(/^\/+|\/+$/g, '')}/`.replace('//', '/')
  // production build uses relative URLs so it works under any domain or path the host serves it from
  const base = command === 'build' ? './' : devBase
  return {
    base,
    plugins: [react(), polyhoseApi(env, devBase)],
    server: {
      cors: false, // no cross-origin access to the local API
      host: '127.0.0.1',
      // Only this exact dev-platform host may reach the server (DNS-rebinding protection stays on).
      allowedHosts: ['cmvma-dev.iocompute.ai'],
    },
  }
})
