// Elegir los sabores de un producto que se arma con otros (pizza familiar: hasta 4 sabores del menú).
// La base vuelve a validar: que sean de la lista, activos y no más del máximo.
import { useEffect, useRef, useState } from 'react'
import type { Producto, SaborLinea } from '../data/tipos'

export default function ElegirSabores({
  producto,
  productos,
  onListo,
  onCancelar,
}: {
  producto: Producto
  productos: Producto[]
  onListo: (sabores: SaborLinea[]) => void
  onCancelar: () => void
}) {
  const cfg = producto.sabores!
  const opciones = cfg.opciones.flatMap((id) => {
    const p = productos.find((x) => x.id === id && x.activo)
    return p ? [p] : []
  })
  const [elegidos, setElegidos] = useState<number[]>([])
  const dialogo = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = dialogo.current
    if (d && !d.open) d.showModal()
    return () => d?.close()
  }, [])

  const tocar = (id: number) =>
    setElegidos((e) => (e.includes(id) ? e.filter((x) => x !== id) : e.length < cfg.max ? [...e, id] : e))

  const n = elegidos.length
  const porSabor = n ? Math.round((cfg.porciones / n) * 100) / 100 : 0
  const categorias = [...new Set(opciones.map((p) => p.categoria))]

  return (
    <dialog
      ref={dialogo}
      className="sabores"
      aria-labelledby="sabores-titulo"
      onCancel={(e) => {
        e.preventDefault()
        onCancelar()
      }}
    >
      <h3 id="sabores-titulo">Sabores de {producto.nombre}</h3>
      <p className="muted pequeno">
        Elige de 1 a {cfg.max}.{' '}
        {n > 0 ? `${n} sabor${n > 1 ? 'es' : ''}: ${porSabor} porciones de cada uno.` : `Equivale a ${cfg.porciones} porciones.`}
      </p>
      {opciones.length === 0 && <p className="aviso alerta">No hay sabores activos. Revísalos en Productos.</p>}
      {categorias.map((c) => (
        <div key={c} className="sabores-grupo">
          <span className="muted pequeno">{c}</span>
          <div className="sabores-lista">
            {opciones
              .filter((p) => p.categoria === c)
              .map((p) => {
                const pos = elegidos.indexOf(p.id)
                const lleno = pos < 0 && n >= cfg.max
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`sabor ${pos >= 0 ? 'activa' : ''}`}
                    aria-pressed={pos >= 0}
                    disabled={lleno}
                    onClick={() => tocar(p.id)}
                  >
                    {pos >= 0 && <span className="sabor-num">{pos + 1}</span>}
                    {p.nombre}
                  </button>
                )
              })}
          </div>
        </div>
      ))}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCancelar}>
          Cancelar
        </button>
        <button
          type="button"
          className="boton primario"
          disabled={n === 0}
          onClick={() =>
            onListo(
              elegidos.map((id) => ({ productoId: id, nombre: opciones.find((p) => p.id === id)!.nombre, porciones: cfg.porciones / n })),
            )
          }
        >
          Agregar
        </button>
      </div>
    </dialog>
  )
}
