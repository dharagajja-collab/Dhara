/* FLEETX service worker — app-shell precache, navigation fallback and
 * cache-first hashed assets. Never caches Supabase API/auth/realtime or
 * config.js responses; data is cached by the app's own offline queue. */

const VERSION = 'fleetx-v1'
const SHELL_CACHE = `${VERSION}-shell`
const ASSET_CACHE = `${VERSION}-assets`

const PRECACHE = [
  '/',
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon.svg',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => Promise.allSettled(PRECACHE.map((url) => cache.add(new Request(url, { cache: 'reload' }))))),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
  if (event.data === 'CLEAR_CACHES') {
    event.waitUntil(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))))
  }
})

function isHashedAsset(url) {
  return url.pathname.startsWith('/assets/') || /\.(woff2?|ttf|otf|png|jpg|jpeg|webp|svg|ico|mp3|webm)$/i.test(url.pathname)
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE)
  const hit = await cache.match(request)
  if (hit) return hit
  const res = await fetch(request)
  if (res.ok && res.type === 'basic') cache.put(request, res.clone()).catch(() => {})
  return res
}

async function networkFirstNavigation(request) {
  const shell = await caches.open(SHELL_CACHE)
  try {
    const res = await fetch(request)
    if (res.ok) {
      shell.put('/', res.clone()).catch(() => {})
    }
    return res
  } catch {
    const cached = (await shell.match('/')) || (await shell.match(request))
    if (cached) return cached
    return (await shell.match('/offline.html')) || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } })
  }
}

async function networkFirstAsset(request) {
  const cache = await caches.open(ASSET_CACHE)
  try {
    const res = await fetch(request)
    if (res.ok) cache.put(request, res.clone()).catch(() => {})
    return res
  } catch {
    const hit = await cache.match(request)
    if (hit) return hit
    throw new Error('offline')
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  let url
  try {
    url = new URL(req.url)
  } catch {
    return
  }
  if (url.origin !== self.location.origin) return // Supabase & other origins: network only
  if (url.pathname === '/config.js' || url.pathname === '/healthz') return // never cache runtime config
  if (url.pathname === '/sw.js') return

  if (req.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(req))
    return
  }
  if (url.pathname.startsWith('/assets/') || isHashedAsset(url)) {
    event.respondWith(cacheFirst(req).catch(() => caches.match('/offline.html')))
    return
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(networkFirstNavigation(req))
    return
  }
  event.respondWith(networkFirstAsset(req).catch(() => new Response('', { status: 504 })))
})

// Optional background sync hook: tell open clients to flush the offline queue.
self.addEventListener('sync', (event) => {
  if (event.tag === 'fleetx-sync') {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then((clients) => {
        for (const c of clients) c.postMessage({ type: 'FLEETX_FLUSH_QUEUE' })
      }),
    )
  }
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = event.notification.data && event.notification.data.url ? event.notification.data.url : '/app/notifications'
  event.waitUntil(
    self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then((clients) => {
      for (const c of clients) {
        if ('focus' in c) {
          c.navigate(target).catch(() => {})
          return c.focus()
        }
      }
      return self.clients.openWindow(target)
    }),
  )
})
