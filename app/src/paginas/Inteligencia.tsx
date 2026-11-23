// Inteligencia: lo que ayuda a decidir.
//  - Modelo predictivo: espacio reservado. El modelo lo hace el equipo en Google Colab para su clase (Claude no lo
//    construye); aquí se mostrarán sus resultados cuando estén.
//  - Hora feliz / hora fría y top productos (componentes/HoraCaliente.tsx): estadística del historial de ventas.
import HoraCaliente from '../componentes/HoraCaliente'

export default function Inteligencia() {
  return (
    <>
      <div className="panel intel-modelo">
        <span className="intel-etiqueta">En construcción</span>
        <h2>🔮 Modelo predictivo</h2>
        <p className="muted">
          Aquí van a salir los resultados del modelo predictivo del equipo: cuánto se va a vender cada día y cuánto inventario
          hace falta para no quedarse corto.
        </p>
      </div>
      <HoraCaliente />
    </>
  )
}
