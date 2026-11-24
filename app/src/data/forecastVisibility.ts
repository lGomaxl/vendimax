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
