// Suscripción de VendiMax con Mercado Pago (México): lo comparten la función `suscripcion` (la app) y la función
// `mercadopago`, que recibe TODOS los avisos de la cuenta de Mercado Pago (una sola URL de webhook por aplicación)
// y le pasa aquí los de suscripciones (subscription_preapproval y subscription_authorized_payment).
// Nunca se confía en lo que trae el aviso: siempre se vuelve a preguntar a Mercado Pago.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4'

export const PRECIO = {
  MX: { monto: 250, moneda: 'MXN' as const },
  CO: { monto: 50000, moneda: 'COP' as const },
}

type Mp = (metodo: string, ruta: string, cuerpo?: unknown) => Promise<{ ok: boolean; status: number; data: Record<string, unknown> }>

export type Preapproval = { id?: string; status?: string; external_reference?: string; init_point?: string }
type PagoAutorizado = {
  id?: number | string
  preapproval_id?: string
  currency_id?: string
  transaction_amount?: number | string
  payment?: { id?: number | string; status?: string }
}

// La referencia externa de cada suscripción es "vm-<negocio>"
export const negocioDeReferencia = (ref: unknown) => {
  const m = /^vm-(\d{1,18})$/.exec(String(ref ?? ''))
  return m ? Number(m[1]) : null
}

// Copia el estado de la suscripción de Mercado Pago (pending, authorized, paused, canceled)
export async function sincronizarPreapproval(db: SupabaseClient, mp: Mp, id: string): Promise<Preapproval | null> {
  const r = await mp('GET', `/preapproval/${encodeURIComponent(id)}`)
  if (!r.ok) return null
  const p = r.data as Preapproval
  const negocio = negocioDeReferencia(p.external_reference)
  if (!negocio || p.id !== id) return null
  // Solo se actualiza si es la suscripción guardada para ese negocio
  const cambios: Record<string, unknown> = { mp_estado: p.status ?? null, actualizado_en: new Date().toISOString() }
  if (p.status === 'canceled') cambios.plan = 'cancelada'
  await db.from('suscripcion').update(cambios).eq('negocio_id', negocio).eq('mp_preapproval_id', id).neq('plan', 'cortesia')
  return p
}

// Un cobro mensual de la suscripción: si Mercado Pago lo aprobó, se suma un mes (una sola vez por pago)
export async function procesarPagoAutorizado(db: SupabaseClient, mp: Mp, id: string): Promise<void> {
  const r = await mp('GET', `/authorized_payments/${encodeURIComponent(id)}`)
  if (!r.ok) return
  const a = r.data as PagoAutorizado
  if (!a.preapproval_id || String(a.id) !== id) return
  const { data: s } = await db.from('suscripcion').select('negocio_id').eq('mp_preapproval_id', a.preapproval_id).maybeSingle()
  if (!s) return
  const aprobado = a.payment?.status === 'approved'
  const monto = Number(a.transaction_amount)
  const valido = a.currency_id === PRECIO.MX.moneda && monto >= PRECIO.MX.monto
  const referencia = `mp-ap-${id}`
  const fila = {
    negocio_id: s.negocio_id,
    proveedor: 'mercadopago',
    referencia,
    externo_id: a.payment?.id != null ? String(a.payment.id) : null,
    monto: Number.isFinite(monto) ? monto : 0,
    moneda: 'MXN',
    estado: aprobado && valido ? 'aprobado' : aprobado ? 'rechazado' : 'pendiente',
    nota: aprobado && !valido ? 'Monto o moneda distintos al plan' : null,
    actualizado_en: new Date().toISOString(),
  }
  // Insertar; si ya existe, actualizar SOLO si no estaba aprobado. El mes se suma únicamente cuando esta llamada
  // fue la que dejó el pago aprobado (dos avisos a la vez no suman dos meses).
  let paso = false
  const { error } = await db.from('pago_suscripcion').insert(fila)
  if (!error) paso = true
  else {
    const { data: cambiadas } = await db
      .from('pago_suscripcion')
      .update(fila)
      .eq('referencia', referencia)
      .neq('estado', 'aprobado')
      .select('id')
    paso = (cambiadas?.length ?? 0) > 0
  }
  if (paso && fila.estado === 'aprobado') {
    const { data: hasta } = await db.rpc('suscripcion_sumar_mes', { p_negocio: s.negocio_id, p_proveedor: 'mercadopago' })
    await db.from('pago_suscripcion').update({ periodo_hasta: hasta }).eq('referencia', referencia)
  }
}

// Aviso de Mercado Pago ya validado (firma correcta): decide qué hacer según el tópico
export async function avisoSuscripcion(db: SupabaseClient, mp: Mp, tipo: string, id: string): Promise<boolean> {
  if (tipo === 'subscription_preapproval') {
    await sincronizarPreapproval(db, mp, id)
    return true
  }
  if (tipo === 'subscription_authorized_payment') {
    await procesarPagoAutorizado(db, mp, id)
    return true
  }
  return false
}
