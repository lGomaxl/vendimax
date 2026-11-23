// Suscripción de VendiMax (lo que paga cada negocio por usar la plataforma).
//   México:   $250 MXN al mes con suscripción automática de Mercado Pago (preapproval; el dueño mete su tarjeta una vez).
//   Colombia: $50.000 COP al mes con Wompi Web Checkout (tarjeta, PSE, Nequi o Bancolombia), mes a mes.
// La app llama con el JWT del dueño: {"accion": ..., "negocio": id}
//   estado    → plan, fechas, pagos y si se puede pagar
//   pagar     → link para pagar (Mercado Pago o Wompi)
//   revisar   {transaccion?} → vuelve a preguntar al proveedor (si un aviso no llegó); Wompi manda ?id= al volver
//   cancelar  → (México) cancela la suscripción automática; lo ya pagado sigue valiendo
// Avisos: Wompi → POST ?webhook=wompi (checksum con WOMPI_EVENTS_SECRET). Mercado Pago → llegan a la función
// `mercadopago` (una sola URL por aplicación), que usa _shared/suscripcion.ts.
//
// Secretos: MP_ACCESS_TOKEN (el mismo del datáfono), WOMPI_PUBLIC_KEY, WOMPI_PRIVATE_KEY, WOMPI_INTEGRITY_SECRET,
// WOMPI_EVENTS_SECRET y WOMPI_MODO ("prueba" por defecto | "produccion").
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'
import { PRECIO, sincronizarPreapproval, procesarPagoAutorizado } from '../_shared/suscripcion.ts'

const URL_SB = Deno.env.get('SUPABASE_URL')!
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!
const SITIO = 'https://vendimax.andresgomax0411.workers.dev'
const MP_TOKEN = Deno.env.get('MP_ACCESS_TOKEN') ?? ''
const W_PUB = Deno.env.get('WOMPI_PUBLIC_KEY') ?? ''
const W_PRIV = Deno.env.get('WOMPI_PRIVATE_KEY') ?? ''
const W_INTEGRIDAD = Deno.env.get('WOMPI_INTEGRITY_SECRET') ?? ''
const W_EVENTOS = Deno.env.get('WOMPI_EVENTS_SECRET') ?? ''
const W_PROD = Deno.env.get('WOMPI_MODO') === 'produccion'
const W_API = W_PROD ? 'https://production.wompi.co/v1' : 'https://sandbox.wompi.co/v1'

const db = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const fallo = (error: string, status = 400) => json({ error }, status)

type Permiso = { negocio_id: number; nombre: string; slug: string; pais: string; correo: string | null; puede_pagar: boolean }
type Suscripcion = {
  negocio_id: number
  plan: 'prueba' | 'activa' | 'cortesia' | 'cancelada'
  prueba_hasta: string
  pagado_hasta: string | null
  proveedor: string | null
  mp_preapproval_id: string | null
  mp_link: string | null
  mp_estado: string | null
}

async function mp(metodo: string, ruta: string, cuerpo?: unknown) {
  const headers: Record<string, string> = { Authorization: `Bearer ${MP_TOKEN}`, 'Content-Type': 'application/json' }
  if (metodo === 'POST') headers['X-Idempotency-Key'] = crypto.randomUUID()
  const r = await fetch(`https://api.mercadopago.com${ruta}`, {
    method: metodo,
    headers,
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  })
  const texto = await r.text()
  let data: Record<string, unknown> = {}
  try {
    data = texto ? JSON.parse(texto) : {}
  } catch {
    data = { mensaje: texto.slice(0, 200) }
  }
  if (!r.ok) console.error('Mercado Pago', metodo, ruta, r.status, texto.slice(0, 600))
  return { ok: r.ok, status: r.status, data }
}

