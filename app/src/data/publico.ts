// Página pública del QR: el cliente final no inicia sesión, así que solo usa las funciones *_publico de la base
// de datos, que devuelven lo justo (datos visibles del negocio y su propia tarjeta).
import { supabase } from './nube'
import type { Cliente, EstadoPedido, Fidelidad } from './tipos'

export interface NegocioPublico {
  id: number
  nombre: string
  slug: string
  logo?: string
  color?: string
  sello?: string
  fidelidad: Fidelidad
}

export interface CompraPublica {
  id: number
  total: number
  estado: EstadoPedido
  fecha: string
  clienteId: number
}

export interface TarjetaPublica {
  cliente: Pick<Cliente, 'id' | 'nombre' | 'telefono' | 'canjes'>
  pedidos: CompraPublica[]
}

type Json = Record<string, unknown>

const aTarjeta = (t: Json | null): TarjetaPublica | null => {
  if (!t) return null
  const c = t.cliente as Json
  return {
    cliente: { id: Number(c.id), nombre: String(c.nombre), telefono: String(c.telefono), canjes: Number(c.canjes) },
    pedidos: ((t.pedidos as Json[]) ?? []).map((p) => ({
      id: Number(p.id),
      total: Number(p.total),
      estado: p.estado as EstadoPedido,
      fecha: new Date(String(p.fecha)).toISOString(),
      clienteId: Number(p.clienteId),
    })),
  }
}

const falla = (e: { message: string }) =>
  /fetch|network|Load failed/i.test(e.message) ? 'No hay conexión a internet. Inténtalo otra vez.' : e.message

// Por link nuevo (/barona-pizza/registro) o por el QR viejo (/#/registro/1).
export async function negocioPublico(cual: { slug?: string; id?: number }): Promise<NegocioPublico | null | 'error'> {
  const { data, error } = await supabase.rpc('negocio_publico', { p_slug: cual.slug ?? null, p_id: cual.id ?? null })
  if (error) return 'error'
  if (!data) return null
  const n = data as Json
  return {
    id: Number(n.id),
    nombre: String(n.nombre),
    slug: String(n.slug),
    logo: (n.logo as string) ?? undefined,
    color: (n.color as string) ?? undefined,
    sello: (n.sello as string) ?? undefined,
    fidelidad: n.fidelidad as Fidelidad,
  }
}

export async function miTarjeta(negocioId: number, telefono: string): Promise<TarjetaPublica | null | { error: string }> {
  const { data, error } = await supabase.rpc('tarjeta_publica', { p_negocio: negocioId, p_telefono: telefono })
  if (error) return { error: falla(error) }
  return aTarjeta(data as Json | null)
}

export async function registrarme(
  negocioId: number,
  c: { nombre: string; telefono: string; cumple?: string },
): Promise<TarjetaPublica | { error: string }> {
  const { data, error } = await supabase.rpc('registrar_cliente_publico', {
    p_negocio: negocioId,
    p_nombre: c.nombre.trim(),
    p_telefono: c.telefono.trim(),
    p_cumple: c.cumple ?? null,
  })
  if (error) return { error: falla(error) }
  return aTarjeta(data as Json) ?? { error: 'No se pudo crear la tarjeta.' }
}

export async function canjearCodigo(
  negocioId: number,
  telefono: string,
  codigo: string,
): Promise<{ ok: true } | { ok: false; motivo: string }> {
  const { data, error } = await supabase.rpc('canjear_codigo_publico', {
    p_negocio: negocioId,
    p_telefono: telefono,
    p_codigo: codigo,
  })
  if (error) return { ok: false, motivo: falla(error) }
  const r = data as Json
  return r.ok ? { ok: true } : { ok: false, motivo: String(r.motivo) }
}
