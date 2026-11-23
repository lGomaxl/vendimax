// Cobros con el datáfono Mercado Pago Point Smart 2 (API de Orders, modo PDV).
// La app llama con el JWT de quien maneja la caja: {"accion": ..., ...}
//   config     {punto}                  → ¿hay terminal en este punto? y modo (prueba/produccion)
//   terminales {punto}                  → (solo admin) terminales de la cuenta de Mercado Pago
//   asignar    {punto, terminal|null}   → (solo admin) guarda la terminal del punto y la pasa a modo PDV
//   cobrar     {punto, monto}           → crea la orden: el monto aparece solo en el datáfono
//   estado     {cobro}                  → cómo va (si el webhook no ha llegado, le pregunta a Mercado Pago)
//   cancelar   {cobro}                  → cancela la orden (si ya está en la terminal, se confirma después)
//   simular    {cobro, resultado}       → (solo en modo prueba) aprueba o rechaza sin tarjeta
//   vincular   {cobro, numero}          → anota el número de la venta que se registró con ese cobro
// Mercado Pago avisa por webhook (POST ?webhook=1, tópico "order") firmado con MP_WEBHOOK_SECRET.
// A la misma URL llegan los avisos de la suscripción de VendiMax (subscription_*): ver _shared/suscripcion.ts.
//
// Secretos: MP_ACCESS_TOKEN (obligatorio), MP_MODO ("prueba" por defecto | "produccion"), MP_WEBHOOK_SECRET.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'
import { avisoSuscripcion } from '../_shared/suscripcion.ts'

const URL_SB = Deno.env.get('SUPABASE_URL')!
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!
const TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? ''
const MODO = Deno.env.get('MP_MODO') === 'produccion' ? 'produccion' : 'prueba'
const SECRETO_WEBHOOK = Deno.env.get('MP_WEBHOOK_SECRET') ?? ''
const API = 'https://api.mercadopago.com'
const TERMINAL_VIRTUAL = 'NEWLAND_N950__SBX0000001'

const db = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const fallo = (error: string, status = 400) => json({ error }, status)

const PENDIENTES = ['creando', 'created', 'at_terminal', 'action_required']
const ESTADOS = ['created', 'at_terminal', 'action_required', 'processed', 'failed', 'expired', 'canceled', 'refunded']

type Permiso = {
  negocio_id: number
  punto_id: number
  quien: string
  pais: string
  estado_negocio: string
  caja_abierta: boolean
  terminal_id: string | null
  admin: boolean
}
type Cobro = {
  id: number
  negocio_id: number
  punto_id: number
  terminal_id: string
  monto: string
  referencia: string
  order_id: string | null
  estado: string
  detalle: string | null
  tipo_pago: string | null
  pedido_numero: string | null
  revisado_en: string | null
}
type Orden = {
  id?: string
  status?: string
  status_detail?: string
  transactions?: { payments?: { id?: string; status?: string; status_detail?: string; payment_method?: { type?: string } }[] }
}

// ───────────── Mercado Pago ─────────────

async function mp(metodo: string, ruta: string, cuerpo?: unknown, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...extra }
  if (metodo !== 'GET' && headers['X-Idempotency-Key'] === undefined) headers['X-Idempotency-Key'] = crypto.randomUUID()
  if (headers['X-Idempotency-Key'] === '') delete headers['X-Idempotency-Key']
  const r = await fetch(`${API}${ruta}`, { method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) })
  const texto = await r.text()
  let data: Record<string, unknown> = {}
  try {
    data = texto ? JSON.parse(texto) : {}
  } catch {
    data = { mensaje: texto.slice(0, 200) }
  }
  return { ok: r.ok, status: r.status, data }
}

// Error de Mercado Pago en palabras para el cajero
function errorMp(status: number, data: Record<string, unknown>): string {
  const codigo = String((data.errors as { code?: string }[] | undefined)?.[0]?.code ?? data.error ?? data.code ?? '')
  if (status === 401) return 'Mercado Pago rechazó la clave (Access Token). Revisa que esté bien guardada.'
  if (codigo.includes('already_queued_order')) return 'El datáfono ya tiene un cobro pendiente. Termínalo o cancélalo en la terminal.'
  if (codigo.includes('terminal_owner') || status === 403) return 'Esa terminal no está vinculada a tu cuenta de Mercado Pago.'
  if (codigo.includes('cannot_cancel')) return 'Ese cobro ya no se puede cancelar.'
  console.error('Mercado Pago', status, JSON.stringify(data).slice(0, 800))
  if (status >= 500) return 'Mercado Pago no responde ahora. Intenta en un momento.'
  return `Mercado Pago no aceptó la solicitud (${status}${codigo ? ` · ${codigo}` : ''}).`
}

