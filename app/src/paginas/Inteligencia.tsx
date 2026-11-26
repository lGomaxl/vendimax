import { useState } from 'react'
import { useNegocio, useNube, usePunto, usePuntos } from '../data/store'
import PronosticoPiloto from '../componentes/PronosticoPiloto'
import HoraCaliente from '../componentes/HoraCaliente'
import AgenteInteligencia from '../componentes/AgenteInteligencia'

/** El cambio de sucursal actualiza todas las tarjetas, histogramas y consultas a la vez. */
export default function Inteligencia() {
  const negocio = useNegocio(), nube = useNube(), punto = usePunto(), puntos = usePuntos()
  const [eleccion, setEleccion] = useState<number | null>(null)
  const [chatAbierto, setChatAbierto] = useState(false)
  const fijos = negocio ? nube.puntosFijos[negocio.id] : null
  const idsPiloto = negocio?.id === 1 ? [1, 5] : negocio?.id === 12 ? [11] : negocio?.id === 19 ? [18] : null
  const visibles = puntos.filter(p => p.activo
    && (punto == null || p.id === punto)
    && (fijos == null || p.id === fijos)
    && (idsPiloto == null || idsPiloto.includes(p.id)))
  const elegida = visibles.find(p => p.id === eleccion)?.id ?? visibles[0]?.id ?? null

  return <div className={"vm-intel-page" + (chatAbierto ? " vm-intel-chat-active" : "")}>
    <div className="vm-intel-top-layout">
    {!chatAbierto && <header className="vm-intel-intro">
      <span className="vm-intel-eyebrow">Tu negocio, en números claros</span>
      <p>Conoce lo que se vende, cómo cambia la demanda y qué puedes revisar hoy. Las estimaciones aparecen únicamente cuando hay información suficiente.</p>
    </header>}
    <AgenteInteligencia puntoElegido={elegida} abierto={chatAbierto}
      onAbrir={() => { setChatAbierto(true); window.scrollTo(0, 0) }}
      onCerrar={() => { setChatAbierto(false); window.scrollTo(0, 0) }}/>
    </div>
    {!chatAbierto && visibles.length > 1 && <nav className="vm-intel-branches" aria-label="Elegir sucursal para todos los indicadores">
      <span>Consultar sucursal</span>
      <div className="vm-intel-branch-buttons">{visibles.map(p => <button type="button" key={p.id}
        className={'vm-segment ' + (elegida === p.id ? 'activo' : '')}
        aria-pressed={elegida === p.id} onClick={() => setEleccion(p.id)}>{p.nombre}</button>)}</div>
    </nav>}
    {!chatAbierto && <PronosticoPiloto puntoElegido={elegida} />}
    {!chatAbierto && <HoraCaliente puntoElegido={elegida} />}
  </div>
}
