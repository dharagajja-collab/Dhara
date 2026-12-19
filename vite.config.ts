import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

declare const process: { env: Record<string, string | undefined> }

/**
 * Serves `/config.js` in dev the same way `server.mjs` does in production, so
 * Supabase credentials are injected at runtime instead of baked into the bundle.
 */
function runtimeConfigPlugin(): Plugin {
  return {
    name: 'fleetx-runtime-config',
    configureServer(server) {
      server.middlewares.use('/config.js', (_req, res) => {
        const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || ''
        const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || ''
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.end(`window.__FLEETX_CONFIG__=${JSON.stringify({ supabaseUrl, supabaseAnonKey })};`)
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), runtimeConfigPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
})
