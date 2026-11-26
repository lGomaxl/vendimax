// Inteligencia sencilla para el celular del dueño (diapositiva 05 de la presentación):
// las semanas del mes elegido arriba, en un carrusel que se arrastra con el dedo (como los horarios de Google Maps),
// la tarjeta del combo más fuerte, el cuadro de predicción de la web y, arriba del todo, el botón al asistente.
// La web sigue usando paginas/Inteligencia.tsx completa; aquí solo se leen los mismos datos.
import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../data/nube'
import { useDatos, useNegocio, useNube, usePunto, usePuntos } from '../data/store'
import { parseReport, type Report } from './PronosticoPiloto'
import AgenteInteligencia from './AgenteInteligencia'
import PronosticoPiloto from './PronosticoPiloto'

const DIAS_LARGOS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

function diaZona(fecha: string | Date, zona: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(fecha))
}

// Sin anulados, pendientes ni estimados. Las ventas cargadas de Restrepo SÍ cuentan (decisión del usuario del
// 2026-11-23: cuentan en todos los reportes); la web (HoraCaliente) las sigue sacando de sus histogramas
function usePedidosPorFecha(puntoElegido: number | null) {
  const { pedidos } = useDatos()
  const negocio = useNegocio()
  const punto = usePunto()
  const zona = negocio?.zona || 'America/Mexico_City'
  return useMemo(() => {
    const porFecha = new Map<string, number>()
    for (const p of pedidos) {
      if ((punto != null && p.puntoId !== punto) || (puntoElegido != null && p.puntoId !== puntoElegido)) continue
      if (p.estado === 'anulado' || p.estado === 'pendiente' || p.origen === 'estimado') continue
      if (!Number.isFinite(Date.parse(p.fecha))) continue
      const dia = diaZona(p.fecha, zona)
      porFecha.set(dia, (porFecha.get(dia) ?? 0) + 1)
    }
    return { porFecha, hoy: diaZona(new Date(), zona) }
  }, [pedidos, punto, puntoElegido, negocio?.id, zona])
}

const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

