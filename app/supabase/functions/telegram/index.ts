// Bot de Telegram de VendiMax: avisos para el jefe y ventas por audio para los cajeros (con soporte de bot propio por negocio).
// Recibe:
//  1. Mensajes y botones de Telegram (webhook general o ?bot=<negocio_id> para el bot propio de un negocio).
//     Telegram manda el header X-Telegram-Bot-Api-Secret-Token, calculado con el token de ese bot.
//  2. {"accion":"configurar_bot","negocioId":N,"token":"..."} desde la web (con el JWT del dueño/admin en Authorization):
//     valida el token con Telegram (getMe), configura su webhook ?bot=N y lo guarda en private.telegram_bot.
//  3. {"tipo":"solicitud"|"avisos"|"cierre"|"anulada"|"resumen"} desde triggers y pg_cron de la base (con x-vendimax-interno).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'

const TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? ''
const APP = Deno.env.get('VENDIMAX_URL') ?? 'https://vendimax.andresgomax0411.workers.dev'
const URL_FUNCION = `${Deno.env.get('SUPABASE_URL')}/functions/v1/telegram`
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

type Linea = { nombre: string; unidad: 'g' | 'ml' | 'unidad'; cantidad: number; hay: number; minimo?: number }
type Solicitud = {
  id: number
  estado: 'pendiente' | 'aprobada' | 'rechazada' | 'comprada'
  origen: 'caja' | 'aviso'
  nota: string
  negocio: string
  slug: string
  punto: string
  bot_token?: string | null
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

async function secreto(token = TOKEN): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`vendimax-webhook:${token}`))
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48)
}

