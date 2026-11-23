import { elegirPunto, useDatos, usePunto, usePuntos } from '../data/store'
import PedidoWhatsApp from '../componentes/PedidoWhatsApp'
import PlanCompras from '../componentes/PlanCompras'
import HoraCaliente from '../componentes/HoraCaliente'
import SolicitudesInventario from '../componentes/SolicitudesInventario'
import { cantidad, diaLocal, dinero } from '../formato'
import { mesActual, useRecordado } from '../periodo'

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

export default function Inicio() {
  const { pedidos, productos, egresos } = useDatos()
  const punto = usePunto()
  const puntos = usePuntos()
  const [mes, setMes] = useRecordado('mes', mesActual)

  const delMes = pedidos.filter((p) => diaLocal(p.fecha).startsWith(mes) && p.estado !== 'anulado')
  const ingresos = delMes.reduce((s, p) => s + p.total, 0)
  const promedio = delMes.length ? ingresos / delMes.length : 0
  const egresosMes = egresos.filter((e) => e.fecha.startsWith(mes))
  const gastos = egresosMes.reduce((s, e) => s + e.valor, 0)
  const balance = ingresos - gastos

  // Por producto y no por nombre: hay pizza y empanada que se llaman igual.
  const porProducto = new Map<string, { nombre: string; categoria: string; unidades: number; total: number }>()
  for (const p of delMes)
    for (const it of p.items) {
      const clave = String(it.productoId ?? it.nombre)
      const cat = productos.find((x) => x.id === it.productoId)?.categoria ?? ''
      const r = porProducto.get(clave) ?? { nombre: it.nombre, categoria: cat, unidades: 0, total: 0 }
      porProducto.set(clave, { ...r, unidades: r.unidades + it.cantidad, total: r.total + it.cantidad * it.precioUnit })
    }
  const top = [...porProducto.entries()].sort((a, b) => b[1].unidades - a[1].unidades).slice(0, 8)

  const porDia = new Map<string, number>()
  for (const p of delMes) {
    const d = diaLocal(p.fecha).slice(8, 10)
    porDia.set(d, (porDia.get(d) ?? 0) + p.total)
  }
  const dias = [...porDia.entries()].sort()
  const maxDia = Math.max(1, ...dias.map(([, v]) => v))

  const puntosPedido = punto != null ? [punto] : puntos.filter((p) => p.activo).map((p) => p.id)
  const meses = [...new Set([mesActual(), mes, ...pedidos.map((p) => diaLocal(p.fecha).slice(0, 7))])].sort().reverse()
  const [anio, m] = mes.split('-')

  return (
    <>
      <div className="barra">
        <p className="muted">Resumen de {MESES[Number(m) - 1]} {anio}</p>
        <select className="campo" value={mes} onChange={(e) => setMes(e.target.value)}>
          {meses.map((x) => (
            <option key={x} value={x}>
              {MESES[Number(x.slice(5)) - 1]} {x.slice(0, 4)}
            </option>
          ))}
        </select>
      </div>

      {/* Lo que piden los cajeros: aprobar, pedir al proveedor y confirmar la compra */}
      <SolicitudesInventario />

      <div className="cards">
        <div className="card">
          <div className="muted">Ingresos</div>
          <div className="value">{dinero(ingresos)}</div>
          <div className="muted pequeno">{delMes.length} ventas</div>
        </div>
        <div className="card">
          <div className="muted">Egresos</div>
          <div className="value">{dinero(gastos)}</div>
          <div className="muted pequeno">{egresosMes.length} pagos</div>
        </div>
        <div className="card">
          <div className="muted">Balance</div>
          <div className={`value ${balance < 0 ? 'texto-falta' : ''}`}>{dinero(balance)}</div>
          {ingresos > 0 && gastos > 0 && <div className="muted pequeno">Margen {Math.round((balance / ingresos) * 100)}%</div>}
        </div>
        <div className="card">
          <div className="muted">Venta promedio</div>
          <div className="value">{dinero(promedio)}</div>
        </div>
      </div>

      {/* El dueño viendo todos sus puntos: cuánto vendió cada uno este mes */}
      {punto == null && puntos.length > 1 && (
        <div className="panel">
          <h2 className="subtitulo">Por punto de venta</h2>
          <div className="por-punto">
            {puntos.map((pt) => {
              const suyas = delMes.filter((p) => p.puntoId === pt.id)
              const total = suyas.reduce((s, p) => s + p.total, 0)
              return (
                <button key={pt.id} className="fila-punto" onClick={() => elegirPunto(pt.id)} title={`Ver solo ${pt.nombre}`}>
                  <span className="nombre">
                    <strong>{pt.nombre}</strong>
                    <span className="muted pequeno">{suyas.length} ventas</span>
                  </span>
                  <span className="pista">
                    <span className="relleno" style={{ width: `${ingresos ? (total / ingresos) * 100 : 0}%` }} />
                  </span>
                  <strong>{dinero(total)}</strong>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="dos-columnas">
        <div className="panel">
          <h2 className="subtitulo">Ventas por día</h2>
          {dias.length === 0 && <p className="muted">Sin ventas este mes.</p>}
          <div className="barras">
            {dias.map(([d, v]) => (
              <div key={d} className="barra-dia" title={`${d}: ${dinero(v)}`}>
                <div className="relleno" style={{ height: `${(v / maxDia) * 100}%` }} />
                <span>{Number(d)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="panel">
          <h2 className="subtitulo">Más vendidos</h2>
          {top.map(([clave, r]) => (
            <div key={clave} className="linea-detalle">
              <span>
                {r.nombre} <span className="muted pequeno">{r.categoria}</span>
              </span>
              <span className="muted">
                {cantidad(r.unidades)} und · {dinero(r.total)}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Horas de más y menos demanda (para promociones) y productos que más salen */}
      <HoraCaliente />

      {/* Fecha límite de compra por insumo y lo que se puede dañar (también llega por Telegram) */}
      <PlanCompras />

      {/* Lo que está bajo el mínimo en cada punto, con el pedido listo para mandar por WhatsApp */}
      {puntosPedido.map((id) => (
        <PedidoWhatsApp key={id} puntoId={id} />
      ))}
    </>
  )
}