const sha256 = async (texto: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

const pais = (p: string): 'MX' | 'CO' => (p === 'MX' ? 'MX' : 'CO')

async function cargar(negocio: number): Promise<Suscripcion | null> {
  const { data } = await db.from('suscripcion').select('*').eq('negocio_id', negocio).maybeSingle()
  return data as Suscripcion | null
}

// ───────────── Wompi ─────────────

type TransaccionWompi = { id?: string; status?: string; reference?: string; amount_in_cents?: number; currency?: string }

// Se registra un pago de Wompi solo después de preguntarle a Wompi por la transacción
async function confirmarWompi(transaccionId: string): Promise<TransaccionWompi | null> {
  if (!/^[A-Za-z0-9_-]{5,80}$/.test(transaccionId) || !W_PRIV) return null
  const r = await fetch(`${W_API}/transactions/${encodeURIComponent(transaccionId)}`, {
    headers: { Authorization: `Bearer ${W_PRIV}` },
  })
  if (!r.ok) return null
  const t = ((await r.json().catch(() => ({}))) as { data?: TransaccionWompi }).data
  if (!t?.reference || t.id !== transaccionId) return null

  const { data: pago } = await db.from('pago_suscripcion').select('id, negocio_id, estado').eq('referencia', t.reference).maybeSingle()
  if (!pago || pago.estado === 'aprobado') return t
  const valido = t.currency === 'COP' && t.amount_in_cents === PRECIO.CO.monto * 100
  const estado = t.status === 'APPROVED' && valido ? 'aprobado' : ['DECLINED', 'VOIDED', 'ERROR'].includes(t.status ?? '') ? 'rechazado' : 'pendiente'
  // Solo quien deja el pago en "aprobado" suma el mes (dos avisos a la vez no suman dos)
  const { data: cambiadas } = await db
    .from('pago_suscripcion')
    .update({ estado, externo_id: t.id, nota: t.status === 'APPROVED' && !valido ? 'Monto distinto al plan' : null, actualizado_en: new Date().toISOString() })
    .eq('id', pago.id)
    .neq('estado', 'aprobado')
    .select('id')
  if (estado === 'aprobado' && (cambiadas?.length ?? 0) > 0) {
    const { data: hasta } = await db.rpc('suscripcion_sumar_mes', { p_negocio: pago.negocio_id, p_proveedor: 'wompi' })
    await db.from('pago_suscripcion').update({ periodo_hasta: hasta }).eq('id', pago.id)
  }
  return t
}

async function webhookWompi(req: Request): Promise<Response> {
  if (!W_EVENTOS) return new Response('sin secreto', { status: 503 })
  const evento = (await req.json().catch(() => null)) as {
    event?: string
    data?: Record<string, unknown>
    signature?: { properties?: string[]; checksum?: string }
    timestamp?: number
  } | null
  if (!evento?.signature?.properties || !evento.signature.checksum || evento.timestamp == null) return new Response('mal formado', { status: 400 })
  // Checksum: valores de las propiedades indicadas (dentro de data) + timestamp + secreto de eventos, en SHA-256
  const valor = (ruta: string) => ruta.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], evento.data)
  const cadena = evento.signature.properties.map((p) => String(valor(p) ?? '')).join('') + String(evento.timestamp) + W_EVENTOS
  if ((await sha256(cadena)) !== evento.signature.checksum.toLowerCase()) return new Response('firma inválida', { status: 401 })
  if (evento.event === 'transaction.updated') {
    const id = (evento.data?.transaction as { id?: string } | undefined)?.id
    if (id) await confirmarWompi(id) // nunca se usa el estado del aviso: se pregunta a Wompi
  }
  return new Response('ok')
}

// ───────────── Acciones de la app ─────────────

