// Página pública del QR: el cliente final no inicia sesión, así que solo usa las funciones *_publico de la base
// de datos, que devuelven lo justo (datos visibles del negocio y su propia tarjeta).
import { SUPABASE_LLAVE, SUPABASE_URL } from './conexion'

// Llamada directa a una función *_publico de la base (sin sesión). Misma forma de respuesta que supabase.rpc,
// pero sin bajar la librería de Supabase (~60 KB): la página del QR abre más rápido con datos móviles.
async function rpc(funcion: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }> {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${funcion}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_LLAVE, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    })
    const cuerpo = await r.json().catch(() => null)
    if (!r.ok) return { data: null, error: { message: String((cuerpo as { message?: unknown } | null)?.message ?? `Error ${r.status}`) } }
    return { data: cuerpo, error: null }
  } catch {
    return { data: null, error: { message: 'Failed to fetch' } }
  }
}
import type { Cliente, Fidelidad, Pais } from './tipos'

export interface NegocioPublico {
  id: number
  nombre: string
  slug: string
  logo?: string
  color?: string
  sello?: string
  fidelidad: Fidelidad
  // País del negocio: decide moneda, términos y si se muestra la política colombiana o el aviso de privacidad mexicano
  pais: Pais
  // Responsable de los datos (lo que el dueño puso en Configuración → Recibo); sirve para la política de privacidad
  contacto: { nit?: string; direccion?: string; telefono?: string }
}

// La base de datos solo entrega primer nombre y conteos (nada de celular, fechas ni valores de compras).
// El celular y la clave son los que escribió la persona en este equipo (la base nunca los devuelve).
export interface TarjetaPublica {
  cliente: Pick<Cliente, 'id' | 'nombre' | 'telefono' | 'canjes'> & { clave: string }
  compras: number
  comprasConSello: number
}

type Json = Record<string, unknown>

const aTarjeta = (t: Json | null, telefono: string, clave: string): TarjetaPublica | { error: string } => {
  if (!t) return { error: 'No se pudo abrir la tarjeta.' }
  if (typeof t.error === 'string') return { error: t.error }
  const c = t.cliente as Json
  return {
    cliente: { id: Number(c.id), nombre: String(c.nombre), telefono: telefono.trim(), canjes: Number(c.canjes), clave },
    compras: Number(t.compras) || 0,
    comprasConSello: Number(t.comprasConSello) || 0,
  }
}

const falla = (e: { message: string }) =>
  /fetch|network|Load failed/i.test(e.message) ? 'No hay conexión a internet. Inténtalo otra vez.' : e.message

const aContacto = (c: unknown): NegocioPublico['contacto'] => {
  const o = (c && typeof c === 'object' ? c : {}) as Json
  const t = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  return { nit: t(o.nit), direccion: t(o.direccion), telefono: t(o.telefono) }
}

// Por link nuevo (/barona-pizza/registro) o por el QR viejo (/#/registro/1).
export async function negocioPublico(cual: { slug?: string; id?: number }): Promise<NegocioPublico | null | 'error'> {
  const { data, error } = await rpc('negocio_publico', { p_slug: cual.slug ?? null, p_id: cual.id ?? null })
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
    pais: n.pais === 'MX' ? 'MX' : 'CO',
    contacto: aContacto(n.contacto),
  }
}

export async function miTarjeta(negocioId: number, telefono: string, clave: string): Promise<TarjetaPublica | { error: string }> {
  const { data, error } = await rpc('tarjeta_publica', { p_negocio: negocioId, p_telefono: telefono, p_clave: clave })
  if (error) return { error: falla(error) }
  return aTarjeta(data as Json | null, telefono, clave)
}

export async function registrarme(
  negocioId: number,
  c: { nombre: string; telefono: string; clave: string; cumple?: string; autoriza: boolean },
): Promise<TarjetaPublica | { error: string }> {
  const { data, error } = await rpc('registrar_cliente_publico', {
    p_negocio: negocioId,
    p_nombre: c.nombre.trim(),
    p_telefono: c.telefono.trim(),
    p_clave: c.clave,
    p_cumple: c.cumple ?? null,
    p_autoriza: c.autoriza,
  })
  if (error) return { error: falla(error) }
  return aTarjeta(data as Json | null, c.telefono, c.clave)
}

export async function canjearCodigo(
  negocioId: number,
  telefono: string,
  clave: string,
  codigo: string,
): Promise<{ ok: true } | { ok: false; motivo: string }> {
  const { data, error } = await rpc('canjear_codigo_publico', {
    p_negocio: negocioId,
    p_telefono: telefono,
    p_clave: clave,
    p_codigo: codigo,
  })
  if (error) return { ok: false, motivo: falla(error) }
  const r = data as Json
  return r.ok ? { ok: true } : { ok: false, motivo: String(r.motivo) }
}
