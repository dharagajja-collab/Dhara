// Production server for FLEETX.
// Serves the built single-page app from dist/, exposes runtime configuration
// (Supabase URL + anon key, read from environment at container start so no
// secrets are baked into the bundle), health endpoint and SPA fallback.

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGzip } from 'node:zlib'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(__dirname, 'dist')
const PORT = Number(process.env.PORT || 3000)
const HOST = '0.0.0.0'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
}

const GZIP_TYPES = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.webmanifest', '.map'])

function loadRuntimeConfig() {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim()
  const key = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim()
  // Only expose https URLs and anon keys; never service-role keys.
  const safeUrl = /^https:\/\/[a-z0-9.-]+\.supabase\.(co|in)$/i.test(url) ? url : ''
  let safeKey = ''
  if (safeUrl && key && !looksLikeServiceRole(key)) safeKey = key
  const cfg = { supabaseUrl: safeUrl, supabaseAnonKey: safeKey }
  return (
    'window.__FLEETX_CONFIG__ = Object.freeze(' +
    JSON.stringify(cfg).replace(/</g, '\\u003c') +
    ');\n'
  )
}

function looksLikeServiceRole(key) {
  try {
    const part = key.split('.')[1]
    if (!part) return false
    const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
    return payload && payload.role === 'service_role'
  } catch {
    return false
  }
}

function baseHeaders(extra = {}) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob:",
      "font-src 'self' data:",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.supabase.in wss://*.supabase.in",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
    ...extra,
  }
}

function send(req, res, status, headers, body) {
  const ext = headers['x-mime-ext']
  delete headers['x-mime-ext']
  const wantGzip = ext && GZIP_TYPES.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && body.length > 512
  const finalHeaders = { ...headers }
  if (wantGzip) {
    finalHeaders['Content-Encoding'] = 'gzip'
    finalHeaders['Vary'] = 'Accept-Encoding'
  }
  res.writeHead(status, finalHeaders)
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  if (wantGzip) {
    const gz = createGzip()
    gz.pipe(res)
    gz.end(body)
  } else {
    res.end(body)
  }
}

const configScript = () => Buffer.from(loadRuntimeConfig(), 'utf8')

function serveFile(req, res, filePath, { cache = 'no-cache', spa = false } = {}) {
  const stat = fs.statSync(filePath)
  const ext = path.extname(filePath).toLowerCase()
  const headers = baseHeaders({
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': String(stat.size),
    'Cache-Control': cache,
    'x-mime-ext': ext,
  })
  if (req.method === 'HEAD') {
    res.writeHead(200, headers)
    res.end()
    return
  }
  if (ext && GZIP_TYPES.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && stat.size > 512) {
    const h = { ...headers }
    delete h['x-mime-ext']
    delete h['Content-Length']
    h['Content-Encoding'] = 'gzip'
    h['Vary'] = 'Accept-Encoding'
    res.writeHead(200, h)
    const gz = createGzip()
    fs.createReadStream(filePath).pipe(gz).pipe(res)
    return
  }
  delete headers['x-mime-ext']
  res.writeHead(200, headers)
  if (spa) return void fs.createReadStream(filePath).pipe(res)
  fs.createReadStream(filePath).pipe(res)
}

const server = http.createServer((req, res) => {
  try {
    if (!req.url) return send(req, res, 400, baseHeaders({ 'Content-Type': 'text/plain' }), Buffer.from('Bad request'))
    const u = new URL(req.url, 'http://localhost')
    const pathname = decodeURIComponent(u.pathname)
    const method = req.method || 'GET'

    if (method !== 'GET' && method !== 'HEAD') {
      return send(req, res, 405, baseHeaders({ 'Content-Type': 'text/plain', Allow: 'GET, HEAD' }), Buffer.from('Method not allowed'))
    }

    if (pathname === '/healthz') {
      return send(
        req,
        res,
        200,
        baseHeaders({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'x-mime-ext': '.json' }),
        Buffer.from(JSON.stringify({ ok: true, uptime: Math.round(process.uptime()), configured: loadRuntimeConfig().includes('supabaseUrl') && !loadRuntimeConfig().includes('"supabaseUrl":""') })),
      )
    }

    if (pathname === '/config.js') {
      const body = configScript()
      return send(
        req,
        res,
        200,
        baseHeaders({ 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store', 'x-mime-ext': '.js' }),
        body,
      )
    }

    // Static files inside dist with path traversal protection.
    const rel = pathname.replace(/^\/+/, '')
    const candidate = path.resolve(DIST, rel)
    const distRoot = path.resolve(DIST)
    if (rel && candidate.startsWith(distRoot + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const isHashedAsset = pathname.startsWith('/assets/')
      const isSw = pathname === '/sw.js' || pathname === '/manifest.webmanifest'
      const cache = isSw ? 'no-cache' : isHashedAsset ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'
      return serveFile(req, res, candidate, { cache })
    }

    if (rel === 'sw.js' || rel === 'manifest.webmanifest') {
      return send(req, res, 404, baseHeaders({ 'Content-Type': 'text/plain' }), Buffer.from('Not found'))
    }

    // SPA fallback: any extension-less route serves index.html with a fresh
    // runtime config injection (the /config.js script tag is in index.html).
    const indexPath = path.join(DIST, 'index.html')
    if (fs.existsSync(indexPath)) {
      return serveFile(req, res, indexPath, { cache: 'no-cache', spa: true })
    }
    return send(req, res, 503, baseHeaders({ 'Content-Type': 'text/plain' }), Buffer.from('Application is not built yet (dist/index.html missing).'))
  } catch (err) {
    console.error('[fleetx] request error', err)
    return send(req, res, 500, baseHeaders({ 'Content-Type': 'text/plain' }), Buffer.from('Internal server error'))
  }
})

server.keepAliveTimeout = 65000
server.headersTimeout = 66000
server.requestTimeout = 30000

server.listen(PORT, HOST, () => {
  console.log(`[fleetx] listening on http://${HOST}:${PORT}`)
  const cfg = loadRuntimeConfig()
  console.log(`[fleetx] supabase configured: ${!cfg.includes('"supabaseUrl":""')}`)
})

function shutdown(signal) {
  console.log(`[fleetx] ${signal} received, shutting down`)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 5000).unref()
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('unhandledRejection', (reason) => console.error('[fleetx] unhandled rejection', reason))
process.on('uncaughtException', (err) => console.error('[fleetx] uncaught exception', err))
