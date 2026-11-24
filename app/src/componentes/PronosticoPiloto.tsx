// Consulta automática de snapshots agregados; RLS de Supabase es la autoridad.
import { useEffect, useState } from 'react'
import { supabase } from '../data/nube'
import { useNegocio, useNube, usePunto, usePuntos } from '../data/store'
import { SUPABASE_URL } from '../data/conexion'
import { diaOperativo, snapshotVigente } from '../data/forecastVisibility'
import { cantidad, unidadCorta } from '../formato'

type Estimate = { status: string; method: string | null; observed_days: number;
  sample_days: number; mae: number | null; folds: number;
  values: { day: string; expected: number }[] }
type Sku = Estimate & { id: number; name: string; historical_daily: number }
type Ingredient = { id: number; name: string; unit: string; daily: number;
  stock: number | null; minimum: number | null; lead_days: number | null;
  shelf_life_days: number | null; gap: number | null; note: string }
type Rule = { from_id: number; to_id: number; from_name: string; to_name: string;
  count: number; support: number; confidence: number; lift: number }
type Association = { status: string; baskets: number; min_count: number;
  min_support: number; min_confidence: number; min_lift: number; rules: Rule[] }
type Summary = { source: 'reglas' | 'gemini_priorizacion' | 'reglas_respaldo'; facts: string[]; telegram_preview: string }
type Report = { schema: string; research_only: boolean; project_host: string; negocio_id: number; punto_id: number;
  generated_at: string; local_day: string; last_day: string | null; observed_days: number;
  historical_sample_days: number; historical_sample_start: string | null;
  historical_sample_end: string | null; historical_orders_daily: number | null;
  tickets: Estimate; skus: Sku[]; ingredients: Ingredient[]; scenario_status: string;
  coverage_days: number; disclaimer: string; associations: Association; summary: Summary }

const validNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
const optionalNumber = (v: unknown) => v === null || validNumber(v)
const validDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v))
const shortText = (v: unknown): v is string => typeof v === 'string' && v.length <= 1200
function estimateValid(e: Estimate) {
  return e && shortText(e.status) && (e.method === null || ['media7','prophet'].includes(e.method))
    && validNumber(e.observed_days) && validNumber(e.sample_days) && optionalNumber(e.mae)
    && validNumber(e.folds) && Array.isArray(e.values) && e.values.length <= 30
    && e.values.every(v => v && validDay(v.day) && validNumber(v.expected))
}
function parseReport(raw: string, tenant: number, pointIds: number[]): Report {
  const r = JSON.parse(raw) as Report
  if (!r || r.schema !== 'vendimax-pilot-3' || typeof r.research_only !== 'boolean' || r.project_host !== new URL(SUPABASE_URL).hostname
    || r.negocio_id !== tenant || !pointIds.includes(r.punto_id)
    || !validDay(r.local_day) || !shortText(r.generated_at) || !Number.isFinite(Date.parse(r.generated_at))
    || !(r.last_day === null || validDay(r.last_day))
    || !validNumber(r.observed_days) || !validNumber(r.historical_sample_days)
    || !(r.historical_sample_start === null || validDay(r.historical_sample_start))
    || !(r.historical_sample_end === null || validDay(r.historical_sample_end))
    || !optionalNumber(r.historical_orders_daily) || !estimateValid(r.tickets)
    || !Array.isArray(r.skus) || r.skus.length > 500
    || !r.skus.every(s => s && Number.isInteger(s.id) && shortText(s.name) && validNumber(s.historical_daily) && estimateValid(s))
    || !Array.isArray(r.ingredients) || r.ingredients.length > 500
    || !r.ingredients.every(i => i && Number.isInteger(i.id) && shortText(i.name)
      && ['g','ml','unidad'].includes(i.unit) && validNumber(i.daily)
      && [i.stock,i.minimum,i.lead_days,i.shelf_life_days,i.gap].every(optionalNumber) && shortText(i.note))
    || !shortText(r.scenario_status) || !shortText(r.disclaimer) || !validNumber(r.coverage_days)
    || !r.associations || !shortText(r.associations.status) || !validNumber(r.associations.baskets)
    || ![r.associations.min_count,r.associations.min_support,r.associations.min_confidence,r.associations.min_lift].every(validNumber)
    || !Array.isArray(r.associations.rules) || r.associations.rules.length > 20
    || !r.associations.rules.every(x => x && Number.isInteger(x.from_id) && Number.isInteger(x.to_id)
      && shortText(x.from_name) && shortText(x.to_name)
      && [x.count,x.support,x.confidence,x.lift].every(validNumber)
      && x.support <= 1 && x.confidence <= 1)
    || !r.summary || !['reglas','gemini_priorizacion','reglas_respaldo'].includes(r.summary.source)
    || !Array.isArray(r.summary.facts) || r.summary.facts.length > 8
    || !r.summary.facts.every(shortText) || typeof r.summary.telegram_preview !== 'string'
    || r.summary.telegram_preview.length > 4000)
    throw new Error('El informe no corresponde al negocio o sucursal seleccionados, o no tiene el formato esperado.')
  return r
}

