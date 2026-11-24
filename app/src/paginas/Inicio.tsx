import { elegirPunto, useDatos, usePunto, usePuntos } from '../data/store'
import PedidoWhatsApp from '../componentes/PedidoWhatsApp'
import PlanCompras from '../componentes/PlanCompras'
import SolicitudesInventario from '../componentes/SolicitudesInventario'
import { AvisoSuscripcion } from '../componentes/Suscripcion'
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
      <AvisoSuscripcion />
      <section className="vm-inicio-hero" aria-label="Tu negocio de un vistazo">
        <div className="vm-inicio-hero-contenido">
          <p className="vm-inicio-eyebrow">TU OPERACIÓN, EN UN SOLO LUGAR</p>
          <h2>Todo lo que importa.<br /><span>Un poco más claro.</span></h2>
          <p className="vm-inicio-descripcion">
            Lo que vendiste, lo que gastaste y las próximas decisiones de tu negocio.
            Siempre con base en tus registros.
          </p>
          <div className="vm-inicio-hero-pills">
            <span>{delMes.length} ventas registradas</span>
            <span>{punto == null ? puntos.length + ' puntos de venta' : 'Sucursal seleccionada'}</span>
          </div>
        </div>
        <div className="vm-inicio-navegador">
          <label htmlFor="vm-inicio-saltar">Explorar mi negocio</label>
          <select
            id="vm-inicio-saltar"
            defaultValue=""
            onChange={(e) => {
              const destino = document.getElementById(e.target.value)
              if (destino) destino.scrollIntoView({ behavior: 'smooth', block: 'start' })
              e.target.value = ''
            }}
          >
            <option value="" disabled>¿Qué quieres revisar hoy?</option>
            <option value="vm-inicio-kpis">Indicadores del mes</option>
            <option value="vm-inicio-actividad">Ventas y productos</option>
            <option value="vm-inicio-compras">Comprar a tiempo</option>
            <option value="vm-inicio-proveedores">Pedidos a proveedores</option>
          </select>
          <p>Ve directo a lo importante, sin salir de Inicio.</p>
        </div>
      </section>

      {/* El selector de mes conserva el comportamiento original. */}
      <div className="vm-inicio-periodo">
        <div>
          <p className="vm-inicio-eyebrow">RESUMEN MENSUAL</p>
          <h3>{MESES[Number(m) - 1]} {anio}</h3>
        </div>
        <label className="vm-inicio-mes">
          <span>Periodo</span>
          <select className="campo" value={mes} onChange={(e) => setMes(e.target.value)}>
            {meses.map((x) => (
              <option key={x} value={x}>
                {MESES[Number(x.slice(5)) - 1]} {x.slice(0, 4)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Solicitudes urgentes conservadas antes del resumen económico. */}
      <SolicitudesInventario />

      <section className="vm-inicio-bento" id="vm-inicio-kpis" aria-label="Indicadores del mes">
        <article className="vm-inicio-kpi vm-inicio-kpi-principal">
          <span className="vm-inicio-kpi-etiqueta">Ingresos registrados</span>
          <strong className="vm-inicio-kpi-valor">{dinero(ingresos)}</strong>
          <span className="vm-inicio-kpi-nota">{delMes.length} ventas en el periodo seleccionado</span>
          <span className="vm-inicio-kpi-orbita" aria-hidden="true" />
        </article>
        <article className="vm-inicio-kpi">
          <span className="vm-inicio-kpi-etiqueta">Egresos</span>
          <strong className="vm-inicio-kpi-valor">{dinero(gastos)}</strong>
          <span className="vm-inicio-kpi-nota">{egresosMes.length} pagos registrados</span>
        </article>
        <article className="vm-inicio-kpi">
          <span className="vm-inicio-kpi-etiqueta">Balance registrado</span>
          <strong className={balance < 0 ? 'vm-inicio-kpi-valor texto-falta' : 'vm-inicio-kpi-valor'}>{dinero(balance)}</strong>
          <span className="vm-inicio-kpi-nota">Ingresos menos egresos registrados. No equivale a utilidad neta.</span>
        </article>
        <article className="vm-inicio-kpi vm-inicio-kpi-promedio">
          <span className="vm-inicio-kpi-etiqueta">Ticket promedio</span>
          <strong className="vm-inicio-kpi-valor">{dinero(promedio)}</strong>
          <span className="vm-inicio-kpi-nota">Importe promedio por venta del mes</span>
        </article>
      </section>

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

      <div className="vm-inicio-seccion" id="vm-inicio-actividad">
        <p className="vm-inicio-eyebrow">COMPORTAMIENTO COMERCIAL</p>
        <h3>Así se mueve tu negocio.</h3>
        <p className="muted">Ventas del mes y los productos que más se han llevado tus clientes.</p>
      </div>
      <div className="dos-columnas vm-inicio-actividad">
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

      <div className="vm-inicio-seccion" id="vm-inicio-compras">
        <p className="vm-inicio-eyebrow">INVENTARIO</p>
        <h3>Compra antes de necesitarlo.</h3>
        <p className="muted">El plan existente de reposición, basado en stock y consumo registrado.</p>
      </div>
      {/* Plan de compras existente: no es todavía una predicción de IA. */}
      <PlanCompras />

      <div className="vm-inicio-seccion" id="vm-inicio-proveedores">
        <p className="vm-inicio-eyebrow">ABASTECIMIENTO</p>
        <h3>Todo listo para tu proveedor.</h3>
        <p className="muted">Prepara y comparte pedidos por WhatsApp desde los puntos seleccionados.</p>
      </div>
      {/* Flujo de compra y WhatsApp existente, sin alterar su lógica. */}
      {puntosPedido.map((id) => (
        <PedidoWhatsApp key={id} puntoId={id} />
      ))}
    </>
  )
}
