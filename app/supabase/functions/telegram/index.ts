// Bot de Telegram de VendiMax para el jefe. Recibe tres cosas:
//  1. Mensajes y botones de Telegram (webhook). Telegram manda el header X-Telegram-Bot-Api-Secret-Token, que se
//     saca del token del bot: sin él no se atiende nada.
//  2. {"tipo":"solicitud","id":N} desde el trigger de la base: avisa una solicitud nueva (una sola vez).
//  3. {"tipo":"avisos"} desde pg_cron cada mañana: insumos en su mínimo (una vez por punto y día).
// 2 y 3 llevan el header x-vendimax-interno con un secreto de Vault que el bot le pide a la base (telegram_secreto_interno).
// Además la base solo devuelve algo la primera vez: repetirlos no manda nada.
// Todo lo que cambia datos lo hacen funciones de la base que actúan como el usuario que conectó el chat.
// Configurar el webhook (una vez, tras guardar el token): GET …/functions/v1/telegram?configurar=1
// (repetirlo no hace daño: vuelve a poner la misma dirección y el mismo secreto, sin borrar mensajes pendientes)
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'

const TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? ''
const APP = Deno.env.get('VENDIMAX_URL') ?? 'https://vendimax.andresgomax0411.workers.dev'
const URL_FUNCION = `${Deno.env.get('SUPABASE_URL')}/functions/v1/telegram`
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})

type Linea = { nombre: string; unidad: 'g' | 'ml' | 'unidad'; cantidad: number; hay: number; minimo?: number }
type Solicitud = {
  id: number
  estado: 'pendiente' | 'aprobada' | 'rechazada' | 'comprada'
  origen: 'caja' | 'aviso'
  nota: string
  negocio: string
  slug: string
  punto: string
  cajero: string | null
  chats: number[]
  items: Linea[] | null
}
type Boton = { text: string; callback_data?: string; url?: string }

// ───────────── Secretos ─────────────

let interno: string | null = null
async function secretoInterno(): Promise<string | null> {
  if (!interno) {
    const { data } = await db.rpc('telegram_secreto_interno')
    interno = typeof data === 'string' && data.length >= 32 ? data : null
  }
  return interno
}

// ───────────── Telegram ─────────────

async function secreto(): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`vendimax-webhook:${TOKEN}`))
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48)
}

async function tg(metodo: string, cuerpo: Record<string, unknown>) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${metodo}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  })
  const j = await r.json().catch(() => ({}))
  if (!j.ok) console.error(`Telegram ${metodo}:`, j.description ?? r.status)
  return j
}

const enviar = (chat: number, texto: string, botones?: Boton[][]) =>
  tg('sendMessage', {
    chat_id: chat,
    text: texto,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(botones ? { reply_markup: { inline_keyboard: botones } } : {}),
  })

const editar = (chat: number, mensaje: number, texto: string, botones?: Boton[][]) =>
  tg('editMessageText', {
    chat_id: chat,
    message_id: mensaje,
    text: texto,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: botones ?? [] },
  })

// ───────────── Textos ─────────────

const html = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const numero = (n: number) => n.toLocaleString('es-CO', { maximumFractionDigits: 2 })
function cantidad(q: number, u: Linea['unidad']) {
  if (u === 'g' && Math.abs(q) >= 1000) return `${numero(q / 1000)} kg`
  if (u === 'ml' && Math.abs(q) >= 1000) return `${numero(q / 1000)} L`
  return `${numero(q)} ${u === 'unidad' ? 'und' : u}`
}

const ESTADO: Record<Solicitud['estado'], string> = {
  pendiente: '⏳ Esperando tu respuesta',
  aprobada: '✅ Aprobada: falta comprar',
  rechazada: '❌ Rechazada',
  comprada: '📦 Comprada y sumada al inventario',
}

function textoSolicitud(s: Solicitud) {
  const quien = s.origen === 'aviso' ? 'Pedido por poco inventario' : `Pide: ${html(s.cajero ?? 'la caja')}`
  return [
    `📦 <b>Solicitud de inventario #${s.id}</b>`,
    `${html(s.negocio)} · <b>${html(s.punto)}</b>`,
    quien,
    '',
    ...(s.items ?? []).map((l) => `• ${html(l.nombre)}: <b>${cantidad(l.cantidad, l.unidad)}</b> (hay ${cantidad(l.hay, l.unidad)})`),
    ...(s.nota ? ['', `📝 ${html(s.nota)}`] : []),
    '',
    ESTADO[s.estado],
  ].join('\n')
}

function pedidoWhatsApp(s: Solicitud) {
  const texto = [
    `📦 *Pedido · ${s.negocio} (${s.punto})*`,
    '',
    ...(s.items ?? []).map((l) => `• ${l.nombre}: ${cantidad(l.cantidad, l.unidad)}`),
    '',
    'Gracias.',
  ].join('\n')
  return `https://wa.me/?text=${encodeURIComponent(texto)}`
}

function botonesSolicitud(s: Solicitud): Boton[][] {
  if (s.estado === 'pendiente')
    return [[{ text: '✅ Aprobar', callback_data: `a:${s.id}` }, { text: '❌ Rechazar', callback_data: `r:${s.id}` }]]
  if (s.estado === 'aprobada')
    return [
      [{ text: '📲 Pedir al proveedor (WhatsApp)', url: pedidoWhatsApp(s) }],
      [{ text: '📦 Ya llegó todo', callback_data: `l:${s.id}` }],
      [{ text: '✏️ Llegó distinto (abrir VendiMax)', url: `${APP}/${s.slug}/inventario` }],
    ]
  return []
}

// ───────────── Lo que llega ─────────────

