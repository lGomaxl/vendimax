// Egresos: lo que paga el negocio. Se restan en el balance de Inicio y de lo que debería haber en Caja.
// Una compra de insumo con cantidad suma al inventario del punto (lo hace la base de datos).
import { useState, type FormEvent } from 'react'
import { eliminarEgreso, guardarEgreso, useDatos, useNegocio, usePunto, usePuntos, type DatosEgreso } from '../data/store'
import { NOMBRE_CATEGORIA, type CategoriaEgreso, type Egreso, type MetodoPago } from '../data/tipos'
import { etiquetaPago, metodosCon } from '../pagos'
import { cantidad, dinero, unidadCorta } from '../formato'
import { mesActual, useRecordado } from '../periodo'

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const CATEGORIAS = Object.keys(NOMBRE_CATEGORIA) as CategoriaEgreso[]
const nombreMes = (m: string) => `${MESES[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`
const hoy = () => new Date().toLocaleDateString('sv-SE')

export default function Egresos() {
  const { egresos, pedidos } = useDatos()
  const [mes, setMes] = useRecordado('mes', mesActual)
  const meses = [...new Set([...egresos.map((e) => e.fecha.slice(0, 7)), hoy().slice(0, 7), mes])].sort().reverse()
  const [nuevo, setNuevo] = useState(false)
  const [editando, setEditando] = useState<number | null>(null)
  const [borrando, setBorrando] = useState<number | null>(null)

  const delMes = egresos.filter((e) => e.fecha.startsWith(mes)).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id)
  const total = delMes.reduce((s, e) => s + e.valor, 0)
  const ventas = pedidos
    .filter((p) => p.estado !== 'anulado' && new Date(p.fecha).toLocaleDateString('sv-SE').startsWith(mes))
    .reduce((s, p) => s + p.total, 0)
  const porCategoria = CATEGORIAS.map((c) => ({ c, total: delMes.filter((e) => e.categoria === c).reduce((s, e) => s + e.valor, 0) }))
    .filter((x) => x.total > 0)
    .sort((a, b) => b.total - a.total)
  const maxCat = Math.max(1, ...porCategoria.map((x) => x.total))

  return (
    <>
      <div className="barra">
        <select className="campo" value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes">
          {meses.map((m) => (
            <option key={m} value={m}>
              {nombreMes(m)}
            </option>
          ))}
        </select>
        <span className="espacio" />
        {!nuevo && (
          <button className="boton primario" onClick={() => setNuevo(true)}>
            + Registrar egreso
          </button>
        )}
      </div>

      {nuevo && <FormEgreso onListo={() => setNuevo(false)} />}

      <div className="cards">
        <div className="card">
          <div className="muted">Egresos del mes</div>
          <div className="value">{dinero(total)}</div>
          <div className="muted pequeno">{delMes.length} pagos</div>
        </div>
        <div className="card">
          <div className="muted">Ventas del mes</div>
          <div className="value">{dinero(ventas)}</div>
        </div>
        <div className="card">
          <div className="muted">Utilidad</div>
          <div className={`value ${ventas - total < 0 ? 'texto-falta' : ''}`}>{dinero(ventas - total)}</div>
          {ventas > 0 && <div className="muted pequeno">Margen {Math.round(((ventas - total) / ventas) * 100)}%</div>}
        </div>
      </div>

      {porCategoria.length > 0 && (
        <div className="panel">
          <h2 className="subtitulo">Por categoría</h2>
          <div className="por-punto">
            {porCategoria.map((x) => (
              <div key={x.c} className="fila-punto estatica">
                <span className="nombre">
                  <strong>{NOMBRE_CATEGORIA[x.c]}</strong>
                  <span className="muted pequeno">{total ? Math.round((x.total / total) * 100) : 0}% de los egresos</span>
                </span>
                <span className="pista">
                  <span className="relleno" style={{ width: `${(x.total / maxCat) * 100}%` }} />
                </span>
                <strong>{dinero(x.total)}</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="panel tabla-envoltura">
        <table className="tabla">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Concepto</th>
              <th>Categoría</th>
              <th>Pago</th>
              <th className="derecha">Valor</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {delMes.map((e) =>
              editando === e.id ? (
                <tr key={e.id}>
                  <td colSpan={6}>
                    <FormEgreso inicial={e} onListo={() => setEditando(null)} />
                  </td>
                </tr>
              ) : (
                <FilaEgreso
                  key={e.id}
                  e={e}
                  borrando={borrando === e.id}
                  onEditar={() => setEditando(e.id)}
                  onBorrar={() => setBorrando(e.id)}
                  onCancelar={() => setBorrando(null)}
                />
              ),
            )}
          </tbody>
        </table>
        {delMes.length === 0 && <p className="muted vacio">No hay egresos en {nombreMes(mes).toLowerCase()}.</p>}
      </div>
    </>
  )
}

function FilaEgreso({
  e,
  borrando,
  onEditar,
  onBorrar,
  onCancelar,
}: {
  e: Egreso
  borrando: boolean
  onEditar: () => void
  onBorrar: () => void
  onCancelar: () => void
}) {
  const { insumos } = useDatos()
  const insumo = insumos.find((i) => i.id === e.insumoId)
  return (
    <tr>
      <td>{new Date(`${e.fecha}T12:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })}</td>
      <td>
        {e.concepto}
        {(e.proveedor || insumo) && (
          <div className="muted pequeno">
            {e.proveedor}
            {e.proveedor && insumo && ' · '}
            {insumo && `+${cantidad(e.cantidad ?? 0)} ${unidadCorta(insumo.unidad)} al inventario`}
          </div>
        )}
        {e.nota && <div className="muted pequeno">{e.nota}</div>}
      </td>
      <td>{NOMBRE_CATEGORIA[e.categoria]}</td>
      <td className="muted">{etiquetaPago(e.metodo, e.cuenta)}</td>
      <td className="derecha">
        <strong>{dinero(e.valor)}</strong>
      </td>
      <td className="derecha">
        {borrando ? (
          <span className="en-fila">
            <button className="enlace" onClick={onCancelar}>
              No
            </button>
            <button className="enlace peligro-texto" onClick={() => eliminarEgreso(e.id)}>
              Sí, borrar
            </button>
          </span>
        ) : (
          <span className="en-fila">
            <button className="enlace" onClick={onEditar}>
              Editar
            </button>
            <button className="enlace muted" onClick={onBorrar}>
              Borrar
            </button>
          </span>
        )}
      </td>
    </tr>
  )
}

function FormEgreso({ inicial, onListo }: { inicial?: Egreso; onListo: () => void }) {
  const { insumos } = useDatos()
  const puntos = usePuntos()
  const puntoSel = usePunto()
  const activos = puntos.filter((p) => p.activo)
  const [d, setD] = useState<DatosEgreso>(
    inicial ?? {
      puntoId: puntoSel ?? (activos.length === 1 ? activos[0].id : undefined),
      fecha: hoy(),
      concepto: '',
      categoria: 'materia_prima',
      proveedor: '',
      valor: 0,
      metodo: 'efectivo',
      nota: '',
    },
  )
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const cuentas = useNegocio()?.cuentas ?? []
  const poner = (c: Partial<DatosEgreso>) => (setD((x) => ({ ...x, ...c })), setError(''))
  const insumo = insumos.find((i) => i.id === d.insumoId)
  const compra = d.categoria === 'materia_prima' || d.categoria === 'bebidas'

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    if (d.insumoId != null && d.puntoId == null) return setError('Elige en qué punto entra el insumo.')
    setGuardando(true)
    const r = await guardarEgreso({ ...d, id: inicial?.id, ...(compra ? {} : { insumoId: undefined, cantidad: undefined }) })
    setGuardando(false)
    if (r) return setError(r)
    onListo()
  }

  return (
    <form className="panel formulario en-fila" onSubmit={enviar}>
      <label>
        Fecha
        <input className="campo" type="date" value={d.fecha} max={hoy()} onChange={(e) => poner({ fecha: e.target.value })} required />
      </label>
      <label>
        Concepto
        <input
          className="campo"
          value={d.concepto}
          onChange={(e) => poner({ concepto: e.target.value })}
          placeholder="Ej. Queso doble crema"
          maxLength={120}
          required
          autoFocus
        />
      </label>
      <label>
        Categoría
        <select className="campo" value={d.categoria} onChange={(e) => poner({ categoria: e.target.value as CategoriaEgreso })}>
          {CATEGORIAS.map((c) => (
            <option key={c} value={c}>
              {NOMBRE_CATEGORIA[c]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Proveedor <span className="muted pequeno">(opcional)</span>
        <input className="campo" value={d.proveedor} onChange={(e) => poner({ proveedor: e.target.value })} maxLength={80} />
      </label>
      <label>
        Valor
        <input
          className="campo"
          inputMode="numeric"
          value={d.valor ? dinero(d.valor) : ''}
          placeholder="$ 0"
          onChange={(e) => poner({ valor: Number(e.target.value.replace(/\D/g, '')) || 0 })}
          required
        />
      </label>
      <label>
        Pagado con
        <select className="campo" value={d.metodo} onChange={(e) => poner({ metodo: e.target.value as MetodoPago, cuenta: undefined })}>
          {metodosCon(d.metodo).map((m) => (
            <option key={m} value={m}>
              {etiquetaPago(m)}
            </option>
          ))}
        </select>
      </label>
      {d.metodo === 'transferencia' && cuentas.length > 0 && (
        <label>
          Desde la cuenta
          <select className="campo" value={d.cuenta ?? ''} onChange={(e) => poner({ cuenta: e.target.value || undefined })}>
            <option value="">Sin especificar</option>
            {cuentas.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      )}
      {activos.length > 1 && (
        <label>
          Punto
          <select
            className="campo"
            value={d.puntoId ?? ''}
            onChange={(e) => poner({ puntoId: e.target.value ? Number(e.target.value) : undefined })}
          >
            <option value="">Todo el negocio</option>
            {puntos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
        </label>
      )}
      {compra && (
        <>
          <label>
            ¿Entra al inventario? <span className="muted pequeno">(opcional)</span>
            <select
              className="campo"
              value={d.insumoId ?? ''}
              onChange={(e) => poner({ insumoId: e.target.value ? Number(e.target.value) : undefined, cantidad: undefined })}
            >
              <option value="">No</option>
              {[...insumos]
                .sort((a, b) => a.nombre.localeCompare(b.nombre))
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.nombre}
                  </option>
                ))}
            </select>
          </label>
          {insumo && (
            <label>
              Cantidad ({unidadCorta(insumo.unidad)})
              <input
                className="campo"
                inputMode="decimal"
                value={d.cantidad ?? ''}
                onChange={(e) => poner({ cantidad: Number(e.target.value.replace(',', '.')) || undefined })}
                required
              />
            </label>
          )}
        </>
      )}
      <label className="ancho">
        Nota <span className="muted pequeno">(opcional)</span>
        <input className="campo" value={d.nota} onChange={(e) => poner({ nota: e.target.value })} maxLength={300} />
      </label>
      <button className="boton primario" disabled={guardando || !d.concepto.trim() || d.valor <= 0}>
        {guardando ? 'Guardando…' : 'Guardar'}
      </button>
      <button type="button" className="boton" onClick={onListo}>
        Cancelar
      </button>
      {error && <p className="aviso alerta">{error}</p>}
    </form>
  )
}
