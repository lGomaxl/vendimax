// Suscripción de VendiMax: la app le habla a la Edge Function `suscripcion`, que es la única que tiene las llaves
// de Mercado Pago y Wompi. Ver supabase/functions/suscripcion/index.ts y la migración 20261123030000_suscripciones.sql.
import { supabase } from './data/nube'

export type PlanSuscripcion = 'prueba' | 'activa' | 'cortesia' | 'cancelada'
export type PagoSuscripcion = {
  id: number
  proveedor: 'mercadopago' | 'wompi' | 'manual'
  monto: number
  moneda: 'MXN' | 'COP'
  estado: 'aprobado' | 'rechazado'
  periodo_hasta: string | null
  creado_en: string
}
export type EstadoSuscripcion = {
  plan: PlanSuscripcion
  pruebaHasta: string
  pagadoHasta: string | null
  proveedor: string | null
  automatica: boolean
  mpEstado: string | null
  precio: { monto: number; moneda: 'MXN' | 'COP' }
  pais: 'MX' | 'CO'
  puedePagar: boolean
  disponible: boolean
  pagos: PagoSuscripcion[]
}

export const DIAS_GRACIA = 3

async function llamar<T>(accion: string, negocio: number, datos: Record<string, unknown> = {}): Promise<T | { error: string }> {
  try {
    const { data, error } = await supabase.functions.invoke('suscripcion', { body: { accion, negocio, ...datos } })
    if (error) {
      const ctx = (error as { context?: Response }).context
      const cuerpo = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null
      if (cuerpo && typeof cuerpo.error === 'string') return { error: cuerpo.error }
      return { error: /fetch|network|Load failed/i.test(error.message) ? 'No hay conexión a internet.' : 'No se pudo consultar la suscripción.' }
    }
    return data as T
  } catch {
    return { error: 'No hay conexión a internet.' }
  }
}

export const estadoSuscripcion = (negocio: number) => llamar<EstadoSuscripcion>('estado', negocio)
export const revisarSuscripcion = (negocio: number, transaccion?: string) =>
  llamar<EstadoSuscripcion>('revisar', negocio, transaccion ? { transaccion } : {})
export const pagarSuscripcion = (negocio: number) => llamar<{ url: string }>('pagar', negocio)
export const cancelarSuscripcion = (negocio: number) => llamar<{ ok: true }>('cancelar', negocio)

// Hasta cuándo puede vender (sin contar los días de gracia) y cuántos días faltan
export function vigencia(s: { plan: PlanSuscripcion; pruebaHasta: string; pagadoHasta: string | null }) {
  if (s.plan === 'cortesia') return { hasta: null, dias: Infinity, vencida: false, bloqueada: false }
  const hasta = new Date(Math.max(Date.parse(s.pruebaHasta), s.pagadoHasta ? Date.parse(s.pagadoHasta) : 0))
  const dias = Math.ceil((hasta.getTime() - Date.now()) / 86_400_000)
  const bloqueada = Date.now() > hasta.getTime() + DIAS_GRACIA * 86_400_000
  return { hasta, dias, vencida: dias <= 0, bloqueada }
}

// Lectura directa (la tabla deja leer al dueño): para el aviso de arriba sin llamar a la función
export async function leerSuscripcion(negocio: number) {
  const { data } = await supabase
    .from('suscripcion')
    .select('plan, prueba_hasta, pagado_hasta, mp_estado')
    .eq('negocio_id', negocio)
    .maybeSingle()
  if (!data) return null
  return {
    plan: data.plan as PlanSuscripcion,
    pruebaHasta: data.prueba_hasta as string,
    pagadoHasta: (data.pagado_hasta as string | null) ?? null,
    automatica: data.mp_estado === 'authorized',
  }
}

// Solo el equipo de VendiMax: cortesía, volver a cobrar o registrar un pago hecho por fuera (+1 mes)
export async function adminSuscripcion(negocio: number, accion: 'cortesia' | 'cobrar' | 'pago_manual', nota?: string) {
  const { error } = await supabase.rpc('admin_suscripcion', { p_negocio: negocio, p_accion: accion, p_nota: nota ?? null })
  return error ? error.message : null
}
