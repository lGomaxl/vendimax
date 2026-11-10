// Reportes sin IA: todo sale de las ventas del negocio en el periodo elegido.
// Gráficos de una sola serie (ventas) en el color de marca; detalle al pasar el mouse o con el teclado.
import { useState } from 'react'
import { useDatos, useNegocio } from '../data/store'
import { type Pedido } from '../data/tipos'
import { etiquetaPago } from '../pagos'
import { cantidad, diaLocal, dinero, fecha } from '../formato'
import PronosticoVentas from '../componentes/Pronostico'

const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const CORTO = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']

const sumar = (ps: Pedido[]) => ps.reduce((s, p) => s + p.total, 0)
const diaSemana = (iso: string) => (new Date(iso).getDay() + 6) % 7 // lunes = 0
const hora = (iso: string) => new Date(iso).getHours()
const fechaLarga = (dia: string) =>
  new Date(`${dia}T12:00:00`).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })

// Días entre dos fechas AAAA-MM-DD, ambos incluidos
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1
const moverDias = (dia: string, n: number) => new Date(Date.parse(dia) + n * 864e5).toISOString().slice(0, 10)

export default function Reportes() {
  const { pedidos, productos, insumos, clientes } = useDatos()
  const negocio = useNegocio()!
  // Mes de la última venta, en hora local (una venta del 31 a las 10 p. m. ya es día 1 en UTC)
  const ultimaVenta = [...pedidos].sort((a, b) => b.fecha.localeCompare(a.fecha))[0]?.fecha ?? new Date().toISOString()
  const ultimoMes = diaLocal(ultimaVenta).slice(0, 7)
  const [desde, setDesde] = useState(`${ultimoMes}-01`)
  const [hasta, setHasta] = useState(() => {
    const [a, m] = ultimoMes.split('-').map(Number)
    return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
  })

  const enRango = (p: Pedido, d: string, h: string) => {
    const dia = diaLocal(p.fecha)
    return p.estado !== 'anulado' && dia >= d && dia <= h
  }
  const ventas = pedidos.filter((p) => enRango(p, desde, hasta))
  // Periodo anterior del mismo largo, justo antes
  const largo = Math.max(1, diasEntre(desde, hasta))
  const antes = pedidos.filter((p) => enRango(p, moverDias(desde, -largo), moverDias(desde, -1)))

  const total = sumar(ventas)
  const ticket = ventas.length ? total / ventas.length : 0
  const totalAntes = sumar(antes)
  const ticketAntes = antes.length ? totalAntes / antes.length : 0
  const unidades = ventas.reduce((s, p) => s + p.items.reduce((u, it) => u + it.cantidad, 0), 0)

  // ── Por día de la semana y por hora ──
  const semana = DIAS.map((nombre, i) => {
    const ps = ventas.filter((p) => diaSemana(p.fecha) === i)
    // Promedio por cada día de ese tipo que hubo en el rango (si no, un mes con 5 sábados infla los sábados)
    let veces = 0
    for (let d = desde; d <= hasta; d = moverDias(d, 1)) if (diaSemana(`${d}T12:00:00`) === i) veces++
    return { nombre, corto: CORTO[i], total: sumar(ps), pedidos: ps.length, promedio: veces ? sumar(ps) / veces : 0 }
  })
  const horasConVenta = ventas.map((p) => hora(p.fecha))
  const ordenHoras = [...new Set(horasConVenta)].sort((a, b) => ((a + 18) % 24) - ((b + 18) % 24)) // el día del negocio arranca a las 6 a. m.
  const horas = ordenHoras.map((h) => {
    const ps = ventas.filter((p) => hora(p.fecha) === h)
    return { h, nombre: etiquetaHora(h), total: sumar(ps), pedidos: ps.length }
  })

  // ── Productos ──
  const costoDe = (productoId: number | null) => {
    const p = productos.find((x) => x.id === productoId)
    if (!p || p.receta.length === 0) return null
    let c = 0
    for (const r of p.receta) {
      const ins = insumos.find((i) => i.id === r.insumoId)
      if (!ins || !ins.costoUnit) return null // sin costo de algún insumo no se puede calcular
      c += r.cantidad * ins.costoUnit
    }
    return c
  }
  const porProducto = new Map<string, { nombre: string; categoria: string; unidades: number; total: number; costo: number | null }>()
  for (const p of ventas)
    for (const it of p.items) {
      const clave = String(it.productoId ?? it.nombre)
      const prod = productos.find((x) => x.id === it.productoId)
      const r = porProducto.get(clave) ?? { nombre: it.nombre, categoria: prod?.categoria ?? 'Sin categoría', unidades: 0, total: 0, costo: costoDe(it.productoId) }
      porProducto.set(clave, { ...r, unidades: r.unidades + it.cantidad, total: r.total + it.cantidad * it.precioUnit })
    }
  const listaProductos = [...porProducto.values()].sort((a, b) => b.total - a.total)
  const conCosto = listaProductos.some((p) => p.costo != null)
  const sinVentas = productos.filter((p) => p.activo && !porProducto.has(String(p.id)))

  const porCategoria = agrupar(listaProductos, (p) => p.categoria, (p) => p.total)
  const porMetodo = agrupar(ventas, (p) => etiquetaPago(p.metodo, p.cuenta), (p) => p.total)

  // ── Fidelidad ──
  const conCliente = ventas.filter((p) => p.clienteId)
  const comprasPorCliente = new Map<number, number>()
  for (const p of conCliente) comprasPorCliente.set(p.clienteId!, (comprasPorCliente.get(p.clienteId!) ?? 0) + 1)
  const recurrentes = [...comprasPorCliente.values()].filter((n) => n >= 2).length
  const nuevos = clientes.filter((c) => {
    const d = diaLocal(c.creadoEn)
    return d >= desde && d <= hasta
  }).length
  const topClientes = [...comprasPorCliente.entries()]
    .map(([id, n]) => ({ cliente: clientes.find((c) => c.id === id), n, total: sumar(conCliente.filter((p) => p.clienteId === id)) }))
    .filter((x) => x.cliente)
    .sort((a, b) => b.total - a.total)
    .slice(0, 5)

  // ── Respuestas rápidas ──
  const porFecha = agrupar(ventas, (p) => diaLocal(p.fecha), (p) => p.total)
  const mejorDia = porFecha[0]
  const peorDia = porFecha[porFecha.length - 1]
  const mejorSemana = [...semana].sort((a, b) => b.promedio - a.promedio)[0]
  const horaPico = [...horas].sort((a, b) => b.pedidos - a.pedidos)[0]
  const estrella = [...listaProductos].sort((a, b) => b.unidades - a.unidades)[0]
  const menos = [...listaProductos].sort((a, b) => a.unidades - b.unidades)[0]
  const metodoTop = porMetodo[0]

  const respuestas: { pregunta: string; respuesta: string }[] = ventas.length
    ? [
        { pregunta: '¿Cuál fue mi mejor día?', respuesta: `${fechaLarga(mejorDia.clave)}: ${dinero(mejorDia.valor)}.` },
        { pregunta: '¿Y el más flojo?', respuesta: `${fechaLarga(peorDia.clave)}: ${dinero(peorDia.valor)}.` },
        {
          pregunta: '¿Qué día de la semana vendo más?',
          respuesta: `Los ${mejorSemana.nombre.toLowerCase()}: en promedio ${dinero(mejorSemana.promedio)} cada uno.`,
        },
        { pregunta: '¿A qué hora llegan más pedidos?', respuesta: `Entre ${horaPico.nombre}: ${horaPico.pedidos} pedidos.` },
        { pregunta: '¿Cuál es mi producto estrella?', respuesta: `${estrella.nombre}: ${cantidad(estrella.unidades)} unidades, ${dinero(estrella.total)}.` },
        {
          pregunta: '¿Qué se vende menos?',
          respuesta: sinVentas.length
            ? `${sinVentas.length} producto(s) no se vendieron nada, por ejemplo ${sinVentas[0].nombre}.`
            : `${menos.nombre}: solo ${cantidad(menos.unidades)} unidad(es).`,
        },
        {
          pregunta: '¿Cómo me pagan más?',
          respuesta: `${metodoTop.clave}: ${porcentaje(metodoTop.valor, total)} de lo vendido.`,
        },
      ]
    : []

  const exportar = () => {
    const filas = [
      ['Número', 'Fecha', 'Método de pago', 'Total', 'Productos', 'Cliente'],
      ...ventas.map((p) => [
        p.numero,
        fecha(p.fecha),
        etiquetaPago(p.metodo, p.cuenta),
        String(p.total),
        p.items.map((it) => `${it.cantidad} x ${it.nombre}`).join(' + '),
        clientes.find((c) => c.id === p.clienteId)?.nombre ?? '',
      ]),
    ]
    // Punto y coma y BOM: Excel en español lo abre en columnas y con tildes
    // Un texto que empieza con = + - @ (o tab/retorno) Excel lo ejecuta como fórmula: se le antepone '
    // (nombres de clientes vienen del QR público, sin cuenta)
    const celda = (c: string) => `"${(/^[=+\-@\t\r]/.test(c) ? `'${c}` : c).replace(/"/g, '""')}"`
    const csv = '﻿' + filas.map((f) => f.map(celda).join(';')).join('\r\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `ventas-${negocio.slug}-${desde}-a-${hasta}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <>
      <div className="barra">
        <label className="en-linea">
          Desde <input className="campo" type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setDesde(e.target.value)} />
        </label>
        <label className="en-linea">
          Hasta <input className="campo" type="date" value={hasta} min={desde} onChange={(e) => e.target.value && setHasta(e.target.value)} />
        </label>
        <span className="espacio" />
        <button className="boton" onClick={exportar} disabled={!ventas.length}>
          Descargar ventas (Excel)
        </button>
      </div>

      <div className="cards">
        <Cifra titulo="Vendido" valor={dinero(total)} actual={total} anterior={totalAntes} />
        <Cifra titulo="Pedidos" valor={cantidad(ventas.length)} actual={ventas.length} anterior={antes.length} />
        <Cifra titulo="Ticket promedio" valor={dinero(ticket)} actual={ticket} anterior={ticketAntes} />
        <div className="card">
          <div className="muted">Productos vendidos</div>
          <div className="value">{cantidad(unidades)}</div>
          <div className="muted pequeno">unidades</div>
        </div>
      </div>

      {ventas.length === 0 ? (
        <p className="panel muted">No hay ventas en este periodo.</p>
      ) : (
        <>
          <div className="panel">
            <h2 className="subtitulo">Respuestas rápidas</h2>
            <div className="respuestas">
              {respuestas.map((r) => (
                <div key={r.pregunta} className="respuesta">
                  <span className="muted pequeno">{r.pregunta}</span>
                  <strong>{r.respuesta}</strong>
                </div>
              ))}
            </div>
          </div>

          <PronosticoVentas />

          <div className="dos-columnas iguales">
            <Barras
              titulo="Ventas por día de la semana"
              nota="Promedio de cada día en el periodo"
              datos={semana.map((d) => ({ clave: d.corto, valor: d.promedio, detalle: `${d.nombre}: ${dinero(d.promedio)} en promedio · ${d.pedidos} pedidos en total` }))}
            />
            <Barras
              titulo="Pedidos por hora"
              nota="Cuántos pedidos entran en cada hora"
              datos={horas.map((h) => ({ clave: etiquetaCorta(h.h), valor: h.pedidos, detalle: `${h.nombre}: ${h.pedidos} pedidos · ${dinero(h.total)}` }))}
            />
          </div>

          <div className="dos-columnas iguales">
            <Reparto titulo="Por categoría" filas={porCategoria} total={total} />
            <Reparto titulo="Por método de pago" filas={porMetodo} total={total} />
          </div>

          <div className="panel tabla-envoltura">
            <h2 className="subtitulo con-margen">Productos</h2>
            {!conCosto && (
              <p className="muted pequeno con-margen">
                Para ver la ganancia de cada producto, pon el costo de los insumos en Inventario.
              </p>
            )}
            <table className="tabla">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Producto</th>
                  <th className="derecha">Unidades</th>
                  <th className="derecha">Vendido</th>
                  <th className="derecha">% del total</th>
                  {conCosto && <th className="derecha">Ganancia aprox.</th>}
                </tr>
              </thead>
              <tbody>
                {listaProductos.map((p, i) => (
                  <tr key={p.nombre + i}>
                    <td className="muted">{i + 1}</td>
                    <td>
                      {p.nombre} <span className="muted pequeno">{p.categoria}</span>
                    </td>
                    <td className="derecha">{cantidad(p.unidades)}</td>
                    <td className="derecha">{dinero(p.total)}</td>
                    <td className="derecha muted">{porcentaje(p.total, total)}</td>
                    {conCosto && (
                      <td className="derecha">{p.costo != null ? dinero(p.total - p.costo * p.unidades) : <span className="muted">—</span>}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {sinVentas.length > 0 && (
              <p className="muted pequeno con-margen">
                Sin ventas en el periodo: {sinVentas.map((p) => p.nombre).join(', ')}.
              </p>
            )}
          </div>

          <div className="panel">
            <h2 className="subtitulo">Clientes con tarjeta de fidelidad</h2>
            <div className="cards sin-margen">
              <div>
                <div className="muted pequeno">Ventas con cliente</div>
                <div className="value-mediano">
                  {conCliente.length} <span className="muted pequeno">({porcentaje(conCliente.length, ventas.length)})</span>
                </div>
              </div>
              <div>
                <div className="muted pequeno">Clientes nuevos</div>
                <div className="value-mediano">{nuevos}</div>
              </div>
              <div>
                <div className="muted pequeno">Volvieron a comprar</div>
                <div className="value-mediano">{recurrentes}</div>
              </div>
              <div>
                <div className="muted pequeno">Premios entregados (total)</div>
                <div className="value-mediano">{clientes.reduce((s, c) => s + c.canjes, 0)}</div>
              </div>
            </div>
            {topClientes.length > 0 ? (
              <>
                <h3 className="pequeno muted con-margen-arriba">Los que más compran</h3>
                {topClientes.map((x) => (
                  <div key={x.cliente!.id} className="linea-detalle">
                    <span>{x.cliente!.nombre}</span>
                    <span className="muted">
                      {x.n} compra(s) · {dinero(x.total)}
                    </span>
                  </div>
                ))}
              </>
            ) : (
              <p className="muted pequeno">
                Todavía no hay ventas con cliente en este periodo. Se cuentan cuando eligen al cliente en la caja o el cliente usa
                su código.
              </p>
            )}
          </div>
        </>
      )}
    </>
  )
}

function Cifra({ titulo, valor, actual, anterior }: { titulo: string; valor: string; actual: number; anterior: number }) {
  const cambio = anterior > 0 ? (actual - anterior) / anterior : null
  return (
    <div className="card">
      <div className="muted">{titulo}</div>
      <div className="value">{valor}</div>
      <div className="pequeno muted">
        {cambio == null ? (
          'Sin datos del periodo anterior'
        ) : (
          <>
            <span className={cambio >= 0 ? 'sube' : 'baja'}>
              {cambio >= 0 ? '▲' : '▼'} {Math.abs(Math.round(cambio * 100))}%
            </span>{' '}
            vs. periodo anterior
          </>
        )}
      </div>
    </div>
  )
}

// Barras verticales de una serie. Arriba se lee el detalle de la barra señalada (mouse, toque o teclado).
function Barras({ titulo, nota, datos }: { titulo: string; nota: string; datos: { clave: string; valor: number; detalle: string }[] }) {
  const max = Math.max(1, ...datos.map((d) => d.valor))
  const mayor = datos.findIndex((d) => d.valor === max)
  const [activa, setActiva] = useState<number | null>(null)
  const leyenda = activa != null ? datos[activa].detalle : `Mayor: ${datos[mayor]?.detalle ?? '—'}`
  return (
    <div className="panel">
      <h2 className="subtitulo">{titulo}</h2>
      <p className="muted pequeno lectura" aria-live="polite">
        {leyenda}
      </p>
      <div className="grafico" role="list" aria-label={`${titulo}. ${nota}`}>
        {datos.map((d, i) => (
          <div
            key={d.clave}
            role="listitem"
            tabIndex={0}
            aria-label={d.detalle}
            className={`columna ${activa === i ? 'activa' : ''}`}
            onMouseEnter={() => setActiva(i)}
            onMouseLeave={() => setActiva(null)}
            onFocus={() => setActiva(i)}
            onBlur={() => setActiva(null)}
            onClick={() => setActiva(i)}
          >
            <div className="pista">
              <div className="relleno" style={{ height: `${Math.max(2, (d.valor / max) * 100)}%` }} />
            </div>
            <span className="eje">{d.clave}</span>
          </div>
        ))}
      </div>
      <p className="muted pequeno">{nota}</p>
    </div>
  )
}

// Reparto en barras horizontales con porcentaje y valor escritos (se lee sin depender del color).
function Reparto({ titulo, filas, total }: { titulo: string; filas: { clave: string; valor: number }[]; total: number }) {
  const max = Math.max(1, ...filas.map((f) => f.valor))
  return (
    <div className="panel">
      <h2 className="subtitulo">{titulo}</h2>
      <div className="reparto">
        {filas.map((f) => (
          <div key={f.clave} className="fila-reparto">
            <div className="fila-reparto-texto">
              <span>{f.clave}</span>
              <span className="muted">
                {porcentaje(f.valor, total)} · {dinero(f.valor)}
              </span>
            </div>
            <div className="pista-horizontal">
              <div className="relleno" style={{ width: `${(f.valor / max) * 100}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function agrupar<T>(lista: T[], clave: (x: T) => string, valor: (x: T) => number) {
  const m = new Map<string, number>()
  for (const x of lista) m.set(clave(x), (m.get(clave(x)) ?? 0) + valor(x))
  return [...m.entries()].map(([clave, valor]) => ({ clave, valor })).sort((a, b) => b.valor - a.valor)
}

const porcentaje = (parte: number, todo: number) => (todo ? `${Math.round((parte / todo) * 100)}%` : '0%')

function etiquetaHora(h: number) {
  const f = (x: number) => `${x % 12 === 0 ? 12 : x % 12} ${x < 12 ? 'a. m.' : 'p. m.'}`
  return `${f(h)} y ${f((h + 1) % 24)}`
}
const etiquetaCorta = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`
