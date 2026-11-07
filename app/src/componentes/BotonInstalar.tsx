// Botón "Instalar app": si el navegador lo permite, instala con un toque; si no (iPhone, Firefox, incógnito,
// o ya estaba instalada y Chrome no lo vuelve a ofrecer) explica los pasos de ese equipo.
// Abierta como app instalada, el botón no aparece.
import { useEffect, useState } from 'react'

interface AvisoInstalar extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

// El navegador puede lanzar el aviso antes de que React monte el botón: se guarda aquí
let avisoGuardado: AvisoInstalar | null = null
const oyentes = new Set<() => void>()
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  avisoGuardado = e as AvisoInstalar
  oyentes.forEach((o) => o())
})
window.addEventListener('appinstalled', () => {
  avisoGuardado = null
  oyentes.forEach((o) => o())
})

const instalada = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
const ua = () => navigator.userAgent
const esIphone = () => /iphone|ipad|ipod/i.test(ua()) || (/macintosh/i.test(ua()) && navigator.maxTouchPoints > 1)

// Pasos para instalar a mano en cada equipo
function pasos(): React.ReactNode {
  if (esIphone())
    return /crios|fxios|edgios/i.test(ua()) ? (
      <>
        En iPhone se instala desde <strong>Safari</strong>: abre este link en Safari, toca <strong>Compartir</strong> (el
        cuadrito con la flecha) y luego <strong>Agregar a inicio</strong>.
      </>
    ) : (
      <>
        Toca <strong>Compartir</strong> (el cuadrito con la flecha, abajo) y luego <strong>Agregar a inicio</strong>.
      </>
    )
  if (/android/i.test(ua()))
    return /firefox/i.test(ua()) ? (
      <>
        Toca el menú <strong>⋮</strong> y luego <strong>Instalar</strong> (o <strong>Agregar a pantalla de inicio</strong>).
      </>
    ) : (
      <>
        Toca el menú <strong>⋮</strong> (arriba a la derecha) y luego <strong>Instalar app</strong> o{' '}
        <strong>Agregar a la pantalla principal</strong>. Si ya la tienes instalada, ábrela desde el ícono de VendiMax.
      </>
    )
  if (/firefox/i.test(ua()))
    return (
      <>
        Firefox de computador no instala apps. Abre este link en <strong>Chrome</strong> o <strong>Edge</strong> para
        instalarla.
      </>
    )
  if (/safari/i.test(ua()) && !/chrome|chromium|edg/i.test(ua()))
    return (
      <>
        En Safari: menú <strong>Archivo</strong> → <strong>Agregar al Dock</strong>.
      </>
    )
  return (
    <>
      En la barra de direcciones toca el ícono de <strong>instalar</strong> (una pantallita con flecha), o el menú{' '}
      <strong>⋮</strong> → <strong>Transmitir, guardar y compartir</strong> → <strong>Instalar VendiMax</strong>. Si ya la
      instalaste, búscala como VendiMax en tus aplicaciones. En una ventana de incógnito no se puede instalar.
    </>
  )
}

export default function BotonInstalar({ sobreOscuro }: { sobreOscuro?: boolean }) {
  const [aviso, setAviso] = useState(avisoGuardado)
  const [ayuda, setAyuda] = useState(false)

  useEffect(() => {
    const o = () => setAviso(avisoGuardado)
    oyentes.add(o)
    return () => {
      oyentes.delete(o)
    }
  }, [])

  if (instalada()) return null

  const instalar = async () => {
    if (!aviso) return setAyuda(!ayuda)
    await aviso.prompt()
    await aviso.userChoice
    avisoGuardado = null
    setAviso(null)
  }

  return (
    <div className={`instalar ${sobreOscuro ? 'sobre-oscuro' : ''}`}>
      <button className="boton boton-instalar" onClick={instalar}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
        </svg>
        Instalar app
      </button>
      {ayuda && <p className="pequeno ayuda-iphone">{pasos()}</p>}
    </div>
  )
}