// Fecha "AAAA-MM-DD" ± días
function sumarDias(fecha: string, n: number) {
  const d = new Date(fecha + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
// Lunes de la semana de esa fecha
function lunesDe(fecha: string) {
  const dia = new Date(fecha + 'T12:00:00Z').getUTCDay()
  return sumarDias(fecha, -((dia + 6) % 7))
}
const fechaCorta = (f: string) => Number(f.slice(8)) + ' ' + MESES[Number(f.slice(5, 7)) - 1].slice(0, 3)
const nombreMes = (mes: string) => { const n = MESES[Number(mes.slice(5)) - 1]; return n[0].toUpperCase() + n.slice(1) + ' ' + mes.slice(0, 4) }
function siguienteMes(mes: string) {
  const [a, m] = mes.split('-').map(Number)
  return new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 7)
}

// Arriba se elige el mes; la gráfica muestra sus semanas (lunes a domingo) en un carrusel que se
// arrastra con el dedo, como los horarios de Google Maps. Los días de otro mes salen tenues.
function GraficaSemanas({ puntoElegido, mes, setMes, meses }: {
  puntoElegido: number | null; mes: string; setMes: (m: string) => void; meses: string[]
}) {
  const { porFecha, hoy } = usePedidosPorFecha(puntoElegido)
  const semanas = useMemo(() => {
    const ultimoDia = sumarDias(siguienteMes(mes) + '-01', -1)
    const lista: { lunes: string; dias: { fecha: string; semana: number; cantidad: number; apagado: boolean }[] }[] = []
    for (let l = lunesDe(mes + '-01'); l <= ultimoDia; l = sumarDias(l, 7))
      lista.push({ lunes: l, dias: Array.from({ length: 7 }, (_, i) => {
        const fecha = sumarDias(l, i)
        return { fecha, semana: (i + 1) % 7, cantidad: porFecha.get(fecha) ?? 0, apagado: fecha.slice(0, 7) !== mes || fecha > hoy }
      }) })
    // Una semana es del mes si tiene la mayoría de sus días en él (4 o más): así el mes tiene 4 o 5 semanas
    // y los días sueltos de las puntas salen en el mes vecino
    return lista.filter(s => s.dias.filter(d => d.fecha.slice(0, 7) === mes).length >= 4)
  }, [mes, porFecha, hoy])
  // Abre en la semana de hoy si es este mes; si no, en la última semana del mes
  const inicial = Math.max(0, semanas.findIndex(s => s.dias.some(d => d.fecha === hoy)))
  const paginaInicial = semanas.some(s => s.dias.some(d => d.fecha === hoy)) ? inicial : semanas.length - 1
  const [pagina, setPagina] = useState(paginaInicial)
  const [elegido, setElegido] = useState<string | null>(null)
  const carril = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const c = carril.current
    setPagina(paginaInicial)
    setElegido(null)
    if (c) c.scrollLeft = paginaInicial * c.clientWidth
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes])

  function alDesplazar() {
    const c = carril.current
    if (!c) return
    const i = Math.min(semanas.length - 1, Math.max(0, Math.round(c.scrollLeft / c.clientWidth)))
    if (i !== pagina) { setPagina(i); setElegido(null) }
  }

  // En el celular el dedo mueve el carril solo (scroll nativo). Con el mouse se arrastra a mano
  // y al soltar se acomoda en la semana más cercana.
  const arrastre = useRef<{ x: number; inicio: number; movio: boolean } | null>(null)
  const evitarClic = useRef(false)
  const [, refrescar] = useState(0)
  function empezar(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse' || !carril.current) return
    arrastre.current = { x: e.clientX, inicio: carril.current.scrollLeft, movio: false }
    refrescar(n => n + 1)
  }
  function mover(e: React.PointerEvent<HTMLDivElement>) {
    const a = arrastre.current, c = carril.current
    if (!a || !c) return
    const dx = e.clientX - a.x
    if (Math.abs(dx) > 4 && !a.movio) { a.movio = true; c.setPointerCapture(e.pointerId) }
    c.scrollLeft = a.inicio - dx
  }
  function soltar() {
    const a = arrastre.current, c = carril.current
    arrastre.current = null
    refrescar(n => n + 1)
    if (!a || !c) return
    const i = Math.round(c.scrollLeft / c.clientWidth)
    c.scrollTo({ left: i * c.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    if (a.movio) evitarClic.current = true
  }

  const actual = semanas[Math.min(pagina, semanas.length - 1)]
  const delMes = actual.dias
  const totalSemana = delMes.reduce((t, d) => t + d.cantidad, 0)
  const mejor = [...delMes].sort((a, b) => b.cantidad - a.cantidad)[0]
  const marcada = actual.dias.find(d => d.fecha === elegido)
    ?? actual.dias.find(d => d.fecha === hoy) ?? mejor
  const totalMes = [...porFecha].reduce((t, [f, n]) => f.slice(0, 7) === mes ? t + n : t, 0)
  const desde = delMes[0].fecha, hasta = delMes[delMes.length - 1].fecha

  return <section className="im-tarjeta" aria-labelledby="im-semana">
    <div className="im-cabeza">
      <label className="im-mes">
        <span className="sr-only">Mes</span>
        <select value={mes} onChange={e => setMes(e.target.value)}>
          {meses.map(m => <option key={m} value={m}>{nombreMes(m)}</option>)}
        </select>
      </label>
      <span className="im-total-mes">{totalMes} {totalMes === 1 ? 'pedido' : 'pedidos'}</span>
    </div>
    <h2 id="im-semana" className="im-titulo-semana">Semana {pagina + 1} · {desde.slice(5, 7) === hasta.slice(5, 7) ? Number(desde.slice(8)) : fechaCorta(desde)} al {fechaCorta(hasta)}</h2>
    <p className="im-lectura" aria-live="polite">
      <span>{DIAS_LARGOS[marcada.semana]} {fechaCorta(marcada.fecha)}</span>
      <strong>{marcada.cantidad} {marcada.cantidad === 1 ? 'pedido' : 'pedidos'}</strong>
    </p>
    <div className={'im-carril' + (arrastre.current ? ' arrastrando' : '')} ref={carril} onScroll={alDesplazar}
      onPointerDown={empezar} onPointerMove={mover} onPointerUp={soltar} onPointerCancel={soltar}
      aria-label="Desliza para ver las otras semanas del mes">
      {semanas.map(s => {
        const max = Math.max(1, ...s.dias.map(d => d.cantidad))
        return <ol className="im-barras im-pagina" key={s.lunes}>
          {s.dias.map(d => <li key={d.fecha}>
            <button type="button" className="im-barra-boton"
              onClick={() => { if (evitarClic.current) { evitarClic.current = false; return } setElegido(d.fecha) }}
              aria-label={DIAS_LARGOS[d.semana] + ' ' + fechaCorta(d.fecha) + ': ' + d.cantidad + ' pedidos'}>
              <span className="im-barra-pista">
                <span className={'im-barra' + (d.fecha === marcada.fecha ? ' fuerte' : '') + (d.apagado ? ' futuro' : '')}
                  style={{ height: d.cantidad ? Math.max(6, 100 * d.cantidad / max) + '%' : '3px' }} />
              </span>
              <span className={'im-barra-dia' + (d.fecha === hoy ? ' hoy' : '')}>{DIAS_CORTOS[d.semana]} {Number(d.fecha.slice(8))}</span>
            </button>
          </li>)}
        </ol>
      })}
    </div>
    <div className="im-puntitos" aria-hidden="true">
      {semanas.map((s, i) => <span key={s.lunes} className={i === pagina ? 'activo' : ''} />)}
    </div>
    <p className="im-dato">
      {totalSemana && mejor ? <>{totalSemana} {totalSemana === 1 ? 'pedido' : 'pedidos'} esta semana. El mejor día fue el <strong>{DIAS_LARGOS[mejor.semana]}</strong> con {mejor.cantidad}.</>
        : 'Sin ventas registradas esta semana.'}
    </p>
  </section>
}

// Mes elegido arriba: lo comparten la gráfica de semanas, la hora feliz y el top de productos
function DelPunto({ puntoElegido }: { puntoElegido: number | null }) {
  const { porFecha, hoy } = usePedidosPorFecha(puntoElegido)
  // Solo los meses que tienen ventas, el más reciente primero
  const meses = useMemo(() => [...new Set([...porFecha.keys()].map(f => f.slice(0, 7)))].sort().reverse(), [porFecha])
  const [mes, setMes] = useState(() => meses.includes(hoy.slice(0, 7)) ? hoy.slice(0, 7) : meses[0] ?? hoy.slice(0, 7))
  const datos = useDelMes(puntoElegido, mes)
  return <>
    <GraficaSemanas puntoElegido={puntoElegido} mes={mes} setMes={setMes} meses={meses} />
    <HoraFeliz datos={datos} mes={mes} />
    <TopProductos datos={datos} mes={mes} />
  </>
}

function horaZona(fecha: string, zona: string): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: zona, hour: '2-digit', hourCycle: 'h23' }).format(new Date(fecha)))
}

