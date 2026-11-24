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
  const today = diaOperativo(zona, ahora)
  const fresh = snapshotVigente(r, today, ahora)
  const next = fresh ? r.tickets.values.find(v => v.day > today) : undefined
  const top = r.skus[0]
  const rule = r.associations.rules[0]
  let nota = 'Registra ventas en más jornadas para estimar la demanda.'
  if (r.research_only) nota = 'Parte del historial fue reconstruida. Estas cifras son ilustrativas.'
  else if (next) nota = 'Estimación orientativa basada en tus ventas registradas.'
  else if (r.last_day && r.tickets.status === 'bloqueado_por_antiguedad') nota = 'Última jornada con ventas: ' + r.last_day + '. Hace falta historial reciente.'
  else if (r.local_day !== today) nota = 'El informe corresponde a una jornada anterior.'
  const muestra = r.historical_sample_days === 1 ? '1 jornada con ventas' : r.historical_sample_days + ' jornadas con ventas'
  return <section className="panel vm-intel-card" aria-label={'Informe de ' + nombre}>
    <header className="vm-intel-header"><h2>{nombre}</h2><small className="muted">Corte {r.local_day}</small></header>
    <div className="vm-intel-hero">
      <span>{next ? 'Pedidos estimados · ' + next.day : 'Pedidos por jornada registrada'}</span>
      <strong>{fmt(next ? next.expected : r.historical_orders_daily)}</strong>
      <small>{next ? nota : 'Promedio histórico · ' + muestra}</small>
    </div>
    {!next && <p className="muted pequeno">{nota}</p>}
    <div className="vm-intel-highlights">
      {top && <p><span>Más vendido en la muestra</span><strong>{top.name}</strong></p>}
      {rule && <p><span>Comprados juntos · {rule.count} tickets</span><strong>{rule.from_name} + {rule.to_name}</strong></p>}
    </div>
    <details className="vm-intel-detail"><summary>Consultar detalle del informe</summary>
    <details><summary>Ver productos y demanda</summary>
      <div className="vm-pilot-scroll"><table className="vm-pilot-table"><thead><tr><th>Producto</th><th>Promedio histórico</th><th>Estimación</th></tr></thead>
      <tbody>{r.skus.map(s=><tr key={s.id}><td>{s.name}</td><td>{fmt(s.historical_daily)}</td><td>{fresh&&s.values.some(v=>v.day>today)?fmt(s.values.find(v=>v.day>today)!.expected):'—'}</td></tr>)}</tbody></table></div>
      {next && r.tickets.mae!==null && r.tickets.folds>=3 && <p className="muted pequeno">MAE histórico: {fmt(r.tickets.mae)} pedidos en {r.tickets.folds} bloques; no es un intervalo garantizado.</p>}
    </details>
    <details><summary>Ver consumo y stock</summary><p className="muted pequeno">{r.scenario_status}. Stock al corte; escenario hipotético sin recepciones, reservas ni merma. No es recomendación de compra. Revisa el plan de compras vigente.</p>
      <div className="vm-pilot-scroll"><table className="vm-pilot-table"><thead><tr><th>Insumo</th><th>Consumo por jornada</th><th>Stock al corte</th><th>Brecha hipotética</th></tr></thead><tbody>
      {r.ingredients.map(i=><tr key={i.id}><td>{i.name}</td><td>{fmt(i.daily)} {unidadCorta(i.unit)}</td><td>{fmt(i.stock)}</td><td title={i.note}>{fmt(i.gap)}</td></tr>)}</tbody></table></div>
    </details>
    <details><summary>Ver asociaciones y metodología</summary><p className="muted pequeno">{r.associations.baskets} tickets elegibles. Una coincidencia histórica no garantiza que una promoción aumente las ventas.</p>
      {!rule && <p>{r.research_only ? 'Los tickets reconstruidos no permiten verificar compras conjuntas.' : r.associations.status === 'datos_insuficientes' ? 'Se requieren al menos 20 tickets elegibles.' : 'Ningún par alcanzó los umbrales del piloto.'}</p>}
      <div className="vm-pilot-scroll"><table className="vm-pilot-table"><thead><tr><th>Productos</th><th>Soporte</th><th>Confianza</th><th>Lift</th></tr></thead><tbody>
      {r.associations.rules.map(x=><tr key={x.from_id+'-'+x.to_id}><td>{x.from_name} → {x.to_name}</td><td>{fmt(100*x.support)}%</td><td>{fmt(100*x.confidence)}%</td><td>{fmt(x.lift)}×</td></tr>)}</tbody></table></div>
    </details>
    <p className="muted pequeno">{r.disclaimer}</p>
    </details>
    <details><summary>Vista previa de Telegram</summary>
      <p className="muted pequeno">Borrador al corte {r.local_day}. Sólo visible aquí.</p>
      <div className="vm-telegram-preview">{r.summary.telegram_preview}</div>
    </details>
  </section>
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
    {ids.length > 1 && <label className="vm-intel-selector">Sucursal del informe
      <select className="campo" value={seleccion} onChange={e => setSeleccion(Number(e.target.value))}>
        {ids.map(id => <option key={id} value={id}>{names[id]}</option>)}
      </select>
    </label>}
    {report
      ? <SnapshotCard key={seleccion} report={report} zona={zona} nombre={names[seleccion]}/>
      : <section className="panel"><h2>{names[seleccion]}</h2><p className="muted">Aún no hay resultados publicados para esta sucursal.</p></section>}
  </>
}
export default function PronosticoPiloto(){
  const negocio=useNegocio(), nube=useNube(), punto=usePunto(), puntos=usePuntos()
  if(!negocio||![1,12].includes(negocio.id)||nube.estado!=='listo'||nube.anonima||!nube.correo)return null
  const fixed=nube.puntosFijos[negocio.id], allowed=negocio.id===1?[1,5]:[11]
  const ids=puntos.filter(p=>p.activo&&allowed.includes(p.id)&&(punto==null||p.id===punto)&&(fixed==null||fixed===p.id)).map(p=>p.id).sort((a,b)=>a-b)
  if(!ids.length)return null
  return <SnapshotScope key={JSON.stringify([nube.correo,negocio.id,ids])} tenant={negocio.id} ids={ids} zona={negocio.zona||'America/Mexico_City'} names={Object.fromEntries(puntos.map(p=>[p.id,p.nombre]))}/>
}