async function tg(metodo: string, cuerpo: Record<string, unknown>, token = TOKEN) {
  const tk = token || TOKEN
  const r = await fetch(`https://api.telegram.org/bot${tk}/${metodo}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  })
  const j = await r.json().catch(() => ({}))
  if (!j.ok) console.error(`Telegram ${metodo}:`, j.description ?? r.status)
  return j
}

const enviar = (chat: number, texto: string, botones?: Boton[][], token = TOKEN) =>
  tg(
    'sendMessage',
    {
      chat_id: chat,
      text: texto,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(botones && botones.length ? { reply_markup: { inline_keyboard: botones } } : {}),
    },
    token,
  )

const editar = (chat: number, mensaje: number, texto: string, botones?: Boton[][], token = TOKEN) =>
  tg(
    'editMessageText',
    {
      chat_id: chat,
      message_id: mensaje,
      text: texto,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: botones ?? [] },
    },
    token,
  )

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

// ───────────── Lo que llega de la base ─────────────

async function avisarSolicitud(id: number) {
  const { data } = await db.rpc('telegram_solicitud', { p_id: id, p_avisar: true })
  const s = data as Solicitud | null
  if (!s) return
  const tk = s.bot_token || TOKEN
  for (const chat of s.chats) await enviar(chat, `🔔 ${textoSolicitud(s)}`, botonesSolicitud(s), tk)
}

async function avisosDelDia() {
  const { data } = await db.rpc('telegram_avisos')
  type Aviso = { punto_id: number; punto: string; negocio: string; bot_token?: string | null; chats: number[]; items: Linea[] }
  for (const a of (data as Aviso[] | null) ?? []) {
    const tk = a.bot_token || TOKEN
    const texto = [
      `⚠️ <b>Poco inventario en ${html(a.punto)}</b> · ${html(a.negocio)}`,
      '',
      ...a.items.map(
        (l) => `• ${html(l.nombre)}: hay ${cantidad(l.hay, l.unidad)} (mínimo ${cantidad(l.minimo ?? 0, l.unidad)}) → pedir <b>${cantidad(l.cantidad, l.unidad)}</b>`,
      ),
      '',
      '¿Creo el pedido?',
    ].join('\n')
    for (const chat of a.chats) await enviar(chat, texto, [[{ text: '🛒 Sí, crear pedido', callback_data: `p:${a.punto_id}` }]], tk)
  }
}

// Aviso inmediato: un insumo acaba de quedar en su mínimo (lo dispara el movimiento de stock)
async function avisarStockBajo(punto: number, insumo: number) {
  const { data } = await db.rpc('telegram_stock_bajo', { p_punto: punto, p_insumo: insumo })
  type Plan = { consumo_dia?: number; dias_entrega?: number | null; fecha_minimo?: string | null; comprar_antes?: string | null }
  type Bajo = { punto_id: number; punto: string; negocio: string; bot_token?: string | null; chats: number[]; hoy?: string; item: Linea & Plan }
  const b = data as Bajo | null
  if (!b) return
  const l = b.item
  // Fecha límite: el día que llega al mínimo menos los días que tarda el proveedor
  const limite = l.comprar_antes && b.hoy && l.comprar_antes <= b.hoy ? '⏰ <b>¡Compra hoy mismo!</b>' : l.comprar_antes ? `⏰ Compra antes del <b>${fechaLarga(l.comprar_antes)}</b>` : null
  const texto = lineas([
    `🚨 <b>Se está acabando: ${html(l.nombre)}</b>`,
    `${html(b.punto)} · ${html(b.negocio)}`,
    '',
    `Hay ${cantidad(l.hay, l.unidad)} (mínimo ${cantidad(l.minimo ?? 0, l.unidad)})`,
    l.consumo_dia ? `Gastan ~${cantidad(l.consumo_dia, l.unidad)} al día` : null,
    l.fecha_minimo ? `Llegan al mínimo el ${fechaLarga(l.fecha_minimo)}${l.dias_entrega ? ` y el proveedor tarda ${l.dias_entrega} ${l.dias_entrega === 1 ? 'día' : 'días'}` : ''}` : null,
    limite,
    `→ pedir <b>${cantidad(l.cantidad, l.unidad)}</b>`,
    '',
    '¿Creo el pedido con todo lo que está en el mínimo?',
  ])
  for (const chat of b.chats)
    await enviar(chat, texto, [[{ text: '🛒 Sí, crear pedido', callback_data: `p:${b.punto_id}` }]], b.bot_token || TOKEN)
}

// Mensaje de la mañana (7:05 de cada negocio): hora caliente y floja de hoy según el historial de ventas,
// top productos de la semana, qué comprar y qué se puede dañar
async function planDiario() {
  const { data } = await db.rpc('telegram_plan_diario')
  type Hora = { hora: number; promedio: number }
  type Plan = {
    negocio: string; bot_token?: string | null; chats: number[]; pais?: string; hoy: string
    horas: { mismo_dia: boolean; calientes: Hora[]; flojas: Hora[] }
    top: { nombre: string; cantidad: number }[]
    compras: { punto: string; nombre: string; unidad: Linea['unidad']; hay: number; pedir: number; comprar_antes: string }[]
    danos: { punto: string; nombre: string; unidad: Linea['unidad']; sobraria: number; vence: string }[]
  }
  const franja = (h: number) => `${((h + 11) % 12) + 1}${h < 12 ? ' a. m.' : ' p. m.'} – ${((h + 12) % 12) + 1}${h + 1 < 12 || h + 1 === 24 ? ' a. m.' : ' p. m.'}`
  for (const p of (data as Plan[] | null) ?? []) {
    const varios = new Set([...p.compras, ...p.danos].map((x) => x.punto)).size > 1
    const donde = (punto: string) => (varios ? ` (${html(punto)})` : '')
    const dia = fechaLarga(p.hoy)
    const texto = lineas([
      `☀️ <b>Plan de hoy</b> · ${html(p.negocio)}`,
      dia.charAt(0).toUpperCase() + dia.slice(1),
      p.horas.calientes.length > 0 && '',
      p.horas.calientes.length > 0 && `🔥 <b>Hora caliente</b>${p.horas.mismo_dia ? ' (este día de la semana)' : ''}:`,
      ...p.horas.calientes.map((h) => `• ${franja(h.hora)}: ~${pesos(h.promedio, p.pais)}`),
      p.horas.flojas.length > 0 && `🧊 <b>Horas flojas</b> (buenas para una promo):`,
      ...p.horas.flojas.map((h) => `• ${franja(h.hora)}: ~${pesos(h.promedio, p.pais)}`),
      p.top.length > 0 && '',
      p.top.length > 0 && `⭐ <b>Lo más vendido</b> (7 días): ${p.top.map((t) => `${html(t.nombre)} (${numero(t.cantidad)})`).join(', ')}`,
      p.compras.length > 0 && '',
      p.compras.length > 0 && '🛒 <b>Comprar pronto</b>:',
      ...p.compras.map((c) => `• ${html(c.nombre)}${donde(c.punto)}: pedir ${cantidad(c.pedir, c.unidad)} ${c.comprar_antes <= p.hoy ? '— <b>hoy</b>' : `antes del ${fechaLarga(c.comprar_antes)}`}`),
      p.danos.length > 0 && '',
      p.danos.length > 0 && '🥀 <b>Se puede dañar</b> (no alcanza a gastarse):',
      ...p.danos.map((d) => `• ${html(d.nombre)}${donde(d.punto)}: sobrarían ~${cantidad(d.sobraria, d.unidad)}, vence el ${fechaLarga(d.vence)}`),
    ])
    for (const chat of p.chats) await enviar(chat, texto, undefined, p.bot_token || TOKEN)
  }
}

// ───────────── Cierre, venta anulada y resumen del día (jefe) ─────────────

const ZONA = 'America/Bogota'
const hora = (iso: string, zona = ZONA) =>
  new Date(iso).toLocaleTimeString('es-CO', { timeZone: zona, hour: 'numeric', minute: '2-digit' })
const fechaLarga = (dia: string) =>
  new Date(`${dia}T12:00:00Z`).toLocaleDateString('es-CO', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
const lineas = (l: (string | false | null | undefined)[]) =>
  l.filter((x) => x !== false && x !== null && x !== undefined).join('\n').replace(/\n{3,}/g, '\n\n').trim()

function pagos(m: Record<string, number>, pais?: string) {
  return Object.entries(m)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => {
      const [metodo, cuenta] = k.split(/:(.*)/s)
      return `${etiquetaPago(metodo, cuenta)} ${pesos(v, pais)}`
    })
    .join(' · ')
}

function cuadre(diferencia: number, pais?: string) {
  if (Math.abs(diferencia) < 1) return '✅ Cuadró'
  return diferencia < 0 ? `🔴 Faltaron ${pesos(-diferencia, pais)}` : `🟡 Sobraron ${pesos(diferencia, pais)}`
}

function despues(desde: string, hasta: string) {
  const min = Math.max(0, Math.round((new Date(hasta).getTime() - new Date(desde).getTime()) / 60000))
  if (min < 60) return `${min} min después`
  if (min < 48 * 60) return `${Math.round(min / 60)} h después`
  return `${Math.round(min / 1440)} días después`
}

async function avisarCierre(id: number) {
  const { data } = await db.rpc('telegram_cierre', { p_id: id })
  type Cierre = {
    negocio: string; bot_token?: string | null; punto: string; hecho_por: string; desde: string; hasta: string
    ventas: number; total: number; por_metodo: Record<string, number>; esperado: number; contado: number
    diferencia: number; anuladas: number; anulado_total: number; nota: string; chats: number[]; pais?: string; zona?: string
  }
  const c = data as Cierre | null
  if (!c) return
  const tk = c.bot_token || TOKEN
  const $ = (n: number) => pesos(n, c.pais)
  const texto = lineas([
    `🧾 <b>Cierre de caja · ${html(c.punto)}</b> · ${html(c.negocio)}`,
    `${html(c.hecho_por)} · de ${hora(c.desde, c.zona)} a ${hora(c.hasta, c.zona)}`,
    '',
    `Ventas: <b>${c.ventas}</b> por <b>${$(c.total)}</b>`,
    c.ventas > 0 && pagos(c.por_metodo, c.pais),
    '',
    `Efectivo esperado ${$(c.esperado)} · contado ${$(c.contado)}`,
    `<b>${cuadre(c.diferencia, c.pais)}</b>`,
    c.anuladas > 0 && `❌ Anuladas en el turno: ${c.anuladas} (${$(c.anulado_total)})`,
    c.nota && `📝 ${html(c.nota)}`,
  ])
  for (const chat of c.chats) await enviar(chat, texto, undefined, tk)
}

async function avisarAnulada(id: number) {
  const { data } = await db.rpc('telegram_anulada', { p_id: id })
  type Anulada = {
    negocio: string; bot_token?: string | null; punto: string; numero: string; total: number; metodo: string
    fecha: string; anulado_en: string; vendio: string | null; anulo: string | null
    items: { nombre: string; cantidad: number }[]; anuladas_hoy: number
    chats: number[]; cuenta?: string | null; pais?: string; zona?: string
  }
  const a = data as Anulada | null
  if (!a) return
  const tk = a.bot_token || TOKEN
  const texto = lineas([
    `❌ <b>Venta anulada · ${html(a.punto)}</b> · ${html(a.negocio)}`,
    `${html(a.numero)} · <b>${pesos(a.total, a.pais)}</b> · ${html(etiquetaPago(a.metodo, a.cuenta))}`,
    '',
    ...a.items.map((i) => `• ${numero(i.cantidad)} × ${html(i.nombre)}`),
    '',
    `Vendida a las ${hora(a.fecha, a.zona)}${a.vendio ? ` por ${html(a.vendio)}` : ''}`,
    `Anulada a las ${hora(a.anulado_en, a.zona)} por ${a.anulo ? html(a.anulo) : 'el dueño (web)'} (${despues(a.fecha, a.anulado_en)})`,
    a.anuladas_hoy > 1 && `⚠️ Hoy van ${a.anuladas_hoy} anuladas en ${html(a.punto)}`,
  ])
  for (const chat of a.chats) await enviar(chat, texto, undefined, tk)
}

async function resumenDiario() {
  const { data } = await db.rpc('telegram_resumen_diario')
  type ResumenDia = {
    negocio: string; bot_token?: string | null; chats: number[]; dia: string; ventas: number; total: number
    semana_pasada: number | null; puntos: { punto: string; ventas: number; total: number }[]
    metodos: Record<string, number>; estrella: { nombre: string; cantidad: number } | null
    anuladas: number; anulado_total: number; cierres: { punto: string; diferencia: number }[]
    sin_cierre: string[]; pais?: string
  }
  for (const r of (data as ResumenDia[] | null) ?? []) {
    const tk = r.bot_token || TOKEN
    const cambio = r.semana_pasada ? Math.round(((r.total - r.semana_pasada) / r.semana_pasada) * 100) : null
    const dia = fechaLarga(r.dia)
    const texto = lineas([
      `📊 <b>Resumen de ayer</b> · ${html(r.negocio)}`,
      dia.charAt(0).toUpperCase() + dia.slice(1),
      '',
      `Vendieron <b>${pesos(r.total, r.pais)}</b> en ${r.ventas} ${r.ventas === 1 ? 'venta' : 'ventas'}`,
      cambio !== null && `${cambio >= 0 ? '📈' : '📉'} ${cambio >= 0 ? '+' : ''}${cambio} % frente al mismo día de la semana pasada`,
      r.puntos.length > 1 && '',
      ...(r.puntos.length > 1 ? r.puntos.map((p) => `• ${html(p.punto)}: ${pesos(p.total, r.pais)} (${p.ventas})`) : []),
      '',
      r.ventas > 0 && `Pagos: ${pagos(r.metodos, r.pais)}`,
      r.estrella && `⭐ Lo más vendido: ${html(r.estrella.nombre)} (${numero(r.estrella.cantidad)})`,
      r.anuladas > 0 && `❌ Anuladas: ${r.anuladas} (${pesos(r.anulado_total, r.pais)})`,
      r.cierres.length > 0 && `🧾 Cierres: ${r.cierres.map((c) => `${html(c.punto)} ${cuadre(c.diferencia, r.pais)}`).join(' · ')}`,
      r.sin_cierre.length > 0 && `⚠️ Sin cierre de caja: ${r.sin_cierre.map(html).join(', ')}`,
    ])
    for (const chat of r.chats) await enviar(chat, texto, undefined, tk)
  }
}

// ───────────── Ventas por audio y texto ─────────────

const GEMINI_KEY = Deno.env.get('GEMINI_API_KEY') ?? ''
const GEMINI_MODELO = Deno.env.get('GEMINI_MODELO') ?? 'gemini-3.5-flash-lite'
const METODOS: Record<string, string> = {
  efectivo: '💵 Efectivo',
  nequi: 'Nequi',
  daviplata: 'DaviPlata',
  transferencia: 'Transferencia',
  tarjeta_debito: '💳 Tarjeta débito',
  tarjeta_credito: '💳 Tarjeta crédito',
}
function etiquetaPago(metodo: string, cuenta?: string | null) {
  if (metodo === 'nequi' || metodo === 'daviplata') return `Transferencia · ${METODOS[metodo]}`
  if (metodo === 'transferencia') return cuenta ? `Transferencia · ${cuenta}` : 'Transferencia'
  return METODOS[metodo] ?? metodo
}
type Producto = { id: number; nombre: string; categoria: string; precio: number }
type NegocioCorto = { id: number; nombre: string }
type Resumen = {
  error?: string
  negocioId?: number
  negocio?: string
  punto?: string
  metodo: string | null
  cuenta?: string | null
  cuentas?: string[]
  pais?: string
  items: { nombre: string; cantidad: number; precio: number }[]
  total: number
}
const pesos = (n: number, pais?: string) =>
  pais === 'MX'
    ? `$${n.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
    : `$${Math.round(n).toLocaleString('es-CO')}`

const GEMINI_RESPALDO = Deno.env.get('GEMINI_RESPALDO') ?? 'gemini-flash-latest'
class GeminiOcupado extends Error {}
async function llamarGemini(cuerpo: string) {
  const modelos = [...new Set([GEMINI_MODELO, GEMINI_RESPALDO])]
  const limite = Date.now() + 40_000
  let ultimo = ''
  for (const modelo of modelos) {
    for (let intento = 0; intento < 3; intento++) {
      if (intento) await new Promise((ok) => setTimeout(ok, 1500 * intento))
      const queda = limite - Date.now()
      if (queda < 5000) throw new GeminiOcupado(`Gemini ocupado (sin tiempo). ${ultimo}`)
      let r: Response
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': GEMINI_KEY, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(Math.min(20000, queda)),
          body: cuerpo,
        })
      } catch (e) {
        ultimo = `${modelo}: ${e}`
        continue
      }
      if (r.ok) return await r.json()
      ultimo = `${modelo} ${r.status}: ${(await r.text()).slice(0, 200)}`
      if (r.status === 404) break
      if (r.status !== 429 && r.status < 500) throw new Error(`Gemini ${ultimo}`)
    }
    console.error(`Gemini sin respuesta, paso al siguiente modelo. ${ultimo}`)
  }
  throw new GeminiOcupado(`Gemini ocupado. ${ultimo}`)
}