async function accion(cuerpo: Record<string, unknown>, permiso: Permiso): Promise<Response> {
  const p = pais(permiso.pais)
  const precio = PRECIO[p]
  let s = await cargar(permiso.negocio_id)
  if (!s) return fallo('Este negocio aún no tiene suscripción. Recarga la página.', 404)

  switch (cuerpo.accion) {
    case 'estado':
    case 'revisar': {
      if (cuerpo.accion === 'revisar') {
        if (p === 'MX' && s.mp_preapproval_id && MP_TOKEN) {
          await sincronizarPreapproval(db, mp, s.mp_preapproval_id)
          // Cobros de la suscripción que no hayan llegado por aviso
          const r = await mp('GET', `/authorized_payments/search?preapproval_id=${encodeURIComponent(s.mp_preapproval_id)}`)
          const lista = (r.data.results as { id?: number | string }[] | undefined) ?? []
          for (const a of lista.slice(0, 24)) if (a.id != null) await procesarPagoAutorizado(db, mp, String(a.id))
        }
        if (p === 'CO' && typeof cuerpo.transaccion === 'string') await confirmarWompi(cuerpo.transaccion)
        s = (await cargar(permiso.negocio_id)) ?? s
      }
      const { data: pagos } = await db
        .from('pago_suscripcion')
        .select('id, proveedor, monto, moneda, estado, periodo_hasta, creado_en')
        .eq('negocio_id', permiso.negocio_id)
        .neq('estado', 'pendiente')
        .order('creado_en', { ascending: false })
        .limit(24)
      return json({
        plan: s.plan,
        pruebaHasta: s.prueba_hasta,
        pagadoHasta: s.pagado_hasta,
        proveedor: s.proveedor,
        automatica: p === 'MX' && s.mp_estado === 'authorized',
        mpEstado: s.mp_estado,
        precio,
        pais: p,
        puedePagar: permiso.puede_pagar,
        disponible: p === 'MX' ? MP_TOKEN !== '' : W_PUB !== '' && W_INTEGRIDAD !== '',
        pagos: pagos ?? [],
      })
    }

    case 'pagar': {
      if (!permiso.puede_pagar) return fallo('Solo el dueño del negocio puede pagar la suscripción.', 403)
      if (s.plan === 'cortesia') return fallo('Este negocio no paga suscripción.')
      const volver = `${SITIO}/${permiso.slug}/configuracion?suscripcion=1`

      if (p === 'MX') {
        if (!MP_TOKEN) return fallo('El cobro con Mercado Pago aún no está configurado.', 503)
        if (s.mp_estado === 'authorized') return fallo('La suscripción automática ya está activa.')
        // Si ya hay un link pendiente, se reutiliza
        if (s.mp_preapproval_id && s.mp_estado === 'pending' && s.mp_link) return json({ url: s.mp_link })
        if (!permiso.correo) return fallo('Tu cuenta no tiene correo para la suscripción.')
        // El primer cobro llega cuando termina lo que ya está cubierto (prueba o pago anterior)
        const cubierto = Math.max(Date.parse(s.prueba_hasta), s.pagado_hasta ? Date.parse(s.pagado_hasta) : 0)
        const inicio = new Date(Math.max(cubierto, Date.now() + 5 * 60_000)).toISOString()
        const r = await mp('POST', '/preapproval', {
          reason: `VendiMax · ${permiso.nombre}`.slice(0, 120),
          external_reference: `vm-${permiso.negocio_id}`,
          payer_email: permiso.correo,
          auto_recurring: {
            frequency: 1,
            frequency_type: 'months',
            start_date: inicio,
            transaction_amount: precio.monto,
            currency_id: precio.moneda,
          },
          back_url: volver,
          status: 'pending',
        })
        const pre = r.data as { id?: string; init_point?: string; status?: string }
        if (!r.ok || !pre.id || !pre.init_point) return fallo('Mercado Pago no pudo crear la suscripción. Intenta en un momento.', 502)
        await db
          .from('suscripcion')
          .update({ mp_preapproval_id: pre.id, mp_link: pre.init_point, mp_estado: pre.status ?? 'pending', proveedor: 'mercadopago', actualizado_en: new Date().toISOString() })
          .eq('negocio_id', permiso.negocio_id)
        return json({ url: pre.init_point })
      }

      // Colombia: un pago por mes con Wompi Web Checkout (la referencia es única y se guarda antes de ir a pagar)
      if (!W_PUB || !W_INTEGRIDAD) return fallo('El cobro con Wompi aún no está configurado.', 503)
      const referencia = `vm-${permiso.negocio_id}-${Date.now().toString(36)}`
      const centavos = String(precio.monto * 100)
      const { error } = await db.from('pago_suscripcion').insert({
        negocio_id: permiso.negocio_id,
        proveedor: 'wompi',
        referencia,
        monto: precio.monto,
        moneda: 'COP',
        estado: 'pendiente',
      })
      if (error) return fallo('No se pudo preparar el pago. Intenta otra vez.', 500)
      const firma = await sha256(`${referencia}${centavos}COP${W_INTEGRIDAD}`)
      const q = new URLSearchParams({
        'public-key': W_PUB,
        currency: 'COP',
        'amount-in-cents': centavos,
        reference: referencia,
        'signature:integrity': firma,
        'redirect-url': volver,
      })
      if (permiso.correo) q.set('customer-data:email', permiso.correo)
      return json({ url: `https://checkout.wompi.co/p/?${q.toString()}` })
    }

    case 'cancelar': {
      if (!permiso.puede_pagar) return fallo('Solo el dueño del negocio puede cancelar la suscripción.', 403)
      if (p !== 'MX' || !s.mp_preapproval_id) return fallo('No hay una suscripción automática para cancelar.')
      const r = await mp('PUT', `/preapproval/${encodeURIComponent(s.mp_preapproval_id)}`, { status: 'canceled' })
      if (!r.ok) return fallo('Mercado Pago no pudo cancelar la suscripción. Intenta en un momento.', 502)
      await db
        .from('suscripcion')
        .update({ mp_estado: 'canceled', mp_link: null, plan: s.plan === 'cortesia' ? 'cortesia' : 'cancelada', actualizado_en: new Date().toISOString() })
        .eq('negocio_id', permiso.negocio_id)
      return json({ ok: true })
    }
  }
  return fallo('Acción no válida.')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return fallo('Método no permitido.', 405)
  const url = new URL(req.url)
  if (url.searchParams.get('webhook') === 'wompi') return webhookWompi(req)

  const auth = req.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return fallo('Inicia sesión.', 401)
  const cuerpo = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!cuerpo || !Number.isInteger(cuerpo.negocio)) return fallo('Solicitud no válida.')
  const usuario = createClient(URL_SB, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  const { data, error } = await usuario.rpc('suscripcion_permiso', { p_negocio: cuerpo.negocio }).maybeSingle()
  if (error || !data) return fallo('No tienes acceso a ese negocio.', 403)
  try {
    return await accion(cuerpo, data as Permiso)
  } catch (e) {
    console.error(e)
    return fallo('Algo falló con la suscripción. Intenta otra vez.', 500)
  }
})
