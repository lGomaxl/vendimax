// Botón claro/oscuro. Cada espacio recuerda su elección por separado: el panel general de VendiMax
// ('panel') y cada negocio (su id), en este navegador. Por defecto, claro (la propuesta C es clara).
import { useEffect, useState } from 'react'

import { aplicarTema, type Tema } from '../tema'

const clave = (espacio: string) => `vendimax:tema:${espacio}`

function leer(espacio: string): Tema {
  try {
    return localStorage.getItem(clave(espacio)) === 'oscuro' ? 'oscuro' : 'claro'
  } catch {
    return 'claro'
  }
}

export default function BotonTema({ espacio, oscuroSiempre }: { espacio: string; oscuroSiempre?: boolean }) {
  const [tema, setTema] = useState<Tema>(() => leer(espacio))

  useEffect(() => {
    aplicarTema(tema)
    try {
      localStorage.setItem(clave(espacio), tema)
    } catch {
      // sin almacenamiento: dura mientras la página esté abierta
    }
  }, [tema, espacio])

  const oscuro = tema === 'oscuro'
  const nombre = oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'
  return (
    <button
      className={`boton-tema ${oscuroSiempre ? 'sobre-oscuro' : ''}`}
      onClick={() => setTema(oscuro ? 'claro' : 'oscuro')}
      aria-label={nombre}
      title={nombre}
    >
      {oscuro ? (
        // sol
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        // luna
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        </svg>
      )}
    </button>
  )
}