async function entender(menu: Producto[], parte: Record<string, unknown>, pais: string, cuentas: string[], nombreNegocio: string) {
  const lista = menu.map((p) => `${p.id} | ${p.nombre} | ${p.categoria} | ${p.precio}`).join('\n')
  const mx = pais === 'MX'
  const instruccion = [
    `Eres el asistente de caja del negocio "${nombreNegocio}" en ${mx ? 'México' : 'Colombia'}. El operador cuenta en español lo que vendió.`,
    'Devuelve SOLO productos de este menú (id | nombre | categoría | precio), eligiendo el más parecido a lo que dijo:',
    lista,
    'Reglas: si no dice cantidad es 1 ("dos tacos" = 2). Ignora lo que no esté en el menú y ponlo en noEncontrados.',
    mx
      ? 'metodo: efectivo, transferencia (también SPEI, "le transferí", "por transferencia"), tarjeta_debito, tarjeta_credito;'
      : 'metodo: efectivo, nequi, daviplata, transferencia (también Bre-B, llave o "transferí"), tarjeta_debito, tarjeta_credito;',
    '"tarjeta" sin decir cuál = tarjeta; si no dijo cómo pagó = null. No inventes nada.',
    cuentas.length
      ? `cuenta: solo si es transferencia y dijo a qué cuenta o banco llegó, la de esta lista escrita igual: ${cuentas.join(' | ')}. Si no, null.`
      : 'cuenta: null.',
  ].join('\n')
  const cuerpo = JSON.stringify({
    systemInstruction: { parts: [{ text: instruccion }] },
    contents: [{ role: 'user', parts: [parte] }],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 800,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          escuchado: { type: 'STRING' },
          items: {
            type: 'ARRAY',
            items: { type: 'OBJECT', properties: { productoId: { type: 'INTEGER' }, cantidad: { type: 'INTEGER' } }, required: ['productoId', 'cantidad'] },
          },
          metodo: { type: 'STRING', nullable: true, enum: ['efectivo', 'nequi', 'daviplata', 'transferencia', 'tarjeta_debito', 'tarjeta_credito', 'tarjeta'] },
          cuenta: { type: 'STRING', nullable: true },
          noEncontrados: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['escuchado', 'items'],
      },
    },
  })
  const j = await llamarGemini(cuerpo)
  const texto = j.candidates?.[0]?.content?.parts?.map((x: { text?: string }) => x.text ?? '').join('') ?? '{}'
  return JSON.parse(texto) as {
    escuchado?: string
    items?: { productoId: number; cantidad: number }[]
    metodo?: string | null
    cuenta?: string | null
    noEncontrados?: string[]
  }
}