// Copia el estado de la orden de Mercado Pago a nuestro cobro
async function guardarOrden(cobroId: number, o: Orden): Promise<void> {
  const pago = o.transactions?.payments?.[0]
  if (!o.status || !ESTADOS.includes(o.status)) return
  await db
    .from('cobro_point')
    .update({
      estado: o.status,
      detalle: pago?.status_detail ?? o.status_detail ?? null,
      tipo_pago: pago?.payment_method?.type ?? null,
      revisado_en: new Date().toISOString(),
      actualizado_en: new Date().toISOString(),
    })
    .eq('id', cobroId)
}

// Lo que ve la app de un cobro
const vista = (c: Cobro) => ({
  id: c.id,
  estado: c.estado,
  detalle: c.detalle,
  monto: Number(c.monto),
  // Débito o crédito, para registrar la venta con el método correcto
  metodo: c.tipo_pago === 'credit_card' ? 'tarjeta_credito' : 'tarjeta_debito',
  modo: MODO,
})

// ───────────── Webhook de Mercado Pago ─────────────

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

async function firmaValida(req: Request, dataId: string): Promise<boolean> {
  if (!SECRETO_WEBHOOK) return false
  const firma = req.headers.get('x-signature') ?? ''
  const pedidoId = req.headers.get('x-request-id') ?? ''
  const partes = Object.fromEntries(firma.split(',').map((p) => p.trim().split('=', 2) as [string, string]))
  if (!partes.ts || !partes.v1) return false
  // Plantilla de Mercado Pago: id:[data.id];request-id:[x-request-id];ts:[ts];
  const manifiesto = `id:${dataId.toLowerCase()};request-id:${pedidoId};ts:${partes.ts};`
  const llave = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRETO_WEBHOOK), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const esperado = hex(await crypto.subtle.sign('HMAC', llave, new TextEncoder().encode(manifiesto)))
  if (esperado.length !== partes.v1.length) return false
  let dif = 0
  for (let i = 0; i < esperado.length; i++) dif |= esperado.charCodeAt(i) ^ partes.v1.charCodeAt(i)
  return dif === 0
}

async function webhook(req: Request, url: URL): Promise<Response> {
  const dataId = url.searchParams.get('data.id') ?? ''
  if (!SECRETO_WEBHOOK) return new Response('sin secreto', { status: 503 })
  if (!dataId || !(await firmaValida(req, dataId))) return new Response('firma inválida', { status: 401 })
  const cuerpo = (await req.json().catch(() => ({}))) as { type?: string; data?: Orden & { id?: string } }
  // Mercado Pago manda todos los avisos de la aplicación aquí: los de la suscripción de VendiMax van aparte
  const tipo = cuerpo.type ?? url.searchParams.get('type') ?? ''
  if (tipo.startsWith('subscription_')) {
    await avisoSuscripcion(db, mp, tipo, dataId)
    return new Response('ok')
  }
  if (cuerpo.type && cuerpo.type !== 'order') return new Response('ok')
  const { data: c } = await db.from('cobro_point').select('id').eq('order_id', dataId).maybeSingle()
  if (!c) return new Response('ok') // no es nuestra (o ya no existe)
  // Nunca se usa el estado que trae el aviso (podría ser viejo o repetido): siempre se pregunta la orden
  const r = await mp('GET', `/v1/orders/${encodeURIComponent(dataId)}`)
  if (!r.ok) return new Response('reintentar', { status: 502 })
  const orden = r.data as Orden
  if (orden.id !== dataId) return new Response('ok')
  await guardarOrden(c.id, orden)
  return new Response('ok')
}

// ───────────── Acciones de la app ─────────────

async function cargarCobro(id: unknown, permiso: Permiso): Promise<Cobro | null> {
  if (!Number.isInteger(id)) return null
  const { data } = await db.from('cobro_point').select('*').eq('id', id).maybeSingle()
  const c = data as Cobro | null
  // Solo se ve desde el mismo punto donde se cobró
  return c && c.punto_id === permiso.punto_id ? c : null
}