// Pedidos por hora y productos vendidos en el mes (mismos filtros que la gráfica de semanas).
// Las ventas importadas de Tiendana (Quintas) tienen el día pero no la hora: no entran al histograma por hora.
function useDelMes(puntoElegido: number | null, mes: string) {
  const { pedidos, productos } = useDatos()
  const negocio = useNegocio()
  const punto = usePunto()
  const zona = negocio?.zona || 'America/Mexico_City'
  return useMemo(() => {
    const porHora = Array.from({ length: 24 }, () => 0)
    const vendidos = new Map<string, number>()
    let sinHora = 0
    for (const p of pedidos) {
      if ((punto != null && p.puntoId !== punto) || (puntoElegido != null && p.puntoId !== puntoElegido)) continue
      if (p.estado === 'anulado' || p.estado === 'pendiente' || p.origen === 'estimado') continue
      if (!Number.isFinite(Date.parse(p.fecha)) || diaZona(p.fecha, zona).slice(0, 7) !== mes) continue
      if (p.origen === 'tiendana') sinHora++
      else porHora[horaZona(p.fecha, zona)]++
      for (const it of p.items) {
        const nombre = productos.find(x => x.id === it.productoId)?.nombre ?? it.nombre
        vendidos.set(nombre, (vendidos.get(nombre) ?? 0) + it.cantidad)
      }
    }
    const top = [...vendidos].map(([nombre, unidades]) => ({ nombre, unidades }))
      .sort((a, b) => b.unidades - a.unidades).slice(0, 5)
    return { porHora, sinHora, top }
  }, [pedidos, productos, punto, puntoElegido, mes, zona])
}

