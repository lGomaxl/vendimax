// Datáfono Mercado Pago Point Smart 2: la app le habla a la Edge Function `mercadopago`,
// que es la única que tiene la clave de Mercado Pago. Ver supabase/functions/mercadopago/index.ts.
import { supabase } from './data/nube'
import { puntoDeTrabajo } from './data/store'
import type { MetodoPago } from './data/tipos'

export type EstadoCobro =
  | 'creando'
  | 'created'
  | 'at_terminal'
  | 'action_required'
  | 'processed'
  | 'failed'
  | 'expired'
  | 'canceled'
  | 'refunded'
  | 'error'
export type CobroPoint = {
  id: number
  estado: EstadoCobro
  detalle: string | null
  monto: number
  metodo: Extract<MetodoPago, 'tarjeta_debito' | 'tarjeta_credito'>
  modo: 'prueba' | 'produccion'
  cancelando?: boolean
}
export type ConfigPoint = { activo: boolean; terminal: string | null; modo: 'prueba' | 'produccion'; admin: boolean; pais: string }
export type TerminalesPoint = {
  modo: 'prueba' | 'produccion'
  actual: string | null
  terminales: { id: string; modo: string; caja: number | null; sucursal: string | null }[]
  virtual: string | null
}

export const PENDIENTE: EstadoCobro[] = ['creando', 'created', 'at_terminal', 'action_required']

async function llamar<T>(accion: string, datos: Record<string, unknown> = {}): Promise<T | { error: string }> {
  try {
    const { data, error } = await supabase.functions.invoke('mercadopago', {
      body: { accion, punto: puntoDeTrabajo(), ...datos },
    })
    if (error) {
      // La función responde {error: "..."} con el motivo en palabras
      const ctx = (error as { context?: Response }).context
      const cuerpo = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null
      if (cuerpo && typeof cuerpo.error === 'string') return { error: cuerpo.error }
      return { error: /fetch|network|Load failed/i.test(error.message) ? 'No hay conexión a internet.' : 'No se pudo hablar con el datáfono.' }
    }
    return data as T
  } catch {
    return { error: 'No hay conexión a internet.' }
  }
}

export const configPoint = () => llamar<ConfigPoint>('config')
export const terminalesPoint = () => llamar<TerminalesPoint>('terminales')
export const asignarTerminal = (terminal: string | null) => llamar<{ ok: true; pdv?: string }>('asignar', { terminal })
export const cobrarPoint = (monto: number) => llamar<CobroPoint & { reanudado?: boolean }>('cobrar', { monto })
export const estadoPoint = (cobro: number) => llamar<CobroPoint>('estado', { cobro })
export const cancelarPoint = (cobro: number) => llamar<CobroPoint>('cancelar', { cobro })
export const simularPoint = (cobro: number, resultado: 'processed' | 'failed', tipo?: 'credit_card' | 'debit_card') =>
  llamar<{ ok: true }>('simular', { cobro, resultado, tipo })
export const vincularPoint = (cobro: number, numero: string) => llamar<{ ok: true }>('vincular', { cobro, numero })

// Qué decirle al cajero en cada estado
export function textoEstado(c: Pick<CobroPoint, 'estado' | 'detalle' | 'cancelando'>): string {
  if (c.cancelando) return 'Cancelando en el datáfono…'
  switch (c.estado) {
    case 'creando':
    case 'created':
      return 'Enviando el cobro al datáfono…'
    case 'at_terminal':
      return 'Pídele al cliente que pase, inserte o acerque la tarjeta.'
    case 'action_required':
      return 'Revisa el datáfono: está esperando una acción.'
    case 'processed':
      return 'Pago aprobado.'
    case 'failed':
      return motivoRechazo(c.detalle)
    case 'expired':
      return 'Se acabó el tiempo y no se cobró. Puedes intentar otra vez.'
    case 'canceled':
      return 'Cobro cancelado. No se cobró nada.'
    case 'refunded':
      return 'Este pago fue devuelto.'
    default:
      return c.detalle || 'No se pudo enviar el cobro al datáfono.'
  }
}

function motivoRechazo(d: string | null): string {
  const motivos: Record<string, string> = {
    insufficient_amount: 'Fondos insuficientes.',
    rejected_by_issuer: 'El banco rechazó la tarjeta.',
    high_risk: 'Mercado Pago rechazó el pago por seguridad.',
    card_disabled: 'La tarjeta está bloqueada o inactiva.',
    bad_filled_card_data: 'Los datos de la tarjeta no son correctos.',
    max_attempts_exceeded: 'Demasiados intentos con esa tarjeta.',
    required_call_for_authorize: 'El cliente debe llamar a su banco para autorizar.',
    amount_limit_exceeded: 'El monto supera el límite de la tarjeta.',
  }
  return `Pago rechazado. ${(d && motivos[d]) || 'Prueba con otra tarjeta u otra forma de pago.'}`
}
