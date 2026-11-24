// Actividad histórica: usa fechas observadas. Nunca presenta horas importadas o reconstruidas como exactas.
import { useMemo, useState } from 'react'
import { useDatos, useNegocio, usePunto } from '../data/store'
import { dinero } from '../formato'

const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
type Periodo = 28 | 90 | 'todo'
const PERIODOS: { valor: Periodo; nombre: string }[] = [
  { valor: 28, nombre: '4 semanas' },
  { valor: 90, nombre: '3 meses' },
  { valor: 'todo', nombre: 'Todo el historial' },
]

function diaZona(fecha: string, zona: string): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(fecha))
  const leer = (tipo: string) => partes.find(x => x.type === tipo)?.value ?? ''
  return leer('year') + '-' + leer('month') + '-' + leer('day')
}

function horaZona(fecha: string, zona: string): number {
  return Number(new Intl.DateTimeFormat('en-US', {
    timeZone: zona, hour: '2-digit', hourCycle: 'h23',
  }).format(new Date(fecha)))
}

export default function HoraCaliente({ puntoElegido }: { puntoElegido?: number | null }) {
  const { pedidos, productos } = useDatos()
  const negocio = useNegocio()
  const punto = usePunto()
  const [periodo, setPeriodo] = useState<Periodo>('todo')
  const zona = negocio?.zona || 'America/Mexico_City'

  const historial = useMemo(() => {
    const desde = periodo === 'todo' ? -Infinity : Date.now() - periodo * 86400000
    const porDia = new Map<string, { cantidad: number; ingresos: number }>()
    const porHora = new Map<number, number>()
    const productosVendidos = new Map<string, { unidades: number; ingresos: number }>()
    let total = 0, exactos = 0, horasAproximadas = 0, excluidos = 0, ingresos = 0
    for (const pedido of pedidos) {
      if ((punto != null && pedido.puntoId !== punto) || (puntoElegido != null && pedido.puntoId !== puntoElegido)) continue
      if (pedido.estado === 'anulado' || pedido.estado === 'pendiente' || pedido.origen === 'estimado') continue
      const fecha = Date.parse(pedido.fecha)
      if (!Number.isFinite(fecha) || fecha < desde) continue
      // Restrepo contiene una carga reconstruida; no sirve para medir distribución por fechas u horas.
      if (negocio?.id === 1 && pedido.puntoId === 5 && pedido.origen === 'cargada') {
        excluidos++
        continue
      }
      const fechaDia = diaZona(pedido.fecha, zona)
      const previo = porDia.get(fechaDia) ?? { cantidad: 0, ingresos: 0 }
      previo.cantidad++
      previo.ingresos += pedido.total
      porDia.set(fechaDia, previo)
      total++
      ingresos += pedido.total
      for (const item of pedido.items) {
        const nombre = productos.find(p => p.id === item.productoId)?.nombre ?? item.nombre
        const anterior = productosVendidos.get(nombre) ?? { unidades: 0, ingresos: 0 }
        anterior.unidades += item.cantidad
        anterior.ingresos += item.precioUnit * item.cantidad
        productosVendidos.set(nombre, anterior)
      }
      // Tiendana conserva el día del pedido, pero no su hora exacta.
      if (negocio?.id === 1 && pedido.puntoId === 1 && pedido.origen === 'tiendana') {
        horasAproximadas++
      } else {
        const hora = horaZona(pedido.fecha, zona)
        porHora.set(hora, (porHora.get(hora) ?? 0) + 1)
        exactos++
      }
    }
    const valoresDia = Array.from({ length: 7 }, (_, i) => {
      const dia = (i + 1) % 7 // Lunes a domingo
      let cantidad = 0, dias = 0
      for (const [fecha, valor] of porDia) {
        if (new Date(fecha + 'T12:00:00Z').getUTCDay() === dia) {
          cantidad += valor.cantidad
          dias++
        }
      }
      return { dia, cantidad, dias, promedio: dias ? cantidad / dias : 0 }
    })
    const valoresHora = Array.from({ length: 24 }, (_, hora) => ({
      hora, cantidad: porHora.get(hora) ?? 0,
    }))
    const diaMayor = [...valoresDia].filter(d => d.dias > 0).sort((a, b) => b.promedio - a.promedio)[0]
    const horaMayor = [...valoresHora].filter(h => h.cantidad > 0).sort((a, b) => b.cantidad - a.cantidad)[0]
    const horaMenor = [...valoresHora].filter(h => h.cantidad > 0).sort((a, b) => a.cantidad - b.cantidad)[0]
    const topProductos = [...productosVendidos.entries()].map(([nombre, datos]) =>
      ({ nombre, ...datos })).sort((a, b) => b.unidades - a.unidades).slice(0, 5)
    return {
      topProductos, horaMenor, total, ingresos, dias: porDia.size, exactos, horasAproximadas, excluidos,
      valoresDia, valoresHora, diaMayor, horaMayor,
    }
  }, [pedidos, productos, punto, puntoElegido, negocio?.id, periodo, zona])

  const maxDia = Math.max(1, ...historial.valoresDia.map(d => d.promedio))
  const maxHora = Math.max(1, ...historial.valoresHora.map(h => h.cantidad))
  const horasVisibles = historial.valoresHora.filter(h => h.cantidad > 0)
  const inicio = horasVisibles.length ? Math.max(0, horasVisibles[0].hora - 1) : 0
  const fin = horasVisibles.length ? Math.min(23, horasVisibles[horasVisibles.length - 1].hora + 1) : 23

  return <section className="panel vm-history" aria-labelledby="vm-history-title">
    <div className="vm-section-heading">
      <div>
        <span className="vm-intel-eyebrow">02 / Comportamiento de ventas</span>
        <h2 id="vm-history-title">Actividad histórica</h2>
        <p className="muted">Pedidos registrados, no predicciones. Los días sin registros no se consideran días con cero ventas.</p>
      </div>
      <div className="vm-periodos" role="group" aria-label="Periodo de actividad">
        {PERIODOS.map(op => <button type="button" key={op.nombre}
          className={'vm-segment ' + (periodo === op.valor ? 'activo' : '')}
          aria-pressed={periodo === op.valor} onClick={() => setPeriodo(op.valor)}>{op.nombre}</button>)}
      </div>
    </div>
    <div className="vm-history-kpis">
      <article><span>Pedidos registrados</span><strong>{historial.total.toLocaleString('es-MX')}</strong></article>
      <article><span>Días con ventas</span><strong>{historial.dias.toLocaleString('es-MX')}</strong></article>
      <article><span>Ingresos del periodo</span><strong className="vm-amount">{dinero(historial.ingresos, negocio?.pais)}</strong></article>
    </div>
    {historial.total === 0 ? <div className="vm-empty-graph">
      No hay pedidos verificables en este periodo. Prueba «Todo el historial» o registra nuevas ventas.
    </div> : <>
      <div className="vm-history-chart-title">
        <div><h3>Demanda por día de la semana</h3><p className="muted pequeno">Promedio de pedidos por día con ventas registradas</p></div>
        {historial.diaMayor && <p className="vm-history-peak"><strong>{DIAS[historial.diaMayor.dia]}</strong> es el día con mayor promedio en la muestra</p>}
      </div>
      <ol className="vm-histogram" aria-label="Histograma de demanda por día de la semana">
        {historial.valoresDia.map(d => <li key={d.dia}
          aria-label={DIAS[d.dia] + ': ' + (d.dias ? d.promedio.toFixed(1) + ' pedidos por día, ' + d.dias + ' días observados' : 'sin días observados')}
          title={d.dias ? d.cantidad + ' pedidos en ' + d.dias + ' días observados' : 'Sin registros'}>
          <span className="vm-histogram-value">{d.dias ? d.promedio.toFixed(1) : '—'}</span>
          <div className="vm-histogram-track"><span className={historial.diaMayor?.dia === d.dia ? 'pico' : ''}
            style={{ height: d.dias ? Math.max(5, 100 * d.promedio / maxDia) + '%' : '0%' }} /></div>
          <span className="vm-histogram-label">{DIAS[d.dia]}</span>
        </li>)}
      </ol>
    </>}
    <div className="vm-hourly-section">
      <div className="vm-history-chart-title">
        <div><h3>Demanda por hora</h3><p className="muted pequeno">Sólo pedidos cuya hora de venta es verificable.</p></div>
        {historial.horaMayor && <p className="vm-history-peak">Hora más activa: <strong>{historial.horaMayor.hora}:00</strong></p>}
      </div>
      {historial.exactos ? <ol className="vm-histogram vm-histogram-hour" aria-label="Histograma de pedidos por hora">
        {historial.valoresHora.filter(h => h.hora >= inicio && h.hora <= fin).map(h =>
          <li key={h.hora} title={h.cantidad + ' pedidos a las ' + h.hora + ':00'} aria-label={h.cantidad + ' pedidos a las ' + h.hora + ':00'}>
            <span className="vm-histogram-value">{h.cantidad || ''}</span>
            <div className="vm-histogram-track"><span className={historial.horaMayor?.hora === h.hora ? 'pico' : ''}
              style={{ height: h.cantidad ? Math.max(5, 100 * h.cantidad / maxHora) + '%' : '0%' }} /></div>
            <span className="vm-histogram-label">{h.hora}h</span>
          </li>)}
      </ol> : <p className="vm-hourly-empty">Todavía no hay horarios exactos para identificar las horas de mayor demanda. El gráfico por día sí utiliza las fechas disponibles.</p>}
      {(historial.horasAproximadas > 0 || historial.excluidos > 0) && <p className="muted pequeno vm-provenance">
        {historial.horasAproximadas > 0 && (historial.horasAproximadas + ' pedidos importados de Tiendana se incluyen por día, pero no por hora. ')}
        {historial.excluidos > 0 && (historial.excluidos + ' tickets reconstruidos de Restrepo se excluyen de los histogramas por su procedencia.')}
      </p>}
      {historial.exactos >= 4 && historial.horaMayor && historial.horaMenor && <div className="vm-intel-hour-ideas">
        <article>
          <span className="vm-intel-eyebrow">Hora de mayor movimiento</span>
          <strong>{historial.horaMayor.hora}:00 – {historial.horaMayor.hora + 1}:00</strong>
          <p>Prepara personal y existencias antes de esta franja. Es un patrón observado, no un pronóstico.</p>
        </article>
        <article>
          <span className="vm-intel-eyebrow">Horario con menor movimiento registrado</span>
          <strong>{historial.horaMenor.hora}:00 – {historial.horaMenor.hora + 1}:00</strong>
          <p>Una promoción de prueba podría ayudar, pero primero compara días y evalúa el resultado.</p>
        </article>
      </div>}
    </div>
    {historial.topProductos.length > 0 && <div className="vm-historical-products">
      <div className="vm-history-chart-title">
        <div><h3>Productos más vendidos en este periodo</h3>
          <p className="muted pequeno">Unidades registradas, sin usar tickets reconstruidos.</p></div>
      </div>
      <ol className="vm-historical-products-list">
        {historial.topProductos.map((item, index) => <li key={item.nombre}>
          <span className="vm-historical-product-rank">{index + 1}</span>
          <span className="vm-historical-product-name">{item.nombre}</span>
          <div className="vm-intel-progress" aria-hidden="true"><span style={{width: (100 * item.unidades / Math.max(1, historial.topProductos[0].unidades)) + '%'}} /></div>
          <strong>{item.unidades} unid.</strong>
        </li>)}
      </ol>
    </div>}
  </section>
}
