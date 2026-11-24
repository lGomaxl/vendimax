// Pure guards: not authorization; Supabase RLS remains authoritative.
type Scope = { negocio_id: number; punto_id: number; research_only: boolean }
type Dates = { fecha_origen: string; ultima_venta: string; research_only: boolean }
const day = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s + 'T12:00:00Z') / 86400000 : NaN
export function coincideAlcance(run: Scope, negocio: number, puntos: number[]) {
  return run.research_only === false && run.negocio_id === negocio && puntos.includes(run.punto_id)
}
export function esPronosticoVigente(run: Dates, hoy: string) {
  const now = day(hoy), origin = day(run.fecha_origen), last = day(run.ultima_venta)
  return run.research_only === false && now - origin >= 0 && now - origin <= 7
    && now - last >= 0 && now - last <= 7 && last <= origin
}

type SnapshotDates = {
  local_day: string
  generated_at: string
  last_day: string | null
  research_only: boolean
}

// La jornada de VendiMax empieza a las 06:00 en el punto de venta.
export function diaOperativo(zona: string, ahora: Date) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(ahora)
  const valor = (tipo: string) => Number(partes.find(p => p.type === tipo)?.value)
  const fecha = Date.UTC(valor('year'), valor('month') - 1, valor('day') - Number(valor('hour') < 6))
  return new Date(fecha).toISOString().slice(0, 10)
}

export function snapshotVigente(r: SnapshotDates, hoy: string, ahora: Date) {
  const edad = ahora.getTime() - Date.parse(r.generated_at)
  return r.last_day !== null && r.local_day === hoy && edad >= -300000 && edad < 86400000
    && esPronosticoVigente({ fecha_origen: r.local_day, ultima_venta: r.last_day, research_only: r.research_only }, hoy)
}
