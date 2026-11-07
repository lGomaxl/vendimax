// Service worker de VendiMax: deja abrir la app sin internet.
// Los datos viven en Supabase (otro dominio): el service worker no los toca; sin internet la app abre pero no guarda.
// - Páginas: primero la red (siempre la versión nueva); sin internet, la última guardada.
// - /assets/*: tienen el hash en el nombre, nunca cambian → del caché.
// - Lo demás (íconos, fuentes, logos): del caché y se refresca por detrás.
const CACHE = 'vendimax-v2'

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/manifest.webmanifest', '/vendimax.svg'])))
  self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  const mismoSitio = url.origin === self.location.origin
  const fuentes = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com'
  if (!mismoSitio && !fuentes) return
  if (mismoSitio && url.pathname.startsWith('/api/')) return

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((r) => {
          const copia = r.clone()
          caches.open(CACHE).then((c) => c.put('/', copia))
          return r
        })
        .catch(() => caches.match('/')),
    )
    return
  }

  if (mismoSitio && url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.match(req).then(
        (r) =>
          r ||
          fetch(req).then((res) => {
            const copia = res.clone()
            caches.open(CACHE).then((c) => c.put(req, copia))
            return res
          }),
      ),
    )
    return
  }

  e.respondWith(
    caches.match(req).then((guardada) => {
      const red = fetch(req)
        .then((res) => {
          if (res.ok || res.type === 'opaque') {
            const copia = res.clone()
            caches.open(CACHE).then((c) => c.put(req, copia))
          }
          return res
        })
        .catch(() => guardada)
      return guardada || red
    }),
  )
})
