// Aviso de cookies (pedido del usuario el 2026-11-25). Lo necesario (sesión, preferencias, copia sin internet) no se
// puede apagar sin romper la app, así que "Solo las necesarias" NO saca a nadie: la página sigue igual y solo deja
// de cargar lo opcional. Hoy lo único opcional son las letras de Google Fonts (Google recibe la IP), que carga
// public/manifiesto.js. Si algún día se agrega analítica o publicidad, debe cargarse SOLO con "todas".
// Se guarda en este navegador: 'v1:todas:<fecha>' o 'v1:necesarias:<fecha>'. Subir VERSION para volver a preguntar.
// Liviano a propósito: también sale en las páginas del QR (registro), que cargan poco.
import { useState } from 'react'

const CLAVE = 'vendimax:cookies'
const VERSION = 'v1'

function yaEligio() {
  try {
    return localStorage.getItem(CLAVE)?.startsWith(VERSION + ':') ?? false
  } catch {
    return false
  }
}

export default function AvisoCookies() {
  const [visible, setVisible] = useState(() => !yaEligio())
  if (!visible) return null
  const elegir = (opcion: 'todas' | 'necesarias') => {
    try {
      localStorage.setItem(CLAVE, `${VERSION}:${opcion}:${new Date().toISOString()}`)
    } catch {
      // Sin almacenamiento (navegación privada): se oculta igual por esta visita
    }
    if (opcion === 'todas') (window as { vendimaxFuentes?: () => void }).vendimaxFuentes?.()
    setVisible(false)
  }
  return (
    <div className="aviso-cookies" role="region" aria-label="Aviso de cookies">
      <p>
        Usamos cookies y almacenamiento del navegador para que VendiMax funcione: tu sesión, tus preferencias y una copia
        para trabajar sin internet. Con «Aceptar todas» también cargamos las letras de Google Fonts. No usamos cookies de
        publicidad ni de rastreo. <a href="/privacidad">Política de privacidad</a>
      </p>
      <div className="aviso-cookies-botones">
        <button type="button" className="aviso-cookies-boton secundario" onClick={() => elegir('necesarias')}>
          Solo las necesarias
        </button>
        <button type="button" className="aviso-cookies-boton" onClick={() => elegir('todas')}>
          Aceptar todas
        </button>
      </div>
    </div>
  )
}