const fmt = (n: number | null) => n === null ? 'Sin dato' : cantidad(n)

function SnapshotCard({ report: r, zona, nombre }: { report: Report; zona: string; nombre: string }) {
  const [ahora, setAhora] = useState(() => new Date())
  useEffect(() => {
    const actualizar = () => setAhora(new Date())
    const intervalo = window.setInterval(actualizar, 60000)
    window.addEventListener('focus', actualizar)
    return () => { window.clearInterval(intervalo); window.removeEventListener('focus', actualizar) }
  }, [])

  const hoy = diaOperativo(zona, ahora)
  const vigente = snapshotVigente(r, hoy, ahora)
  const proximo = vigente ? r.tickets.values.find(v => v.day > hoy) : undefined
  const lista = [...r.skus].sort((a, b) => b.historical_daily - a.historical_daily)
  const destacado = lista[0]
  const regla = r.associations.rules[0]
  const faltantes = r.ingredients.filter(i => i.gap !== null && i.gap > 0)
  const reciente = r.local_day === hoy
  let aviso = 'Estas cifras describen jornadas registradas; no son una promesa de ventas.'
  if (r.research_only) aviso = 'El historial de esta sucursal fue reconstruido parcialmente. Los números son ilustrativos, no una base para decidir compras.'
  else if (proximo) aviso = 'Proyección orientativa; el resultado real puede ser distinto.'
  else if (!reciente || r.last_day && r.last_day < hoy) aviso = 'No hay un pronóstico vigente. Te mostramos el promedio histórico disponible.'
  const pedidoPrincipal = proximo ? proximo.expected : r.historical_orders_daily
  const hayHistorico = pedidoPrincipal !== null && pedidoPrincipal !== undefined
  const promedio = r.historical_orders_daily
  const muestra = r.historical_sample_days
  const fmtPorc = (n: number) => Math.round(100 * n) + '%'

  return <div className="vm-intel-report">
    <header className="vm-section-heading">
      <div>
        <span className="vm-intel-eyebrow">01 / Lo importante de tu negocio</span>
        <h2>Resumen de {nombre}</h2>
        <p className="muted pequeno">Información calculada al {r.local_day} · {muestra} {muestra === 1 ? 'jornada' : 'jornadas'} con registros</p>
      </div>
      <span className={'vm-snapshot-status ' + (proximo ? 'vigente' : 'historico')}>
        {proximo ? 'Estimación actual' : r.research_only ? 'Datos ilustrativos' : 'Resumen histórico'}
      </span>
    </header>
    <div className="vm-intel-kpis">
      <article className="vm-intel-kpi vm-intel-kpi-main">
        <span>{proximo ? 'Pedidos esperados · ' + proximo.day : 'Pedidos por jornada registrada'}</span>
        <strong>{hayHistorico ? fmt(pedidoPrincipal) : '—'}</strong>
        <small>{proximo ? 'Proyección disponible' : 'Promedio histórico observado'}</small>
      </article>
      <article className="vm-intel-kpi"><span>Jornadas con ventas</span><strong>{r.observed_days}</strong><small>Registros del informe</small></article>
      <article className="vm-intel-kpi"><span>Productos analizados</span><strong>{r.skus.length}</strong><small>Con información histórica</small></article>
      <article className="vm-intel-kpi"><span>Pares de productos</span><strong>{r.research_only ? '—' : r.associations.rules.length}</strong><small>{r.research_only ? 'Sin tickets verificables' : 'Asociaciones exploratorias'}</small></article>
    </div>
    <p className="vm-intel-explainer" role="note">{aviso}</p>
    <div className="vm-intel-grid">
      <section className="vm-intel-section" aria-label="Demanda por producto">
        <div className="vm-intel-section-title"><div><h3>Qué productos se venden más</h3><p className="muted pequeno">Unidades promedio por jornada registrada</p></div><span className="vm-mini-count">{lista.length} productos</span></div>
        {destacado ? <div className="vm-intel-topline"><span>Producto destacado</span><strong>{destacado.name}</strong><span>{fmt(destacado.historical_daily)} unidades por jornada</span></div> : <p className="muted">Aún no hay productos con registros suficientes.</p>}
        {lista.length > 0 && <div className="vm-intel-product-list">
          {lista.map((s, i) => {
            const proyeccion = vigente ? s.values.find(v => v.day > hoy) : undefined
            return <div className="vm-intel-product" key={s.id}>
              <div className="vm-intel-product-copy"><span title={s.name}>{i + 1}. {s.name}</span><strong>{fmt(s.historical_daily)} / día</strong></div>
              <div className="vm-intel-progress" aria-hidden="true"><span style={{ width: (100 * s.historical_daily / Math.max(1, destacado.historical_daily)) + '%' }}/></div>
              {proyeccion && <small className="muted">Próximo día: ≈ {fmt(proyeccion.expected)} unidades</small>}
            </div>
          })}
        </div>}
        {proximo && r.tickets.mae !== null && r.tickets.folds >= 3 && <p className="muted pequeno">Error absoluto medio histórico: {fmt(r.tickets.mae)} pedidos en {r.tickets.folds} cortes. No representa un margen garantizado.</p>}
      </section>
      <section className="vm-intel-section" aria-label="Inventario y consumo">
        <div className="vm-intel-section-title"><div><h3>Consumo e inventario</h3><p className="muted pequeno">Una referencia para revisar existencias, no una orden de compra</p></div><span className="vm-mini-count">{r.ingredients.length} insumos</span></div>
        <div className="vm-intel-stock-summary">
          <strong>{faltantes.length}</strong><span>insumos con brecha hipotética</span>
        </div>
        {r.ingredients.length ? <div className="vm-pilot-scroll vm-intel-table-scroll">
          <table className="vm-pilot-table"><thead><tr><th>Insumo</th><th>Consumo / día</th><th>Stock</th><th>Brecha</th></tr></thead>
            <tbody>{r.ingredients.map(i => <tr key={i.id}><td>{i.name}</td><td>{fmt(i.daily)} {unidadCorta(i.unit)}</td><td>{fmt(i.stock)}</td><td title={i.note}>{fmt(i.gap)}</td></tr>)}</tbody></table>
        </div> : <p className="muted">No hay información de insumos publicada.</p>}
        <p className="muted pequeno">{r.scenario_status}. La brecha es un escenario sin recepciones, reservas ni merma. Confirma el plan de compras antes de actuar.</p>
      </section>
    </div>
    <section className="vm-intel-section" aria-label="Asociaciones entre productos">
      <div className="vm-intel-section-title"><div><h3>Productos que se compran juntos</h3><p className="muted pequeno">Hallazgos de tickets registrados; no garantizan mejores ventas con una promoción</p></div>
        <span className="vm-mini-count">{r.associations.baskets} tickets elegibles</span></div>
      {regla && !r.research_only ? <div className="vm-intel-association-feature">
        <div><small>Asociación más destacada</small><strong>{regla.from_name} + {regla.to_name}</strong></div>
        <div className="vm-intel-association-facts"><span><strong>{regla.count}</strong> coincidencias</span><span><strong>{fmtPorc(regla.confidence)}</strong> confianza</span><span><strong>{fmt(regla.lift)}×</strong> lift</span></div>
      </div> : <p className="vm-intel-no-pairs">{r.research_only ? 'No se calculan asociaciones a partir de tickets reconstruidos.' : r.associations.status === 'datos_insuficientes' ? 'Se necesitan al menos 20 tickets elegibles para encontrar compras conjuntas.' : 'No se encontraron pares que cumplan los criterios de esta muestra.'}</p>}
      {r.associations.rules.length > 1 && !r.research_only && <div className="vm-pilot-scroll vm-intel-table-scroll">
        <table className="vm-pilot-table"><thead><tr><th>Otros pares</th><th>Veces juntos</th><th>Confianza</th><th>Lift</th></tr></thead>
          <tbody>{r.associations.rules.slice(1).map(x=><tr key={x.from_id + '-' + x.to_id}><td>{x.from_name} + {x.to_name}</td><td>{x.count}</td><td>{fmtPorc(x.confidence)}</td><td>{fmt(x.lift)}×</td></tr>)}</tbody></table>
      </div>}
    </section>
    <p className="muted pequeno vm-intel-method-note">{r.disclaimer} · Muestra histórica: {r.historical_sample_start || '—'} a {r.historical_sample_end || '—'}.</p>
  </div>
}
function SnapshotScope({tenant,ids,zona,names}:{tenant:number;ids:number[];zona:string;names:Record<number,string>}) {
  const [reports,setReports]=useState<Report[]|null>(null)
  const [error,setError]=useState(false)
  const [seleccion, setSeleccion] = useState(ids[0])
  const pointKey=ids.join(',')
  useEffect(() => {
    let live = true
    let loading = false
    const points = pointKey.split(',').map(Number)
    async function actualizar() {
      if (loading || document.hidden) return
      loading = true
      try {
        const { data, error } = await supabase.from('intelligence_snapshot').select('negocio_id,punto_id,reporte')
          .eq('negocio_id', tenant).in('punto_id', points)
        if (!live) return
        if (error) throw error
        const result = (data ?? []).map(row => {
          if (row.negocio_id !== tenant || !points.includes(row.punto_id)) throw Error('Sucursal incorrecta')
          return parseReport(JSON.stringify(row.reporte), tenant, [row.punto_id])
        })
        setReports(result)
        setError(false)
      } catch {
        if (live) setError(true)
      } finally {
        loading = false
      }
    }
    void actualizar()
    document.addEventListener('visibilitychange', actualizar)
    window.addEventListener('online', actualizar)
    const intervalo = window.setInterval(actualizar, 15 * 60 * 1000)
    return () => {
      live = false
      window.clearInterval(intervalo)
      window.removeEventListener('online', actualizar)
      document.removeEventListener('visibilitychange', actualizar)
    }
  }, [tenant, pointKey])
  if(error)return <section className="panel"><h2>Inteligencia</h2><p className="muted">La actualización todavía no está disponible. Consulta el plan de compras habitual.</p></section>
  if(!reports)return <section className="panel" aria-live="polite"><p>Consultando resultados…</p></section>
  const report = reports.find(r => r.punto_id === seleccion)
  return <>
    {ids.length > 1 && <nav className="vm-intel-branches" aria-label="Sucursales disponibles">
      <span>Estás viendo</span>
      <div className="vm-intel-branch-buttons">{ids.map(id => <button key={id} type="button"
        className={'vm-segment ' + (seleccion === id ? 'activo' : '')}
        aria-pressed={seleccion === id} onClick={() => setSeleccion(id)}>{names[id]}</button>)}</div>
    </nav>}
    {report
      ? <SnapshotCard key={seleccion} report={report} zona={zona} nombre={names[seleccion]}/>
      : <section className="panel"><h2>{names[seleccion]}</h2><p className="muted">Aún no hay resultados publicados para esta sucursal.</p></section>}
  </>
}
export default function PronosticoPiloto({ puntoElegido }: { puntoElegido?: number | null }){
  const negocio=useNegocio(), nube=useNube(), punto=usePunto(), puntos=usePuntos()
  if(!negocio||![1,12].includes(negocio.id)||nube.estado!=='listo'||nube.anonima||!nube.correo)return null
  const fixed=nube.puntosFijos[negocio.id], allowed=negocio.id===1?[1,5]:[11]
  const ids=puntos.filter(p=>p.activo&&allowed.includes(p.id)&&(punto==null||p.id===punto)&&(puntoElegido==null||p.id===puntoElegido)&&(fixed==null||fixed===p.id)).map(p=>p.id).sort((a,b)=>a-b)
  if(!ids.length)return null
  return <SnapshotScope key={JSON.stringify([nube.correo,negocio.id,ids])} tenant={negocio.id} ids={ids} zona={negocio.zona||'America/Mexico_City'} names={Object.fromEntries(puntos.map(p=>[p.id,p.nombre]))}/>
}
