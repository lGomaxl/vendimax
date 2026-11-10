// La app instalable es para los negocios; las páginas del cliente (/…/registro, /…/privacidad, /…/terminos) no ofrecen instalar VendiMax.
// Va en un archivo aparte (no en línea en index.html) por la política de seguridad de contenido (public/_headers).
if (!/\/(registro|privacidad|terminos)\/?$/.test(location.pathname)) {
  const m = document.createElement('link')
  m.rel = 'manifest'
  m.href = '/manifest.webmanifest'
  document.head.appendChild(m)
}