const faltaCuenta = (b: Resumen) => b.metodo === 'transferencia' && !b.cuenta && (b.cuentas?.length ?? 0) > 0

function textoBorrador(b: Resumen, escuchado?: string, faltan?: string[]) {
  const encabezado = b.negocio ? `🏪 <b>${html(b.negocio)}${b.punto ? ` · ${html(b.punto)}` : ''}</b>` : '🧾 <b>Venta por registrar</b>'
  return [
    encabezado,
    ...(escuchado ? [`🎧 <i>${html(escuchado.slice(0, 300))}</i>`, ''] : ['']),
    '🧾 <b>Venta por registrar</b>',
    ...b.items.map((l) => `• ${l.cantidad} × ${html(l.nombre)} — ${pesos(l.cantidad * l.precio, b.pais)}`),
    `<b>Total: ${pesos(b.total, b.pais)}</b>`,
    ...(faltan?.length ? ['', `⚠️ No está en el menú: ${html(faltan.join(', '))}`] : []),
    '',
    !b.metodo
      ? '¿Cómo pagó?'
      : b.metodo === 'tarjeta'
        ? '¿Débito o crédito?'
        : faltaCuenta(b)
          ? '¿A qué cuenta llegó la transferencia?'
          : `Pago: ${html(etiquetaPago(b.metodo, b.cuenta))}. ¿La registro?`,
  ].join('\n')
}

const enFilas = (bs: Boton[]) => bs.reduce<Boton[][]>((f, b, i) => (i % 2 ? f[f.length - 1].push(b) : f.push([b]), f), [])

function botonesCambiarNegocio(negocios?: NegocioCorto[], actualId?: number): Boton[][] {
  const otros = (negocios ?? []).filter((n) => n.id !== actualId)
  if (!otros.length) return []
  return enFilas(otros.slice(0, 6).map((n) => ({ text: `🔄 Cambiar a ${n.nombre}`, callback_data: `n:${n.id}` })))
}

