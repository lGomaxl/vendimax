// Hora feliz (más demanda) / hora fría (menos demanda) y top productos, en la sección Inteligencia: histograma de lo vendido por hora (promedio por día) con las horas de más y menos
// demanda resaltadas, ideas de promoción para cada una y los productos que más salen. Es estadística del historial
// de ventas (no un modelo predictivo). Los anulados y las etiquetas heredadas sin verificar no cuentan.
import { useMemo, useState } from 'react'
import { useDatos, useNegocio, usePunto } from '../data/store'
import { dinero, diaLocal, unidadCorta } from '../formato'

const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const VENTANAS = [
  { dias: 28, nombre: '4 semanas' },
  { dias: 90, nombre: '3 meses' },
]

export const franjaHora = (h: number) => {
  const f = (x: number) => `${((x + 11) % 12) + 1}${x % 24 < 12 ? ' a. m.' : ' p. m.'}`
  return `${f(h)} – ${f(h + 1)}`
}

export default function HoraCaliente() {
  const { pedidos, productos } = useDatos()
  const negocio = useNegocio()
  const punto = usePunto()
  const [ventana, setVentana] = useState(90)
  const [dia, setDia] = useState<number | null>(null)
  const zona = negocio?.zona || 'America/Mexico_City'
  const horaLocal = (fecha: string) => Number(
    new Intl.DateTimeFormat('en-US', { timeZone: zona, hour: '2-digit', hourCycle: 'h23' })
      .format(new Date(fecha)),
  )
  const semanaLocal = (fecha: string) =>
    new Date(diaLocal(fecha) + 'T12:00:00Z').getUTCDay()

  const datos = useMemo(() => {
    const desde = Date.now() - ventana * 86400000
    // DATOS.md documenta horas aproximadas de Tiendana y cargas reconstruidas en Restrepo.
    const validos = pedidos.filter(
      (p) =>
        p.estado !== 'anulado' && p.estado !== 'pendiente' &&
        !(negocio?.id === 1 && p.puntoId === 1 && p.origen === 'tiendana') &&
        !(negocio?.id === 1 && p.puntoId === 5 && p.origen === 'cargada') &&
        p.origen !== 'estimado' &&
        (punto == null || p.puntoId === punto) &&
        new Date(p.fecha).getTime() >= desde,
    )
    const delDia = dia == null ? validos : validos.filter((p) => semanaLocal(p.fecha) === dia)
    // Promedio por día: total de esa hora ÷ días (de ese tipo) que tuvieron ventas
    const dias = new Set(delDia.map((p) => diaLocal(p.fecha))).size
    const porHora = new Map<number, { total: number; ventas: number }>()
    for (const p of delDia) {
      const h = horaLocal(p.fecha)
      const x = porHora.get(h) ?? { total: 0, ventas: 0 }
      x.total += p.total
      x.ventas += 1
      porHora.set(h, x)
    }
    const horasConVenta = [...porHora.keys()].sort((a, b) => a - b)
    let horas: number[] = []
    if (horasConVenta.length) {
      // Rango abierto: de la primera a la última hora con ventas (si cruza la medianoche, desde la tarde)
      const tarde = horasConVenta.filter((h) => h >= 12)
      const madrugada = horasConVenta.filter((h) => h < 6)
      if (tarde.length && madrugada.length && !horasConVenta.some((h) => h >= 6 && h < 12)) {
        for (let h = tarde[0]; h <= 23; h++) horas.push(h)
        for (let h = 0; h <= madrugada[madrugada.length - 1]; h++) horas.push(h)
      } else {
        for (let h = horasConVenta[0]; h <= horasConVenta[horasConVenta.length - 1]; h++) horas.push(h)
      }
    }
    const barras = horas.map((h) => ({ hora: h, promedio: (porHora.get(h)?.total ?? 0) / dias, ventas: porHora.get(h)?.ventas ?? 0 }))
    const orden = [...barras].sort((a, b) => b.promedio - a.promedio)
    const calientes = new Set(orden.slice(0, 2).filter((b) => b.promedio > 0).map((b) => b.hora))
    const flojas = new Set(barras.length >= 4 ? orden.slice(-2).map((b) => b.hora) : [])

    // Por producto (el nombre del catálogo si existe; si no, el que quedó en la venta)
    const unidades = new Map<string, { cantidad: number; total: number }>()
    for (const p of delDia)
      for (const it of p.items) {
        const nombre = productos.find((pr) => pr.id === it.productoId)?.nombre ?? it.nombre
        const x = unidades.get(nombre) ?? { cantidad: 0, total: 0 }
        x.cantidad += it.cantidad
        x.total += it.precioUnit * it.cantidad
        unidades.set(nombre, x)
      }
    const top = [...unidades.entries()]
      .map(([nombre, x]) => ({ nombre, ...x }))
      .sort((a, b) => b.cantidad - a.cantidad)
      .slice(0, 5)
    return { barras, calientes, flojas, top, ventas: delDia.length, dias }
  }, [pedidos, productos, punto, ventana, dia, zona, negocio?.id])

  const max = Math.max(1, ...datos.barras.map((b) => b.promedio))
  const maxTop = Math.max(1, ...datos.top.map((t) => t.cantidad))
  const pais = negocio?.pais
  const cal = datos.barras.filter((b) => datos.calientes.has(b.hora)).map((b) => franjaHora(b.hora))
  const flo = datos.barras.filter((b) => datos.flojas.has(b.hora)).map((b) => franjaHora(b.hora))

  return (
    <div className="panel hc">
      <div className="hc-cabeza">
        <div>
          <h2>🔥 Hora feliz y ❄️ hora fría</h2>
          <p className="muted pequeno">
            {punto == null ? 'Todos los puntos visibles. ' : ''}Promedio vendido por hora · {datos.ventas} ventas en {datos.dias} {datos.dias === 1 ? 'día' : 'días'}.
            {negocio?.id === 1 && ' Se excluyen los pedidos con hora aproximada de Quintas y las cargas sin hora verificable de Restrepo.'}
          </p>
        </div>
        <div className="chips">
          {VENTANAS.map((v) => (
            <button key={v.dias} className={`chip ${ventana === v.dias ? 'activa' : ''}`} onClick={() => setVentana(v.dias)}>
              {v.nombre}
            </button>
          ))}
        </div>
      </div>
      <div className="chips hc-dias">
        <button className={`chip ${dia == null ? 'activa' : ''}`} onClick={() => setDia(null)}>
          Todos
        </button>
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <button key={d} className={`chip ${dia === d ? 'activa' : ''}`} onClick={() => setDia(d)}>
            {DIAS[d]}
          </button>
        ))}
      </div>

      {datos.barras.length === 0 ? (
        <p className="muted">Todavía no hay ventas en este periodo para armar la gráfica.</p>
      ) : (
        <>
          <ol className="hc-barras" aria-label="Promedio vendido por hora">
            {datos.barras.map((b) => {
              const clase = datos.calientes.has(b.hora) ? 'caliente' : datos.flojas.has(b.hora) ? 'floja' : ''
              return (
                <li
                  key={b.hora}
                  className={clase}
                  tabIndex={0}
                  title={`${franjaHora(b.hora)}: ${dinero(Math.round(b.promedio), pais)} en promedio · ${b.ventas} ventas`}
                  aria-label={`${franjaHora(b.hora)}: ${dinero(Math.round(b.promedio), pais)} en promedio, ${b.ventas} ventas`}
                >
                  <span className="hc-valor">{dinero(Math.round(b.promedio / (pais === 'MX' ? 10 : 1000)) * (pais === 'MX' ? 10 : 1000), pais)}</span>
                  <span className="hc-barra" style={{ height: `${Math.max(3, (b.promedio / max) * 100)}%` }} />
                  <span className="hc-hora">{((b.hora + 11) % 12) + 1}{b.hora < 12 ? 'a' : 'p'}</span>
                </li>
              )
            })}
          </ol>
          <div className="hc-leyenda muted pequeno">
            <span>
              <i className="hc-punto caliente" /> Hora feliz (más demanda)
            </span>
            <span>
              <i className="hc-punto floja" /> Hora fría (menos demanda)
            </span>
          </div>

          <div className="hc-ideas">
            {cal.length > 0 && (
              <div className="hc-idea caliente">
                <strong>🔥 Hora feliz: vende más donde ya vendes más</strong>
                <span>{cal.join(' y ')}</span>
                <ul>
                  <li>Ofrece agrandar el pedido o un combo (pizza + bebida) en esas horas.</li>
                  <li>Ten el inventario y el personal listos antes de que empiece.</li>
                  <li>Publica tus promos un poco antes para llegar cuando la gente ya quiere comprar.</li>
                </ul>
              </div>
            )}
            {flo.length > 0 && (
              <div className="hc-idea floja">
                <strong>❄️ Hora fría: llénala con promociones</strong>
                <span>{flo.join(' y ')}</span>
                <ul>
                  <li>Promo solo en esa franja: 2×1, bebida gratis o descuento.</li>
                  <li>Sellos dobles en la tarjeta de fidelidad para quien compre en esa hora.</li>
                  <li>{pais === 'CO' ? 'Domicilios con envío gratis' : 'Ofrece entrega a domicilio sin costo'} para impulsar pedidos.</li>
                </ul>
              </div>
            )}
          </div>
        </>
      )}

      {datos.top.length > 0 && (
        <>
          <h3 className="hc-subtitulo">⭐ Top productos</h3>
          <ol className="hc-top">
            {datos.top.map((t, i) => (
              <li key={t.nombre}>
                <span className="hc-pos">{i + 1}</span>
                <span className="hc-nombre">{t.nombre}</span>
                <span className="hc-barra-top">
                  <span style={{ width: `${(t.cantidad / maxTop) * 100}%` }} />
                </span>
                <span className="hc-cant">
                  {t.cantidad} {unidadCorta('unidad')} · {dinero(t.total, pais)}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}
