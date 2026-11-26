import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { leerRegistro } from './rutaPublica'
import AvisoCookies from './componentes/AvisoCookies'

// Modo sin internet y app instalable (solo en la versión publicada, para no estorbar al programar)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
}

// El cliente que escanea el QR solo baja la página de su tarjeta (con datos móviles abre mucho más rápido);
// el sistema completo (panel, caja, reportes…) se baja únicamente al entrar a él.
const publica = leerRegistro()
const Raiz = publica ? lazy(() => import('./RaizPublica')) : lazy(() => import('./App'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <Raiz />
    </Suspense>
    <AvisoCookies />
  </StrictMode>,
)