const hora12 = (h: number) => (h % 12 || 12) + (h < 12 ? ' a. m.' : ' p. m.')

// Histograma por hora como en la web: la hora feliz (más pedidos) en naranja y la hora fría en azul
function HoraFeliz({ datos, mes }: { datos: ReturnType<typeof useDelMes>; mes: string }) {
  const { porHora, sinHora } = datos
  const [elegida, setElegida] = useState<number | null>(null)
  useEffect(() => setElegida(null), [mes])
  const conVentas = porHora.flatMap((n, h) => (n ? [h] : []))
  const total = porHora.reduce((t, n) => t + n, 0)
  if (!conVentas.length) return <section className="im-tarjeta" aria-labelledby="im-horas">
    <h2 id="im-horas">Hora feliz y hora fría</h2>
    <p className="im-vacio">{sinHora ? 'Las ventas de este mes se importaron sin la hora exacta, así que no se puede saber a qué hora se vende más.' : 'Sin ventas con hora registrada en este mes.'}</p>
  </section>
  const feliz = conVentas.reduce((a, h) => (porHora[h] > porHora[a] ? h : a))
  const fria = conVentas.reduce((a, h) => (porHora[h] < porHora[a] ? h : a))
  const desde = Math.max(0, conVentas[0] - 1), hasta = Math.min(23, conVentas[conVentas.length - 1] + 1)
  const max = Math.max(1, ...porHora)
  const marcada = elegida ?? feliz
  return <section className="im-tarjeta" aria-labelledby="im-horas">
    <h2 id="im-horas">Hora feliz y hora fría <small>· {total} {total === 1 ? 'pedido' : 'pedidos'} del mes</small></h2>
    <p className="im-lectura" aria-live="polite">
      <span>{hora12(marcada)} a {hora12((marcada + 1) % 24)}</span>
      <strong>{porHora[marcada]} {porHora[marcada] === 1 ? 'pedido' : 'pedidos'}</strong>
    </p>
    <ol className="vm-histogram vm-histogram-hour im-horas" aria-label="Pedidos por hora del mes">
      {porHora.slice(desde, hasta + 1).map((n, i) => {
        const h = desde + i
        return <li key={h}>
          <button type="button" className="im-hora-boton" onClick={() => setElegida(h)}
            aria-label={n + ' pedidos de ' + hora12(h) + ' a ' + hora12((h + 1) % 24)}>
            <div className="vm-histogram-track"><span
              className={(h === feliz ? 'feliz' : h === fria ? 'fria' : '') + (h === marcada ? ' marcada' : '')}
              style={{ height: n ? Math.max(5, (100 * n) / max) + '%' : '0%' }} /></div>
            <span className="vm-histogram-label">{h}h</span>
          </button>
        </li>
      })}
    </ol>
    <div className="im-horas-ideas">
      <p><span className="im-punto feliz" aria-hidden="true" /><strong>Hora feliz: {hora12(feliz)}</strong> Ten personal e insumos listos antes.</p>
      {fria !== feliz && <p><span className="im-punto fria" aria-hidden="true" /><strong>Hora fría: {hora12(fria)}</strong> Buen momento para probar una promoción.</p>}
    </div>
    {sinHora > 0 && <p className="muted pequeno">{sinHora} pedidos importados de Tiendana no tienen hora y no se cuentan aquí.</p>}
  </section>
}

function TopProductos({ datos }: { datos: ReturnType<typeof useDelMes>; mes: string }) {
  const { top } = datos
  return <section className="im-tarjeta" aria-labelledby="im-top">
    <h2 id="im-top">Top productos <small>· del mes</small></h2>
    {top.length === 0 ? <p className="im-vacio">Sin ventas en este mes.</p>
      : <ol className="vm-historical-products-list im-top">
        {top.map((it, i) => <li key={it.nombre}>
          <span className="vm-historical-product-rank">{i + 1}</span>
          <span className="vm-historical-product-name">{it.nombre}</span>
          <div className="vm-intel-progress" aria-hidden="true"><span style={{ width: (100 * it.unidades) / Math.max(1, top[0].unidades) + '%' }} /></div>
          <strong>{it.unidades} unid.</strong>
        </li>)}
      </ol>}
  </section>
}

