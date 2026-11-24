import HoraCaliente from '../componentes/HoraCaliente'
import PronosticoPiloto from '../componentes/PronosticoPiloto'

export default function Inteligencia() {
  return <>
    <PronosticoPiloto />
    <details className="panel vm-intel-more"><summary>Ver actividad histórica por hora</summary><HoraCaliente /></details>
  </>
}
