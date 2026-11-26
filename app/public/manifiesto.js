// La app instalable es para los negocios; las páginas del cliente (/…/registro, /…/privacidad, /…/terminos) no ofrecen instalar VendiMax.
// Va en un archivo aparte (no en línea en index.html) por la política de seguridad de contenido (public/_headers).
if (!/\/(registro|privacidad|terminos)\/?$/.test(location.pathname)) {
  const m = document.createElement('link')
  m.rel = 'manifest'
  m.href = '/manifest.webmanifest'
  document.head.appendChild(m)
}

// Letras de Google Fonts: solo si el visitante eligió "Aceptar todas" en el aviso de cookies
// (componentes/AvisoCookies.tsx guarda 'v1:todas:<fecha>' o 'v1:necesarias:<fecha>' en vendimax:cookies).
window.vendimaxFuentes = function () {
  if (document.getElementById('fuentes-google')) return
  const l = document.createElement('link')
  l.id = 'fuentes-google'
  l.rel = 'stylesheet'
  l.href =
    'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,500;12..96,600;12..96,800&family=Inter:opsz,wght@14..32,400..700&display=swap'
  document.head.appendChild(l)
}
try {
  if ((localStorage.getItem('vendimax:cookies') || '').startsWith('v1:todas:')) window.vendimaxFuentes()
} catch (e) {
  // Sin almacenamiento: no se cargan
}
