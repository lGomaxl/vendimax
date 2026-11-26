// Lista de sabores de un grupo de productos ("Baguette clásica" → Cubana, Hawaiana…). Tocar uno lo agrega
// y cierra la lista; si ese producto se arma con sabores (pizza familiar), sigue con esa ventana.
import { useEffect, useRef } from 'react'
import type { Producto } from '../data/tipos'
import { dinero } from '../formato'
import { nombreEnGrupo } from '../grupos'

export default function ElegirDeGrupo({
  nombre,
  productos,
  cuantos,
  onElegir,
  onCancelar,
}: {
  nombre: string
  productos: Producto[]
  cuantos?: (id: number) => number
  onElegir: (p: Producto) => void
  onCancelar: () => void
}) {
  const dialogo = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialogo.current
    if (d && !d.open) d.showModal()
    return () => d?.close()
  }, [])
  const mismoPrecio = productos.every((p) => p.precio === productos[0]?.precio)

  return (
    <dialog
      ref={dialogo}
      className="sabores"
      aria-labelledby="grupo-titulo"
      onCancel={(e) => {
        e.preventDefault()
        onCancelar()
      }}
      onClick={(e) => e.target === e.currentTarget && onCancelar()}
    >
      <h3 id="grupo-titulo">
        {nombre}
        {mismoPrecio && productos[0] && <span className="muted"> · {dinero(productos[0].precio)}</span>}
      </h3>
      <p className="muted pequeno">Elige una opción.</p>
      <div className="grupo-lista">
        {productos.map((p) => {
          const n = cuantos?.(p.id) ?? 0
          return (
            <button key={p.id} type="button" className={`grupo-opcion ${n ? 'con' : ''}`} onClick={() => onElegir(p)}>
              <span>{nombreEnGrupo(p)}</span>
              {!mismoPrecio && <strong>{dinero(p.precio)}</strong>}
              {n > 0 && <span className="grupo-cuantos">{n}</span>}
            </button>
          )
        })}
      </div>
      <div className="acciones">
        <button type="button" className="boton" onClick={onCancelar}>
          Cancelar
        </button>
      </div>
    </dialog>
  )
}
