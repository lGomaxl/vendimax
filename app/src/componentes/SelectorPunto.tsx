// Elige el punto de venta que se está viendo (Barona: Quintas, Restrepo o Todos).
// Con un solo punto no aparece: todo es de ese punto.
import { elegirPunto, usePunto, usePuntos } from '../data/store'

export default function SelectorPunto({ sobreOscuro }: { sobreOscuro?: boolean }) {
  const puntos = usePuntos()
  const punto = usePunto()
  if (puntos.length <= 1) return null
  return (
    <label className={`selector-punto ${sobreOscuro ? 'sobre-oscuro' : ''}`}>
      <span>Punto de venta</span>
      <select
        className="campo"
        value={punto ?? ''}
        onChange={(e) => elegirPunto(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">Todos los puntos</option>
        {puntos.map((p) => (
          <option key={p.id} value={p.id}>
            {p.nombre}
            {p.activo ? '' : ' (inactivo)'}
          </option>
        ))}
      </select>
    </label>
  )
}

// Aviso para las pantallas que necesitan un punto (vender, mover inventario) cuando se ven todos.
export function ElegirPuntoAviso({ para }: { para: string }) {
  const puntos = usePuntos().filter((p) => p.activo)
  return (
    <div className="aviso alerta">
      <p>Estás viendo todos los puntos. ¿En cuál vas a {para}?</p>
      <div className="en-fila">
        {puntos.map((p) => (
          <button key={p.id} className="boton primario" onClick={() => elegirPunto(p.id)}>
            {p.nombre}
          </button>
        ))}
      </div>
    </div>
  )
}