function botonesBorrador(b: Resumen): Boton[][] {
  if (!b.metodo)
    return [
      [{ text: METODOS.efectivo, callback_data: 'm:efectivo' }, { text: '💳 Tarjeta', callback_data: 'm:tarjeta' }],
      [{ text: '🏦 Transferencia', callback_data: 'm:transferencia' }, { text: '❌ Cancelar', callback_data: 'x:0' }],
    ]
  if (b.metodo === 'tarjeta')
    return [
      [{ text: '💳 Débito', callback_data: 'm:tarjeta_debito' }, { text: '💳 Crédito', callback_data: 'm:tarjeta_credito' }],
      [{ text: '❌ Cancelar', callback_data: 'x:0' }],
    ]
  if (faltaCuenta(b))
    return [
      ...enFilas((b.cuentas ?? []).slice(0, 12).map((c, i) => ({ text: c, callback_data: `k:${i}` }))),
      [{ text: '↩️ Cambiar pago', callback_data: 'm:otro' }, { text: '❌ Cancelar', callback_data: 'x:0' }],
    ]
  return [
    [{ text: '✅ Registrar venta', callback_data: 'v:0' }],
    [{ text: '↩️ Cambiar pago', callback_data: 'm:otro' }, { text: '❌ Cancelar', callback_data: 'x:0' }],
  ]
}

