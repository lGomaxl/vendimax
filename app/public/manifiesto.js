// La app instalable es para los negocios; las páginas del cliente (/…/registro, /…/privacidad) no ofrecen instalar VendiMax.
// Va en un archivo aparte (no en línea en index.html) por la política de seguridad de contenido (public/_headers).
if (!/\/(registro|privacidad)\/?$/.test(location.pathname)) {
  const m = document.createElement('link')
  m.rel = 'manifest'
  m.href = '/manifest.webmanifest'
  document.head.appendChild(m)
}