// El combo más fuerte sale del informe diario (FP-Growth del equipo); aquí solo se lee
function useCombo(negocioId: number | undefined, puntoId: number | null, habilitado: boolean) {
  const [estado, setEstado] = useState<{ cargando: boolean; reporte: Report | null }>({ cargando: true, reporte: null })
  useEffect(() => {
    if (!habilitado || negocioId == null || puntoId == null) { setEstado({ cargando: false, reporte: null }); return }
    let vivo = true
    setEstado({ cargando: true, reporte: null })
    supabase.from('intelligence_snapshot').select('reporte')
      .eq('negocio_id', negocioId).eq('punto_id', puntoId).maybeSingle()
      .then(({ data, error }) => {
        if (!vivo) return
        try {
          const reporte = !error && data ? parseReport(JSON.stringify(data.reporte), negocioId, [puntoId]) : null
          setEstado({ cargando: false, reporte })
        } catch {
          setEstado({ cargando: false, reporte: null })
        }
      })
    return () => { vivo = false }
  }, [negocioId, puntoId, habilitado])
  return estado
}

export default function InteligenciaMovil() {
  const negocio = useNegocio(), nube = useNube(), punto = usePunto(), puntos = usePuntos()
  const [eleccion, setEleccion] = useState<number | null>(null)
  const [chat, setChat] = useState(false)

  const fijo = negocio ? nube.puntosFijos[negocio.id] : null
  const idsPiloto = negocio?.id === 1 ? [1, 5] : negocio?.id === 12 ? [11] : negocio?.id === 19 ? [18] : null
  const visibles = puntos.filter(p => p.activo
    && (punto == null || p.id === punto)
    && (fijo == null || p.id === fijo)
    && (idsPiloto == null || idsPiloto.includes(p.id)))
  const elegida = visibles.find(p => p.id === eleccion)?.id ?? visibles[0]?.id ?? null

  const conInforme = idsPiloto != null && nube.estado === 'listo' && !nube.anonima && !!nube.correo
  const { cargando, reporte } = useCombo(negocio?.id, elegida, conInforme)

  if (chat) return <AgenteInteligencia puntoElegido={elegida} abierto
    onAbrir={() => setChat(true)} onCerrar={() => { setChat(false); window.scrollTo(0, 0) }} />

  const regla = reporte && !reporte.research_only ? reporte.associations.rules[0] : undefined

  return <div className="im">
    {conInforme && <button type="button" className="im-preguntar" onClick={() => setChat(true)}>
      <span className="im-preguntar-icono" aria-hidden="true">✦</span>
      <span>Pregúntale a VendiMax<small>¿Qué se vende junto? ¿Qué día vendo más?</small></span>
    </button>}
    {visibles.length > 1 && <div className="im-puntos" role="group" aria-label="Sucursal">
      {visibles.map(p => <button key={p.id} type="button" className={'vm-segment ' + (elegida === p.id ? 'activo' : '')}
        aria-pressed={elegida === p.id} onClick={() => setEleccion(p.id)}>{p.nombre}</button>)}
    </div>}

    <DelPunto key={elegida ?? 0} puntoElegido={elegida} />

    {conInforme && <section className="im-tarjeta im-combo" aria-labelledby="im-combo">
      <h2 id="im-combo">Combos <small>· todo tu historial</small></h2>
      {cargando ? <p className="im-vacio">Buscando qué se vende junto…</p>
        : regla ? <>
          <p className="im-combo-par">{regla.from_name} + {regla.to_name}</p>
          <p className="im-combo-veces">{regla.count} pedidos juntos de {reporte!.associations.baskets} analizados</p>
          <p className="im-dato">Prueba un combo con estos dos.</p>
        </> : <p className="im-vacio">{reporte?.research_only
          ? 'Las ventas de esta sede se cargaron a partir de totales, así que no se calculan combos. Aparecerán con las ventas nuevas.'
          : 'Todavía no hay suficientes pedidos para encontrar productos que se compren juntos.'}</p>}
    </section>}

    {/* El mismo cuadro de Inteligencia de la web: muestra el informe del modelo del equipo, no lo calcula */}
    {conInforme && <div className="im-pronostico"><PronosticoPiloto puntoElegido={elegida} /></div>}

  </div>
}
