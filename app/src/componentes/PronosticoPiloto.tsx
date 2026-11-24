// Local-only demonstration. The file is selected explicitly, never fetched or persisted.
import { useState } from 'react'
import { useNegocio, useNube, usePunto, usePuntos } from '../data/store'
import { SUPABASE_URL } from '../data/conexion'
import { cantidad, unidadCorta } from '../formato'

type Estimate = { status: string; method: string | null; observed_days: number;
  sample_days: number; mae: number | null; folds: number;
  values: { day: string; expected: number }[] }
type Sku = Estimate & { id: number; name: string; historical_daily: number }
type Ingredient = { id: number; name: string; unit: string; daily: number;
  stock: number | null; minimum: number | null; lead_days: number | null;
  shelf_life_days: number | null; gap: number | null; note: string }
type Report = { schema: string; project_host: string; negocio_id: number; punto_id: number;
  generated_at: string; local_day: string; last_day: string | null; observed_days: number;
  historical_sample_days: number; historical_sample_start: string | null;
  historical_sample_end: string | null; historical_orders_daily: number | null;
  tickets: Estimate; skus: Sku[]; ingredients: Ingredient[]; scenario_status: string;
  coverage_days: number; disclaimer: string }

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
  if (!r || r.schema !== 'vendimax-pilot-1' || r.project_host !== new URL(SUPABASE_URL).hostname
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
    || !shortText(r.scenario_status) || !shortText(r.disclaimer) || !validNumber(r.coverage_days))
    throw new Error('El informe no corresponde al negocio o sucursal seleccionados, o no tiene el formato esperado.')
  return r
}

const fmt = (n: number | null) => n === null ? 'Sin dato' : cantidad(n)

