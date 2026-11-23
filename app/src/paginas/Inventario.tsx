import { useState } from 'react'
import { ajustarStock, eliminarInsumo, guardarInsumo, useDatos, useEncargado, usePunto, usePuntos } from '../data/store'
import PedidoWhatsApp from '../componentes/PedidoWhatsApp'
import PlanCompras from '../componentes/PlanCompras'
import SolicitudesInventario from '../componentes/SolicitudesInventario'
import { ElegirPuntoAviso } from '../componentes/SelectorPunto'
import type { Insumo, Unidad } from '../data/tipos'
import { cantidad, unidadCorta } from '../formato'

type Borrador = Omit<Insumo, 'id'> & { id?: number }

const vacio: Borrador = { nombre: '', unidad: 'g', stock: 0, costoUnit: 0 }

function estado(i: Insumo) {
  if (i.stock <= 0) return { clase: 'agotado', texto: 'Agotado' }
  if (i.stockMinimo != null && i.stock <= i.stockMinimo) return { clase: 'alerta', texto: 'Bajo' }
  return { clase: 'ok', texto: 'OK' }
}

export default function Inventario() {
  const { insumos, productos } = useDatos()
  const punto = usePunto()
  const puntos = usePuntos()
  // El encargado de un punto mueve su stock, pero los insumos (compartidos por los locales) los crea el dueño
  const encargado = useEncargado()
  // Viendo "Todos los puntos" el stock es la suma de todos: se mira, pero no se mueve
  const todos = punto == null && puntos.length > 1
  const nombrePunto = puntos.find((p) => p.id === punto)?.nombre
  const [editando, setEditando] = useState<Borrador | null>(null)
  const [ajuste, setAjuste] = useState<Record<number, string>>({})

  const usos = (id: number) => productos.filter((p) => p.receta.some((r) => r.insumoId === id)).length
  const agotados = insumos.filter((i) => i.stock <= 0).length

  const aplicarAjuste = (id: number, signo: 1 | -1) => {
    const n = Number(ajuste[id])
    if (!n) return
    ajustarStock(id, signo * n)
    setAjuste({ ...ajuste, [id]: '' })
  }

  return (
    <>
      <div className="cards">
        <div className="card">
          <div className="muted">Insumos</div>
          <div className="value">{insumos.length}</div>
        </div>
        <div className="card">
          <div className="muted">Agotados</div>
          <div className="value">{agotados}</div>
        </div>
      </div>

      <div className="barra">
        <span className="muted pequeno">
          {todos
            ? 'Suma de todos los puntos. Elige un punto arriba para registrar entradas o salidas.'
            : `Lo que hay para preparar${nombrePunto ? ` en ${nombrePunto}` : ''}. Cada venta descuenta según la receta del producto.`}
        </span>
        {!encargado && (
          <button className="boton primario" onClick={() => setEditando(vacio)}>
            + Agregar insumo
          </button>
        )}
      </div>

      {todos && <ElegirPuntoAviso para="registrar entradas o salidas" />}
      <SolicitudesInventario />
      <PlanCompras />
      {(todos ? puntos.filter((p) => p.activo).map((p) => p.id) : punto != null ? [punto] : []).map((id) => (
        <PedidoWhatsApp key={id} puntoId={id} />
      ))}
      {editando && <FormularioInsumo inicial={editando} todos={todos} onCerrar={() => setEditando(null)} />}

      <div className="panel tabla-envoltura">
        <table className="tabla">
          <thead>
            <tr>
              <th>Insumo</th>
              <th>Stock</th>
              <th>Estado</th>
              <th>Usado en</th>
              {!todos && <th>Entrada / salida</th>}
            </tr>
          </thead>
          <tbody>
            {insumos.map((i) => {
              const e = estado(i)
              return (
                <tr key={i.id}>
                  <td>
                    {encargado ? (
                      i.nombre
                    ) : (
                      <button className="enlace" onClick={() => setEditando(i)}>
                        {i.nombre}
                      </button>
                    )}
                  </td>
                  <td className={i.stock < 0 ? 'negativo' : ''}>
                    {cantidad(i.stock)} {unidadCorta(i.unidad)}
                  </td>
                  <td>
                    <span className={`etiqueta ${e.clase}`}>{e.texto}</span>
                  </td>
                  <td className="muted">{usos(i.id)} producto(s)</td>
                  {!todos && (
                    <td>
                      <div className="ajuste">
                        <input
                          className="campo corto"
                          type="number"
                          min={0}
                          placeholder="0"
                          value={ajuste[i.id] ?? ''}
                          onChange={(ev) => setAjuste({ ...ajuste, [i.id]: ev.target.value })}
                        />
                        <button className="boton" title="Entrada" onClick={() => aplicarAjuste(i.id, 1)}>
                          +
                        </button>
                        <button className="boton" title="Salida" onClick={() => aplicarAjuste(i.id, -1)}>
                          −
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

function FormularioInsumo({ inicial, todos, onCerrar }: { inicial: Borrador; todos: boolean; onCerrar: () => void }) {
  const [i, setI] = useState<Borrador>(inicial)
  const [error, setError] = useState('')

  return (
    <div className="panel formulario">
      <h2 className="subtitulo">{i.id ? 'Editar insumo' : 'Nuevo insumo'}</h2>
      <label>
        Nombre
        <input className="campo" value={i.nombre} onChange={(e) => setI({ ...i, nombre: e.target.value })} />
      </label>
      <label>
        Unidad
        <select className="campo" value={i.unidad} onChange={(e) => setI({ ...i, unidad: e.target.value as Unidad })}>
          <option value="g">Gramos (g)</option>
          <option value="ml">Mililitros (ml)</option>
          <option value="unidad">Unidades</option>
        </select>
      </label>
      {/* Viendo todos los puntos el stock es una suma: se cambia eligiendo un punto */}
      {!todos && (
        <label>
          Stock actual
          <input
            className="campo"
            type="number"
            value={i.stock}
            onChange={(e) => setI({ ...i, stock: Number(e.target.value) })}
          />
        </label>
      )}
      <label>
        Stock mínimo (alerta)
        <input
          className="campo"
          type="number"
          min={0}
          value={i.stockMinimo ?? ''}
          onChange={(e) => setI({ ...i, stockMinimo: e.target.value === '' ? undefined : Number(e.target.value) })}
        />
      </label>
      <label>
        Días que tarda el proveedor
        <input
          className="campo"
          type="number"
          min={0}
          max={60}
          step={1}
          placeholder="Ej. 2"
          value={i.diasEntrega ?? ''}
          onChange={(e) =>
            setI({ ...i, diasEntrega: e.target.value === '' ? undefined : Math.min(60, Math.max(0, Math.round(Number(e.target.value)))) })
          }
        />
      </label>
      <label>
        Vida útil (días en buen estado)
        <input
          className="campo"
          type="number"
          min={1}
          max={365}
          step={1}
          placeholder="Vacío si no se daña"
          value={i.vidaUtilDias ?? ''}
          onChange={(e) =>
            setI({ ...i, vidaUtilDias: e.target.value === '' ? undefined : Math.min(365, Math.max(1, Math.round(Number(e.target.value)))) })
          }
        />
      </label>
      <label>
        Costo por {unidadCorta(i.unidad)}
        <input
          className="campo"
          type="number"
          min={0}
          value={i.costoUnit || ''}
          onChange={(e) => setI({ ...i, costoUnit: Number(e.target.value) })}
        />
      </label>
      {error && <p className="negativo pequeno">{error}</p>}
      <div className="acciones">
        {i.id && (
          <button
            className="boton peligro"
            onClick={() => (eliminarInsumo(i.id!) ? onCerrar() : setError('Está en la receta de algún producto: quítalo de ahí primero.'))}
          >
            Eliminar
          </button>
        )}
        <span className="espacio" />
        <button className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button
          className="boton primario"
          disabled={!i.nombre.trim()}
          onClick={() => {
            guardarInsumo(i)
            onCerrar()
          }}
        >
          Guardar
        </button>
      </div>
    </div>
  )
}