async function avisarSolicitud(id: number) {
  const { data } = await db.rpc('telegram_solicitud', { p_id: id, p_avisar: true })
  const s = data as Solicitud | null
  if (!s) return
  for (const chat of s.chats) await enviar(chat, `🔔 ${textoSolicitud(s)}`, botonesSolicitud(s))
}

async function avisosDelDia() {
  const { data } = await db.rpc('telegram_avisos')
  type Aviso = { punto_id: number; punto: string; negocio: string; chats: number[]; items: Linea[] }
  for (const a of (data as Aviso[] | null) ?? []) {
    const texto = [
      `⚠️ <b>Poco inventario en ${html(a.punto)}</b> · ${html(a.negocio)}`,
      '',
      ...a.items.map(
        (l) => `• ${html(l.nombre)}: hay ${cantidad(l.hay, l.unidad)} (mínimo ${cantidad(l.minimo ?? 0, l.unidad)}) → pedir <b>${cantidad(l.cantidad, l.unidad)}</b>`,
      ),
      '',
      '¿Creo el pedido?',
    ].join('\n')
    for (const chat of a.chats) await enviar(chat, texto, [[{ text: '🛒 Sí, crear pedido', callback_data: `p:${a.punto_id}` }]])
  }
}

type Update = {
  message?: { chat: { id: number; type: string }; from?: { first_name?: string }; text?: string }
  callback_query?: { id: string; data?: string; message?: { chat: { id: number }; message_id: number } }
}

async function atender(u: Update) {
  if (u.message?.text) {
    const chat = u.message.chat.id
    if (u.message.chat.type !== 'private') return
    const [cmd, codigo] = u.message.text.trim().split(/\s+/)
    if (cmd === '/start' && codigo && /^[0-9a-f]{18}$/.test(codigo)) {
      const { data: negocio } = await db.rpc('telegram_vincular', {
        p_codigo: codigo,
        p_chat: chat,
        p_nombre: u.message.from?.first_name ?? '',
      })
      if (negocio)
        return enviar(
          chat,
          `✅ Listo, quedaste conectado a <b>${html(String(negocio))}</b>.\n\nTe escribo aquí cuando un cajero pida inventario y cada mañana si algo está por acabarse.`,
        )
      return enviar(chat, 'Ese código ya venció o ya se usó. En VendiMax ve a Configuración → Avisos por Telegram y toca “Conectar” otra vez.')
    }
    return enviar(
      chat,
      'Hola 👋 Soy el bot de avisos de VendiMax.\n\nPara conectarme a tu negocio, entra a VendiMax desde el computador: Configuración → Avisos por Telegram → “Conectar Telegram”.',
    )
  }

  const q = u.callback_query
  if (!q?.data || !q.message) return
  const chat = q.message.chat.id
  const msg = q.message.message_id
  const [tipo, idTexto] = q.data.split(':')
  const id = Number(idTexto)
  if (!Number.isSafeInteger(id)) return tg('answerCallbackQuery', { callback_query_id: q.id })

  const { data } =
    tipo === 'p'
      ? await db.rpc('telegram_crear_desde_aviso', { p_chat: chat, p_punto: id })
      : await db.rpc('telegram_accion', {
          p_chat: chat,
          p_id: id,
          p_accion: tipo === 'a' ? 'aprobar' : tipo === 'r' ? 'rechazar' : tipo === 'l' ? 'llego' : '',
        })
  const r = (data ?? { ok: false, error: 'No se pudo.' }) as { ok: boolean; error?: string; solicitud?: Solicitud }
  await tg('answerCallbackQuery', {
    callback_query_id: q.id,
    text: r.ok ? 'Listo ✅' : (r.error ?? 'No se pudo').slice(0, 190),
    show_alert: !r.ok,
  })
  // Aun si falló (p. ej. otro jefe ya respondió), el mensaje se actualiza con el estado real
  if (r.solicitud) {
    if (tipo === 'p') await enviar(chat, textoSolicitud(r.solicitud), botonesSolicitud(r.solicitud))
    else await editar(chat, msg, textoSolicitud(r.solicitud), botonesSolicitud(r.solicitud))
  }
}

Deno.serve(async (req) => {
  if (!TOKEN) return new Response('Falta TELEGRAM_BOT_TOKEN', { status: 503 })
  const url = new URL(req.url)

  if (req.method === 'GET' && url.searchParams.has('configurar')) {
    const r = await tg('setWebhook', {
      url: URL_FUNCION,
      secret_token: await secreto(),
      allowed_updates: ['message', 'callback_query'],
    })
    return Response.json({ ok: r.ok === true, detalle: r.description ?? null })
  }
  if (req.method !== 'POST') return new Response('VendiMax', { status: 200 })

  let cuerpo: Record<string, unknown>
  try {
    cuerpo = await req.json()
  } catch {
    return new Response('JSON inválido', { status: 400 })
  }

  try {
    if (req.headers.has('x-telegram-bot-api-secret-token')) {
      if (req.headers.get('x-telegram-bot-api-secret-token') !== (await secreto())) return new Response('No', { status: 401 })
      await atender(cuerpo as Update)
    } else if (!req.headers.get('x-vendimax-interno') || req.headers.get('x-vendimax-interno') !== (await secretoInterno())) {
      return new Response('No', { status: 401 })
    } else if (cuerpo.tipo === 'solicitud' && Number.isSafeInteger(cuerpo.id)) {
      await avisarSolicitud(cuerpo.id as number)
    } else if (cuerpo.tipo === 'avisos') {
      await avisosDelDia()
    } else {
      return new Response('No', { status: 400 })
    }
  } catch (e) {
    console.error(e)
  }
  // A Telegram siempre 200: si no, reintenta el mismo mensaje una y otra vez
  return new Response('ok')
})