async function accion(cuerpo: Record<string, unknown>, permiso: Permiso): Promise<Response> {
  switch (cuerpo.accion) {
    case 'config':
      return json({
        activo: permiso.pais === 'MX' && permiso.terminal_id != null && TOKEN !== '',
        terminal: permiso.terminal_id,
        modo: MODO,
        admin: permiso.admin,
        pais: permiso.pais,
      })

    case 'terminales': {
      if (!permiso.admin) return fallo('Solo el equipo de VendiMax configura el datáfono.', 403)
      if (!TOKEN) return fallo('Falta guardar el Access Token de Mercado Pago.', 503)
      const r = await mp('GET', '/terminals/v1/list?limit=50&offset=0')
      const lista = r.ok
        ? (((r.data.data as { terminals?: unknown[] } | undefined)?.terminals ?? []) as { id: string; operating_mode?: string; pos_id?: number; store_id?: string }[])
        : []
      if (!r.ok && MODO === 'produccion') return fallo(errorMp(r.status, r.data), 502)
      return json({
        modo: MODO,
        actual: permiso.terminal_id,
        terminales: lista.map((t) => ({ id: t.id, modo: t.operating_mode ?? '', caja: t.pos_id ?? null, sucursal: t.store_id ?? null })),
        // Con credenciales de prueba se usa la terminal virtual de Mercado Pago
        virtual: MODO === 'prueba' ? TERMINAL_VIRTUAL : null,
      })
    }

    case 'asignar': {
      if (!permiso.admin) return fallo('Solo el equipo de VendiMax configura el datáfono.', 403)
      const terminal = cuerpo.terminal
      if (terminal == null) {
        await db.from('point_terminal').delete().eq('punto_id', permiso.punto_id)
        return json({ ok: true })
      }
      if (typeof terminal !== 'string' || !/^[A-Za-z0-9_]{5,80}$/.test(terminal)) return fallo('Terminal no válida.')
      if (permiso.pais !== 'MX') return fallo('El datáfono Point por ahora solo funciona en negocios de México.')
      let pdv = 'virtual'
      if (terminal !== TERMINAL_VIRTUAL) {
        // Modo PDV: el datáfono recibe los cobros que manda VendiMax (después hay que reiniciarlo)
        const r = await mp('PATCH', '/terminals/v1/setup', { terminals: [{ id: terminal, operating_mode: 'PDV' }] })
        if (!r.ok) return fallo(errorMp(r.status, r.data), 502)
        pdv = 'pdv'
      }
      const { error } = await db
        .from('point_terminal')
        .upsert({ punto_id: permiso.punto_id, negocio_id: permiso.negocio_id, terminal_id: terminal, creado_en: new Date().toISOString() })
      if (error) return fallo('No se pudo guardar la terminal.', 500)
      return json({ ok: true, pdv })
    }

    case 'cobrar': {
      if (!TOKEN) return fallo('Falta guardar el Access Token de Mercado Pago.', 503)
      if (permiso.pais !== 'MX') return fallo('El datáfono Point por ahora solo funciona en negocios de México.')
      if (!permiso.terminal_id) return fallo('Este punto no tiene datáfono asignado.')
      if (!permiso.caja_abierta) return fallo('Abre la caja del punto antes de cobrar.')
      const monto = Math.round(Number(cuerpo.monto) * 100) / 100
      if (!Number.isFinite(monto) || monto <= 0 || monto > 1_000_000) return fallo('Monto no válido.')
      // Uno a la vez por punto: si hay uno en curso (de menos de 20 min), se devuelve ese
      const hace = new Date(Date.now() - 20 * 60_000).toISOString()
      const { data: abierto } = await db
        .from('cobro_point')
        .select('*')
        .eq('punto_id', permiso.punto_id)
        .in('estado', PENDIENTES)
        .not('order_id', 'is', null)
        .gte('creado_en', hace)
        .order('creado_en', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (abierto) {
        const a = abierto as Cobro
        if (Number(a.monto) === monto) return json({ ...vista(a), reanudado: true })
        return fallo('El datáfono ya tiene otro cobro en curso. Termínalo o cancélalo primero.', 409)
      }
      // Referencia sin datos personales: VMX-<negocio>-<punto>-<aleatorio>
      const referencia = `VMX-${permiso.negocio_id}-${permiso.punto_id}-${crypto.randomUUID().slice(0, 8)}`
      const { data: nuevo, error } = await db
        .from('cobro_point')
        .insert({
          negocio_id: permiso.negocio_id,
          punto_id: permiso.punto_id,
          terminal_id: permiso.terminal_id,
          monto,
          referencia,
          quien: permiso.quien,
        })
        .select('*')
        .single()
      if (error || !nuevo) return fallo('No se pudo preparar el cobro.', 500)
      const c = nuevo as Cobro
      const r = await mp(
        'POST',
        '/v1/orders',
        {
          type: 'point',
          external_reference: referencia,
          expiration_time: 'PT5M',
          transactions: { payments: [{ amount: monto.toFixed(2) }] },
          config: { point: { terminal_id: permiso.terminal_id, print_on_terminal: 'seller_ticket' } },
          description: 'Venta VendiMax',
        },
        { 'X-Idempotency-Key': referencia },
      )
      if (!r.ok) {
        const msg = errorMp(r.status, r.data)
        await db.from('cobro_point').update({ estado: 'error', detalle: msg, actualizado_en: new Date().toISOString() }).eq('id', c.id)
        return fallo(msg, 502)
      }
      const o = r.data as Orden
      await db.from('cobro_point').update({ order_id: o.id }).eq('id', c.id)
      await guardarOrden(c.id, o)
      const { data: listo } = await db.from('cobro_point').select('*').eq('id', c.id).single()
      return json(vista(listo as Cobro))
    }

    case 'estado': {
      let c = await cargarCobro(cuerpo.cobro, permiso)
      if (!c) return fallo('No se encontró ese cobro.', 404)
      // Sin aviso del webhook, se pregunta a Mercado Pago como mucho cada 4 segundos
      const viejo = !c.revisado_en || Date.now() - new Date(c.revisado_en).getTime() > 4000
      if (c.order_id && PENDIENTES.includes(c.estado) && viejo) {
        const r = await mp('GET', `/v1/orders/${encodeURIComponent(c.order_id)}`)
        if (r.ok) {
          await guardarOrden(c.id, r.data as Orden)
          c = (await cargarCobro(c.id, permiso)) ?? c
        }
      }
      return json(vista(c))
    }

    case 'cancelar': {
      const c = await cargarCobro(cuerpo.cobro, permiso)
      if (!c) return fallo('No se encontró ese cobro.', 404)
      if (!c.order_id || !PENDIENTES.includes(c.estado)) return json(vista(c))
      const r = await mp('POST', `/v1/orders/${encodeURIComponent(c.order_id)}/cancel`, undefined, {
        'x-allow-cancelable-status': 'at_terminal',
      })
      if (!r.ok) return fallo(errorMp(r.status, r.data), 502)
      // 200 = cancelado ya; 202 = pedido (lo confirma el webhook o la siguiente consulta)
      if (r.status === 200) await guardarOrden(c.id, r.data as Orden)
      const otra = await cargarCobro(c.id, permiso)
      return json({ ...vista(otra ?? c), cancelando: r.status === 202 })
    }

    case 'simular': {
      if (MODO !== 'prueba') return fallo('Solo se puede simular en modo prueba.', 403)
      const c = await cargarCobro(cuerpo.cobro, permiso)
      if (!c?.order_id) return fallo('No se encontró ese cobro.', 404)
      // Cuerpos según la guía de pruebas de Mercado Pago (installments solo va con crédito)
      const credito = cuerpo.tipo === 'credit_card'
      const evento =
        cuerpo.resultado === 'processed'
          ? credito
            ? { status: 'processed', payment_method_type: 'credit_card', installments: 1, payment_method_id: 'master', status_detail: 'accredited' }
            : { status: 'processed', payment_method_type: 'debit_card', payment_method_id: 'debmaster', status_detail: 'accredited' }
          : { status: 'failed', payment_method_type: 'credit_card', installments: 1, payment_method_id: 'visa', status_detail: 'insufficient_amount' }
      const r = await mp('POST', `/v1/orders/${encodeURIComponent(c.order_id)}/events`, evento, { 'X-Idempotency-Key': '' })
      if (!r.ok) return fallo(errorMp(r.status, r.data), 502)
      return json({ ok: true })
    }

    case 'vincular': {
      const c = await cargarCobro(cuerpo.cobro, permiso)
      const numero = cuerpo.numero
      if (!c || c.estado !== 'processed') return fallo('Ese cobro no está aprobado.', 409)
      if (typeof numero !== 'string' || !/^[A-Za-z0-9-]{1,30}$/.test(numero)) return fallo('Número de venta no válido.')
      if (c.pedido_numero) return json({ ok: true })
      await db.from('cobro_point').update({ pedido_numero: numero, actualizado_en: new Date().toISOString() }).eq('id', c.id)
      return json({ ok: true })
    }
  }
  return fallo('Acción desconocida.')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const url = new URL(req.url)
  if (req.method !== 'POST') return fallo('Método no permitido.', 405)
  if (url.searchParams.has('webhook')) return webhook(req, url)

  const auth = req.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return fallo('Inicia sesión.', 401)
  let cuerpo: Record<string, unknown>
  try {
    cuerpo = await req.json()
  } catch {
    return fallo('Solicitud no válida.')
  }
  // Mismas reglas que la caja: quien no maneja ese punto no pasa (y el celular de caja usa siempre el suyo)
  const usuario = createClient(URL_SB, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  const punto = Number.isInteger(cuerpo.punto) ? cuerpo.punto : null
  const { data, error } = await usuario.rpc('point_permiso', { p_punto: punto }).maybeSingle()
  if (error || !data) return fallo('No puedes manejar la caja de ese punto.', 403)
  try {
    return await accion(cuerpo, data as Permiso)
  } catch (e) {
    console.error(e)
    return fallo('Algo falló con el datáfono. Intenta otra vez.', 500)
  }
})