function PilotFile({ tenant, pointIds, zona }: { tenant: number; pointIds: number[]; zona: string }) {
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState('')
  const hoy = new Intl.DateTimeFormat('sv-SE', { timeZone: zona, year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date())
  const age = report?.last_day ? (Date.parse(hoy) - Date.parse(report.last_day)) / 86400000 : Infinity
  const vigente = report && report.local_day === hoy && age >= 0 && age <= 7
  const next = vigente ? report.tickets.values.find(v => v.day > hoy) : undefined
  return (
    <section className="panel intel-modelo vm-pilot">
      <span className="intel-etiqueta">Piloto local · solo lectura</span>
      <h2>Inteligencia de tu negocio</h2>
      <p className="muted pequeno">Abre un informe privado generado por el motor Python. No se sube ni se guarda en el navegador.</p>
      <label className="vm-pilot-file">
        <span>Importar informe de la sucursal (JSON)</span>
        <input type="file" accept=".json,application/json" onChange={async e => {
          const file = e.target.files?.[0]
          setReport(null); setError('')
          if (!file) return
          try {
            if (file.size > 1024 * 1024) throw new Error('El informe supera el límite de 1 MB.')
            setReport(parseReport(await file.text(), tenant, pointIds))
          } catch (err) { setError(err instanceof Error ? err.message : 'Informe inválido') }
          e.target.value = ''
        }} />
      </label>
      {error && <p role="alert" className="texto-falta">{error}</p>}
      {report && <>
        <p className="muted pequeno">Sucursal {report.punto_id} · corte {report.local_day} · última jornada {report.last_day ?? 'sin datos'}</p>
        <div className="vm-inicio-bento vm-pilot-kpis">
          <article className="vm-inicio-kpi vm-inicio-kpi-principal">
            <span className="vm-inicio-kpi-etiqueta">{next ? 'Estimación orientativa' : 'Promedio histórico por jornada registrada'}</span>
            <strong className="vm-inicio-kpi-valor">{next ? fmt(next.expected) : fmt(report.historical_orders_daily)}</strong>
            <span className="vm-inicio-kpi-nota">{next ? 'Pedidos para ' + next.day : 'Pedidos · no es una predicción vigente'}</span>
          </article>
          <article className="vm-inicio-kpi">
            <span className="vm-inicio-kpi-etiqueta">Jornadas con ventas</span>
            <strong className="vm-inicio-kpi-valor">{report.observed_days}</strong>
            <span className="vm-inicio-kpi-nota">Muestra histórica: {report.historical_sample_days} jornadas</span>
          </article>
        </div>
        {next && <ol className="pronostico-fuertes">{report.tickets.values.filter(v => v.day > hoy).map(v =>
          <li key={v.day}>{v.day} · {fmt(v.expected)} pedidos</li>)}</ol>}
        <p className="muted pequeno">{report.disclaimer}</p>
        <h3>Demanda por producto</h3>
        <p className="muted pequeno">Últimas jornadas registradas {report.historical_sample_start ?? ''} a {report.historical_sample_end ?? ''}. El promedio histórico no es demanda diaria de calendario.</p>
        {report.skus.length ? <div className="vm-pilot-scroll"><table className="vm-pilot-table">
          <thead><tr><th>Producto</th><th>Promedio histórico</th><th>Próxima estimación</th></tr></thead>
          <tbody>{report.skus.map(s => <tr key={s.id}><td>{s.name}</td><td>{fmt(s.historical_daily)}</td>
            <td>{vigente && s.values.some(v => v.day > hoy) ? fmt(s.values.find(v => v.day > hoy)!.expected) : 'No disponible'}</td></tr>)}</tbody>
        </table></div> : <p className="muted">Aún no hay ventas por producto.</p>}
        <h3>Escenario de consumo y reabastecimiento</h3>
        <p className="muted pequeno">{report.scenario_status}. Si se repite el ritmo histórico durante jornadas operativas, con recetas actuales y mezcla de sabores observada. Brecha hipotética = consumo durante entrega + {report.coverage_days} jornadas + mínimo − stock; supone sin entradas ni reservas. No es una orden ni una recomendación de compra.</p>
        {report.ingredients.length > 0 && <div className="vm-pilot-scroll"><table className="vm-pilot-table">
          <thead><tr><th>Insumo</th><th>Consumo por jornada</th><th>Stock al generar</th><th>Brecha hipotética</th></tr></thead>
          <tbody>{report.ingredients.map(i => <tr key={i.id}><td>{i.name}</td>
            <td>{fmt(i.daily)} {unidadCorta(i.unit)}</td><td>{fmt(i.stock)} {unidadCorta(i.unit)}</td>
            <td title={i.note}>{fmt(i.gap)} {i.gap !== null && unidadCorta(i.unit)}</td></tr>)}</tbody>
        </table></div>}
        <p className="muted pequeno">Consulta el plan de compras actual de tu negocio antes de decidir. El piloto no modifica inventario ni envía alertas.</p>
        <button type="button" className="btn" onClick={() => setReport(null)}>Cerrar informe</button>
      </>}
    </section>
  )
}

export default function PronosticoPiloto() {
  const negocio = useNegocio(), nube = useNube(), punto = usePunto(), puntos = usePuntos()
  if (!import.meta.env.DEV || import.meta.env.VITE_FORECAST_PILOT_ENABLED !== 'true'
    || !negocio || ![1,12].includes(negocio.id) || nube.estado !== 'listo' || nube.anonima || !nube.correo) return null
  const fixed = nube.puntosFijos[negocio.id]
  const allowed = negocio.id === 1 ? [1,5] : [11]
  const ids = puntos.filter(p => p.activo && allowed.includes(p.id) &&
    (punto == null || p.id === punto) && (fixed == null || fixed === p.id)).map(p => p.id)
  if (!ids.length) return null
  return <PilotFile key={JSON.stringify([nube.correo,negocio.id,ids])} tenant={negocio.id}
    pointIds={ids} zona={negocio.zona || 'America/Mexico_City'} />
}
