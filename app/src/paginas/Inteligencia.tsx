import PronosticoPiloto from '../componentes/PronosticoPiloto'
import HoraCaliente from '../componentes/HoraCaliente'
import AgenteInteligencia from '../componentes/AgenteInteligencia'

/** Una sola lectura guiada: indicadores, historial y asistente por separado de Ayuda. */
export default function Inteligencia() {
  return <div className="vm-intel-page">
    <header className="vm-intel-intro">
      <span className="vm-intel-eyebrow">Tu negocio, en números claros</span>
      <p>Conoce lo que se vende, cómo cambia la demanda y qué puedes revisar hoy. Las estimaciones aparecen únicamente cuando hay información suficiente.</p>
    </header>
    <PronosticoPiloto />
    <HoraCaliente />
    <AgenteInteligencia />
  </div>
}
