// Raíz liviana para los links públicos del QR. Si la persona navega a otra parte (atrás del navegador hacia el
// panel), se recarga para que arranque el sistema completo.
import { useEffect, useState } from 'react'
import Registro from './paginas/Registro'
import { leerRegistro } from './rutaPublica'

export default function RaizPublica() {
  const [r, setR] = useState(leerRegistro)
  useEffect(() => {
    const cambio = () => {
      const nueva = leerRegistro()
      if (!nueva) location.reload()
      else setR(nueva)
    }
    window.addEventListener('popstate', cambio)
    window.addEventListener('hashchange', cambio)
    return () => {
      window.removeEventListener('popstate', cambio)
      window.removeEventListener('hashchange', cambio)
    }
  }, [])
  if (!r) return null
  return <Registro key={`${r.slug ?? r.id}:${r.vista ?? ''}`} slug={r.slug} id={r.id} vista={r.vista} />
}
