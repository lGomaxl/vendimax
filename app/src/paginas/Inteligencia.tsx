// Inteligencia combina estadística descriptiva existente y el motor V2, aún experimental.
// El componente predictivo está detrás de una bandera para NO solicitar tablas aún no
// migradas ni mostrar predicciones no validadas en el sitio publicado.
import HoraCaliente from '../componentes/HoraCaliente'
import PronosticoAdaptativo from '../componentes/PronosticoAdaptativo'
import PronosticoPiloto from '../componentes/PronosticoPiloto'

const pronosticoV2Disponible = import.meta.env.VITE_FORECAST_V2_ENABLED === 'true'

export default function Inteligencia() {
  return (
    <>
      {pronosticoV2Disponible ? (
        <PronosticoAdaptativo />
      ) : (
        <div className="panel intel-modelo">
          <span className="intel-etiqueta">En construcción</span>
          <h2>🔮 Modelo predictivo</h2>
          <p className="muted">
            Aquí aparecerán estimaciones de demanda basadas en las ventas de tu negocio.
            Cuando haya suficientes registros, VendiMax comenzará con un promedio reciente
            y evaluará modelos más avanzados a medida que se acumule información.
          </p>
        </div>
      )}
      {import.meta.env.DEV && import.meta.env.VITE_FORECAST_PILOT_ENABLED === 'true' && <PronosticoPiloto />}
      <HoraCaliente />
    </>
  )
}