async function descargarAudio(fileId: string, token: string): Promise<string | null> {
  const f = await tg('getFile', { file_id: fileId }, token)
  const ruta = f.result?.file_path
  if (!ruta || (f.result?.file_size ?? 0) > 5_000_000) return null
  const r = await fetch(`https://api.telegram.org/file/bot${token || TOKEN}/${ruta}`)
  if (!r.ok) return null
  const bytes = new Uint8Array(await r.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

async function responderEstadoChat(chat: number, negocioBot: number | null, token: string) {
  const { data } = await db.rpc('telegram_estado_chat', { p_chat: chat, p_negocio: negocioBot })
  const est = data as {
    actual: { id: number; nombre: string; punto: string; operador: string; esJefe: boolean; ejemplo: string } | null
    negocios: NegocioCorto[]
  } | null
  if (est?.actual) {
    const a = est.actual
    return enviar(
      chat,
      [
        `🏪 Estás hablando con <b>${html(a.nombre)}</b> (${html(a.punto)}).`,
        '',
        `Mándame un <b>audio</b> o escríbeme una venta, por ejemplo: <i>${html(a.ejemplo)}</i>. Te muestro lo que entendí y tú confirmas.`,
        ...(est.negocios.length > 1 ? ['', '¿Quieres hablar con otro de tus negocios conectados? Toca abajo:'] : []),
      ].join('\n'),
      botonesCambiarNegocio(est.negocios, a.id),
      token,
    )
  }
  return enviar(
    chat,
    'Hola 👋 Soy el bot de VendiMax.\n\n• Si eres <b>jefe</b>: conéctame desde el computador en Configuración → Avisos por Telegram.\n• Si eres <b>cajero</b>: en la caja del celular toca ≡ → “Conectar mi Telegram”, y después me mandas audios con las ventas.',
    undefined,
    token,
  )
}

async function ventaPorMensaje(chat: number, m: NonNullable<Update['message']>, negocioBot: number | null, token: string): Promise<boolean> {
  const { data: cat } = await db.rpc('telegram_catalogo', { p_chat: chat, p_negocio: negocioBot })
  if (!cat) return false
  const c = cat as {
    error?: string
    negocioId: number
    negocio: string
    cajero: string
    punto: string
    productos: Producto[]
    pais?: string
    cuentas?: string[]
    ejemplo?: string
    negocios?: NegocioCorto[]
  }
  const pais = c.pais ?? 'CO'
  const cuentas = Array.isArray(c.cuentas) ? c.cuentas : []
  const botonesCambio = botonesCambiarNegocio(c.negocios, c.negocioId)
  if (c.error) return (await enviar(chat, `⏳ ${html(c.error)}`, botonesCambio, token), true)
  if (!GEMINI_KEY) return (await enviar(chat, 'Las ventas por audio todavía no están activadas. Registra la venta en la app.', botonesCambio, token), true)
  if (c.productos.length === 0)
    return (
      await enviar(
        chat,
        `🏪 <b>${html(c.negocio)} · ${html(c.punto)}</b>\n\nEste negocio todavía no tiene productos activos en el menú. Créalos en VendiMax → Productos.`,
        botonesCambio,
        token,
      ),
      true
    )

  const audio = m.voice ?? m.audio
  if (audio && (audio.duration ?? 0) > 90) return (await enviar(chat, 'El audio es muy largo. Mándalo de menos de 1 minuto y medio.', undefined, token), true)
  await tg('sendChatAction', { chat_id: chat, action: 'typing' }, token)
  let entendido
  try {
    if (audio) {
      const datos = await descargarAudio(audio.file_id, token)
      if (!datos) return (await enviar(chat, 'No pude bajar el audio. Mándalo otra vez.', undefined, token), true)
      entendido = await entender(c.productos, { inlineData: { mimeType: audio.mime_type ?? 'audio/ogg', data: datos } }, pais, cuentas, c.negocio)
    } else {
      entendido = await entender(c.productos, { text: (m.text ?? '').slice(0, 500) }, pais, cuentas, c.negocio)
    }
  } catch (e) {
    console.error(e)
    const ocupado = e instanceof GeminiOcupado
    return (
      await enviar(
        chat,
        ocupado
          ? '⏳ La inteligencia artificial está muy ocupada en este momento. Mándalo otra vez en un minuto o registra la venta en la app.'
          : 'No pude entender el mensaje en este momento. Inténtalo otra vez o registra la venta en la app.',
        botonesCambio,
        token,
      ),
      true
    )
  }

  // Si solo saludó ("hola", "buenas") sin mencionar productos, mostrarle con qué negocio está hablando y los botones de cambio
  if ((entendido.items ?? []).length === 0 && (entendido.noEncontrados ?? []).length === 0) {
    await responderEstadoChat(chat, negocioBot, token)
    return true
  }

  const { data } = await db.rpc('telegram_borrador_guardar', {
    p_chat: chat,
    p_items: entendido.items ?? [],
    p_metodo: entendido.metodo ?? null,
    p_cuenta: entendido.cuenta ?? null,
    p_negocio: negocioBot,
  })
  const b = data as Resumen
  if (!b || b.error) {
    const enc = `🏪 <b>${html(c.negocio)} · ${html(c.punto)}</b>\n`
    const oido = entendido.escuchado ? `🎧 <i>${html(entendido.escuchado.slice(0, 300))}</i>\n\n` : '\n'
    return (await enviar(chat, `${enc}${oido}${html(b?.error ?? 'No entendí qué se vendió.')}`, botonesCambio, token), true)
  }
  await enviar(chat, textoBorrador(b, entendido.escuchado, entendido.noEncontrados), [...botonesBorrador(b), ...botonesCambio], token)
  return true
}

async function botonVenta(chat: number, msg: number, qid: string, tipo: string, valor: string, negocioBot: number | null, token: string) {
  if (tipo === 'n') {
    const idNeg = Number(valor)
    const { data } = await db.rpc('telegram_elegir_negocio', { p_chat: chat, p_negocio: idNeg })
    const r = data as {
      error?: string
      actual?: { id: number; nombre: string; punto: string; ejemplo: string }
      negocios?: NegocioCorto[]
    } | null
    if (!r || r.error || !r.actual) {
      return tg('answerCallbackQuery', { callback_query_id: qid, text: r?.error ?? 'No se pudo cambiar', show_alert: true }, token)
    }
    await tg('answerCallbackQuery', { callback_query_id: qid, text: `Cambiado a ${r.actual.nombre} ✅` }, token)
    return editar(
      chat,
      msg,
      [
        `🏪 Ahora estás hablando con <b>${html(r.actual.nombre)}</b> (${html(r.actual.punto)}).`,
        '',
        `Mándame un <b>audio</b> o escríbeme una venta, por ejemplo: <i>${html(r.actual.ejemplo)}</i>.`,
      ].join('\n'),
      botonesCambiarNegocio(r.negocios, r.actual.id),
      token,
    )
  }
  if (tipo === 'x') {
    await db.rpc('telegram_borrador_cancelar', { p_chat: chat, p_negocio: negocioBot })
    await tg('answerCallbackQuery', { callback_query_id: qid, text: 'Cancelada' }, token)
    return editar(chat, msg, '❌ Venta cancelada. No se registró nada.', undefined, token)
  }
  if (tipo === 'k') {
    const { data: actual } = await db.rpc('telegram_borrador_metodo', { p_chat: chat, p_metodo: 'transferencia', p_negocio: negocioBot })
    const cuenta = (actual as Resumen | null)?.cuentas?.[Number(valor)]
    const { data } = cuenta
      ? await db.rpc('telegram_borrador_metodo', { p_chat: chat, p_metodo: 'transferencia', p_cuenta: cuenta, p_negocio: negocioBot })
      : { data: actual }
    const b = data as Resumen | null
    if (!b || b.error) {
      await tg('answerCallbackQuery', { callback_query_id: qid, text: b?.error ?? 'No se pudo', show_alert: true }, token)
      return editar(chat, msg, html(b?.error ?? 'Esa venta ya no está.'), undefined, token)
    }
    await tg('answerCallbackQuery', { callback_query_id: qid }, token)
    return editar(chat, msg, textoBorrador(b), botonesBorrador(b), token)
  }
  if (tipo === 'm') {
    const { data } = await db.rpc('telegram_borrador_metodo', {
      p_chat: chat,
      p_metodo: valor === 'otro' ? 'ninguno' : valor,
      p_negocio: negocioBot,
    })
    const b = data as Resumen | null
    if (!b || b.error) {
      await tg('answerCallbackQuery', { callback_query_id: qid, text: b?.error ?? 'No se pudo', show_alert: true }, token)
      return editar(chat, msg, html(b?.error ?? 'Esa venta ya no está.'), undefined, token)
    }
    await tg('answerCallbackQuery', { callback_query_id: qid }, token)
    return editar(chat, msg, textoBorrador(b), botonesBorrador(b), token)
  }
  if (tipo === 'v') {
    const { data } = await db.rpc('telegram_borrador_registrar', { p_chat: chat, p_negocio: negocioBot })
    const r = (data ?? { error: 'No se pudo registrar.' }) as {
      error?: string
      negocio?: string
      punto?: string
      numero?: string
      total?: number
      metodo?: string
      cuenta?: string | null
      codigo?: string | null
      pais?: string
    }
    if (r.error) {
      await tg('answerCallbackQuery', { callback_query_id: qid, text: r.error.slice(0, 190), show_alert: true }, token)
      return editar(chat, msg, `⚠️ ${html(r.error)}`, undefined, token)
    }
    await tg('answerCallbackQuery', { callback_query_id: qid, text: 'Venta registrada ✅' }, token)
    return editar(
      chat,
      msg,
      [
        ...(r.negocio ? [`🏪 <b>${html(r.negocio)}${r.punto ? ` · ${html(r.punto)}` : ''}</b>`] : []),
        `✅ <b>Venta #${html(r.numero ?? '')} registrada</b>`,
        `${pesos(r.total ?? 0, r.pais)} · ${html(etiquetaPago(r.metodo ?? '', r.cuenta))}`,
        ...(r.codigo ? ['', `Código de sellos para el cliente: <b>${html(r.codigo)}</b>`] : []),
      ].join('\n'),
      undefined,
      token,
    )
  }
}

// ───────────── Mensajes y botones ─────────────

type Update = {
  message?: {
    chat: { id: number; type: string }
    from?: { first_name?: string }
    text?: string
    voice?: { file_id: string; duration?: number; mime_type?: string }
    audio?: { file_id: string; duration?: number; mime_type?: string }
  }
  callback_query?: { id: string; data?: string; message?: { chat: { id: number }; message_id: number } }
}

async function atender(u: Update, negocioBot: number | null, token: string) {
  const m = u.message
  if (m) {
    const chat = m.chat.id
    if (m.chat.type !== 'private') return
    const [cmd, codigo] = (m.text ?? '').trim().split(/\s+/)
    // Código de cajero: "c" + 17 hex. Como la c también es hex, si no existe como de cajero se prueba como de jefe.
    if (cmd === '/start' && codigo && /^c[0-9a-f]{17}$/.test(codigo)) {
      const { data } = await db.rpc('telegram_vincular_cajero', {
        p_codigo: codigo,
        p_chat: chat,
        p_nombre: m.from?.first_name ?? '',
        p_negocio_bot: negocioBot,
      })
      const v = data as {
        error?: string
        negocio: string
        punto: string
        cajero: string
        ejemplo?: string
        bot_token?: string | null
        jefes: number[]
      } | null
      if (v?.error) return enviar(chat, `⚠️ ${html(v.error)}`, undefined, token)
      if (v) {
        const quien = m.from?.first_name ? ` (Telegram de ${html(m.from.first_name)})` : ''
        const tkJefes = v.bot_token || token
        for (const jefe of v.jefes ?? [])
          if (jefe !== chat)
            await enviar(
              jefe,
              `🔔 <b>${html(v.cajero)}</b> conectó su Telegram${quien} para registrar ventas por audio en <b>${html(v.punto)}</b> (${html(v.negocio)}).\n\nSi no fue él o ella, desconéctalo en VendiMax → Configuración → Avisos por Telegram.`,
              undefined,
              tkJefes,
            )
        return enviar(
          chat,
          `✅ Hola ${html(v.cajero)}, quedaste conectado a la caja de <b>${html(v.punto)}</b> (<b>${html(v.negocio)}</b>).\n\nSi se te olvidó registrar una venta, mándame un <b>audio</b> o escríbeme, por ejemplo: <i>${html(v.ejemplo ?? '“dos productos del menú, pagó en efectivo”')}</i>. Te muestro lo que entendí y tú confirmas.`,
          undefined,
          token,
        )
      }
      if (!/^[0-9a-f]{18}$/.test(codigo))
        return enviar(chat, 'Ese código ya venció o ya se usó. En la caja del celular toca ≡ → “Conectar mi Telegram” otra vez.', undefined, token)
    }
    if (cmd === '/start' && codigo && /^[0-9a-f]{18}$/.test(codigo)) {
      const { data } = await db.rpc('telegram_vincular', {
        p_codigo: codigo,
        p_chat: chat,
        p_nombre: m.from?.first_name ?? '',
        p_negocio_bot: negocioBot,
      })
      const v = data as { error?: string; negocio?: string; punto?: string; ejemplo?: string } | null
      if (v?.error) return enviar(chat, `⚠️ ${html(v.error)}`, undefined, token)
      if (v?.negocio)
        return enviar(
          chat,
          [
            `✅ Listo, quedaste conectado a <b>${html(v.negocio)}</b>.`,
            '',
            '• Te escribo aquí cuando un cajero pida inventario, cuando cierren caja, cuando anulen una venta y cada mañana con el resumen.',
            `• También puedes mandarme un <b>audio</b> o texto para registrar una venta en <b>${html(v.negocio)}</b>, por ejemplo: <i>${html(v.ejemplo ?? '“dos productos del menú, pagó en efectivo”')}</i>.`,
          ].join('\n'),
          undefined,
          token,
        )
      return enviar(chat, 'Ese código ya venció o ya se usó. En VendiMax ve a Configuración → Avisos por Telegram y toca “Conectar” otra vez.', undefined, token)
    }
    if (cmd === '/negocio' || cmd === '/negocios' || cmd === '/start') {
      return responderEstadoChat(chat, negocioBot, token)
    }
    if ((m.voice || m.audio || (m.text && !m.text.startsWith('/'))) && (await ventaPorMensaje(chat, m, negocioBot, token))) return
    return responderEstadoChat(chat, negocioBot, token)
  }

  const q = u.callback_query
  if (!q?.data || !q.message) return
  const chat = q.message.chat.id
  const msg = q.message.message_id
  const [tipo, idTexto = ''] = q.data.split(':')
  if (tipo === 'm' || tipo === 'v' || tipo === 'x' || tipo === 'k' || tipo === 'n')
    return botonVenta(chat, msg, q.id, tipo, idTexto, negocioBot, token)
  const id = Number(idTexto)
  if (!Number.isSafeInteger(id)) return tg('answerCallbackQuery', { callback_query_id: q.id }, token)

  const { data } =
    tipo === 'p'
      ? await db.rpc('telegram_crear_desde_aviso', { p_chat: chat, p_punto: id })
      : await db.rpc('telegram_accion', {
          p_chat: chat,
          p_id: id,
          p_accion: tipo === 'a' ? 'aprobar' : tipo === 'r' ? 'rechazar' : tipo === 'l' ? 'llego' : '',
        })
  const r = (data ?? { ok: false, error: 'No se pudo.' }) as { ok: boolean; error?: string; solicitud?: Solicitud }
  await tg(
    'answerCallbackQuery',
    {
      callback_query_id: q.id,
      text: r.ok ? 'Listo ✅' : (r.error ?? 'No se pudo').slice(0, 190),
      show_alert: !r.ok,
    },
    token,
  )
  if (r.solicitud) {
    if (tipo === 'p') await enviar(chat, textoSolicitud(r.solicitud), botonesSolicitud(r.solicitud), token)
    else await editar(chat, msg, textoSolicitud(r.solicitud), botonesSolicitud(r.solicitud), token)
  }
}

// ───────────── Configurar bot propio desde la web (dueño o admin) ─────────────

async function configurarBotNegocio(req: Request, cuerpo: Record<string, unknown>) {
  const auth = req.headers.get('authorization') ?? ''
  const jwt = auth.replace(/^Bearer\s+/i, '').trim()
  if (!jwt) return Response.json({ ok: false, error: 'Inicia sesión otra vez.' }, { status: 401, headers: CORS })
  const { data: usr } = await db.auth.getUser(jwt)
  const uid = usr.user?.id
  const negocioId = Number(cuerpo.negocioId)
  if (!uid || !Number.isSafeInteger(negocioId)) {
    return Response.json({ ok: false, error: 'Datos no válidos.' }, { status: 400, headers: CORS })
  }
  const { data: puede } = await db.rpc('telegram_puede_configurar_bot', { p_usuario: uid, p_negocio: negocioId })
  if (!puede) {
    return Response.json({ ok: false, error: 'Solo el dueño del negocio puede configurar su bot de Telegram.' }, { status: 403, headers: CORS })
  }

  const nuevoToken = typeof cuerpo.token === 'string' ? cuerpo.token.trim() : ''
  if (!nuevoToken) {
    // Quitar el bot propio y apagar su webhook anterior si existía
    const { data: anterior } = await db.rpc('telegram_token_negocio', { p_negocio: negocioId })
    if (typeof anterior === 'string' && anterior) {
      await tg('deleteWebhook', {}, anterior).catch(() => {})
    }
    await db.rpc('telegram_guardar_bot', { p_negocio: negocioId, p_token: null })
    return Response.json({ ok: true, propio: false, username: null, nombre: null }, { headers: CORS })
  }

  if (!/^[0-9]{6,16}:[A-Za-z0-9_-]{20,100}$/.test(nuevoToken)) {
    return Response.json(
      { ok: false, error: 'Ese token no tiene el formato de @BotFather (debe verse como 123456789:ABCdef...).' },
      { status: 400, headers: CORS },
    )
  }

  const me = await tg('getMe', {}, nuevoToken)
  const username = me.result?.username as string | undefined
  const nombre = (me.result?.first_name as string | undefined) ?? ''
  if (!me.ok || !username) {
    return Response.json(
      { ok: false, error: 'Telegram rechazó ese token. Revisa que lo hayas copiado completo desde @BotFather.' },
      { status: 400, headers: CORS },
    )
  }

  const wh = await tg(
    'setWebhook',
    {
      url: `${URL_FUNCION}?bot=${negocioId}`,
      secret_token: await secreto(nuevoToken),
      allowed_updates: ['message', 'callback_query'],
    },
    nuevoToken,
  )
  if (!wh.ok) {
    return Response.json({ ok: false, error: 'No se pudo conectar el webhook en Telegram. Inténtalo de nuevo.' }, { status: 502, headers: CORS })
  }

  const { error } = await db.rpc('telegram_guardar_bot', {
    p_negocio: negocioId,
    p_username: username,
    p_nombre: nombre,
    p_token: nuevoToken,
  })
  if (error) {
    return Response.json({ ok: false, error: error.message }, { status: 500, headers: CORS })
  }
  return Response.json({ ok: true, propio: true, username, nombre }, { headers: CORS })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (!TOKEN) return new Response('Falta TELEGRAM_BOT_TOKEN', { status: 503 })
  const url = new URL(req.url)
  const botParam = url.searchParams.get('bot')
  const negocioBot = botParam && /^[0-9]{1,18}$/.test(botParam) ? Number(botParam) : null

  if (req.method === 'GET' && url.searchParams.has('configurar')) {
    let tk = TOKEN
    let destino = URL_FUNCION
    if (negocioBot) {
      const { data } = await db.rpc('telegram_token_negocio', { p_negocio: negocioBot })
      if (typeof data !== 'string' || !data) return Response.json({ ok: false, error: 'Ese negocio no tiene bot propio' }, { status: 404 })
      tk = data
      destino = `${URL_FUNCION}?bot=${negocioBot}`
    }
    const r = await tg(
      'setWebhook',
      {
        url: destino,
        secret_token: await secreto(tk),
        allowed_updates: ['message', 'callback_query'],
      },
      tk,
    )
    return Response.json({ ok: r.ok === true, detalle: r.description ?? null })
  }
  if (req.method !== 'POST') return new Response('VendiMax', { status: 200 })

  let cuerpo: Record<string, unknown>
  try {
    cuerpo = await req.json()
  } catch {
    return new Response('JSON inválido', { status: 400 })
  }

  if (cuerpo.accion === 'configurar_bot') {
    return configurarBotNegocio(req, cuerpo)
  }

  try {
    if (req.headers.has('x-telegram-bot-api-secret-token')) {
      let tk = TOKEN
      if (negocioBot) {
        const { data } = await db.rpc('telegram_token_negocio', { p_negocio: negocioBot })
        if (typeof data !== 'string' || !data) return new Response('No', { status: 404 })
        tk = data
      }
      if (req.headers.get('x-telegram-bot-api-secret-token') !== (await secreto(tk))) return new Response('No', { status: 401 })
      await atender(cuerpo as Update, negocioBot, tk)
    } else if (!req.headers.get('x-vendimax-interno') || req.headers.get('x-vendimax-interno') !== (await secretoInterno())) {
      return new Response('No', { status: 401 })
    } else if (cuerpo.tipo === 'solicitud' && Number.isSafeInteger(cuerpo.id)) {
      await avisarSolicitud(cuerpo.id as number)
    } else if (cuerpo.tipo === 'avisos') {
      await avisosDelDia()
    } else if (cuerpo.tipo === 'bajo' && Number.isSafeInteger(cuerpo.punto) && Number.isSafeInteger(cuerpo.insumo)) {
      await avisarStockBajo(cuerpo.punto as number, cuerpo.insumo as number)
    } else if (cuerpo.tipo === 'cierre' && Number.isSafeInteger(cuerpo.id)) {
      await avisarCierre(cuerpo.id as number)
    } else if (cuerpo.tipo === 'anulada' && Number.isSafeInteger(cuerpo.id)) {
      await avisarAnulada(cuerpo.id as number)
    } else if (cuerpo.tipo === 'resumen') {
      await resumenDiario()
    } else if (cuerpo.tipo === 'plan') {
      await planDiario()
    } else {
      return new Response('No', { status: 400 })
    }
  } catch (e) {
    console.error(e)
  }
  return new Response('ok')
})
