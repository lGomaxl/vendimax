// Bot de Telegram de VendiMax: avisos para el jefe y ventas por audio para los cajeros. Recibe tres cosas:
//  1. Mensajes y botones de Telegram (webhook). Telegram manda el header X-Telegram-Bot-Api-Secret-Token, que se
//     saca del token del bot: sin él no se atiende nada.
//  2. {"tipo":"solicitud","id":N} desde el trigger de la base: avisa una solicitud nueva (una sola vez).
//  3. {"tipo":"avisos"} desde pg_cron cada mañana: insumos en su mínimo (una vez por punto y día).
//  4. {"tipo":"cierre","id":N} y {"tipo":"anulada","id":N} desde triggers: cierre de caja guardado y venta anulada.
//  5. {"tipo":"resumen"} desde pg_cron a las 7 a. m.: resumen del día de operación de ayer.
// 2 a 5 llevan el header x-vendimax-interno con un secreto de Vault que el bot le pide a la base (telegram_secreto_interno).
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

// ───────────── Cierre, venta anulada y resumen del día (jefe) ─────────────

// Hora y fecha en la zona del negocio (Bogotá, CDMX…); la base manda `zona` en cada aviso
const ZONA = 'America/Bogota'
const hora = (iso: string, zona = ZONA) =>
  new Date(iso).toLocaleTimeString('es-CO', { timeZone: zona, hour: 'numeric', minute: '2-digit' })
const fechaLarga = (dia: string) =>
  new Date(`${dia}T12:00:00Z`).toLocaleDateString('es-CO', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
const lineas = (l: (string | false | null | undefined)[]) =>
  l.filter((x) => x !== false && x !== null && x !== undefined).join('\n').replace(/\n{3,}/g, '\n\n').trim()

// Claves: metodo ("efectivo", "nequi"…) o "transferencia:<cuenta>" (resumen del día)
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
    negocio: string; punto: string; hecho_por: string; desde: string; hasta: string; ventas: number; total: number
    por_metodo: Record<string, number>; esperado: number; contado: number; diferencia: number
    anuladas: number; anulado_total: number; nota: string; chats: number[]; pais?: string; zona?: string
  }
  const c = data as Cierre | null
  if (!c) return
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
  for (const chat of c.chats) await enviar(chat, texto)
}

async function avisarAnulada(id: number) {
  const { data } = await db.rpc('telegram_anulada', { p_id: id })
  type Anulada = {
    negocio: string; punto: string; numero: string; total: number; metodo: string; fecha: string; anulado_en: string
    vendio: string | null; anulo: string | null; items: { nombre: string; cantidad: number }[]; anuladas_hoy: number
    chats: number[]; cuenta?: string | null; pais?: string; zona?: string
  }
  const a = data as Anulada | null
  if (!a) return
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
  for (const chat of a.chats) await enviar(chat, texto)
}

async function resumenDiario() {
  const { data } = await db.rpc('telegram_resumen_diario')
  type Resumen = {
    negocio: string; chats: number[]; dia: string; ventas: number; total: number; semana_pasada: number | null
    puntos: { punto: string; ventas: number; total: number }[]; metodos: Record<string, number>
    estrella: { nombre: string; cantidad: number } | null; anuladas: number; anulado_total: number
    cierres: { punto: string; diferencia: number }[]; sin_cierre: string[]; pais?: string
  }
  for (const r of (data as Resumen[] | null) ?? []) {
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
    for (const chat of r.chats) await enviar(chat, texto)
  }
}

// ───────────── Ventas por audio (cajeros) ─────────────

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
// Igual que la app: Nequi/DaviPlata (ventas viejas) y transferencias con cuenta salen como "Transferencia · X"
function etiquetaPago(metodo: string, cuenta?: string | null) {
  if (metodo === 'nequi' || metodo === 'daviplata') return `Transferencia · ${METODOS[metodo]}`
  if (metodo === 'transferencia') return cuenta ? `Transferencia · ${cuenta}` : 'Transferencia'
  return METODOS[metodo] ?? metodo
}
type Producto = { id: number; nombre: string; categoria: string; precio: number }
type Resumen = {
  error?: string
  metodo: string | null
  cuenta?: string | null
  cuentas?: string[]
  pais?: string
  items: { nombre: string; cantidad: number; precio: number }[]
  total: number
}
// Moneda del país del negocio: Colombia sin centavos ($13.000), México con centavos si los hay ($89.50)
const pesos = (n: number, pais?: string) =>
  pais === 'MX'
    ? `$${n.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
    : `$${Math.round(n).toLocaleString('es-CO')}`

// Gemini a veces responde 503 ("high demand") o 429 por picos. Se reintenta con espera y, si sigue ocupado,
// se prueba un modelo de respaldo (GEMINI_RESPALDO, o gemini-flash-latest). Un 404 (modelo que no existe) salta al siguiente.
const GEMINI_RESPALDO = Deno.env.get('GEMINI_RESPALDO') ?? 'gemini-flash-latest'
class GeminiOcupado extends Error {}
async function llamarGemini(cuerpo: string) {
  const modelos = [...new Set([GEMINI_MODELO, GEMINI_RESPALDO])]
  // Tope total de 40 s: si el webhook tarda mucho, Telegram reenvía el mensaje y se procesaría dos veces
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

// Gemini escucha el audio (o lee el texto) y devuelve los productos del menú y el pago, si lo dijo
async function entender(menu: Producto[], parte: Record<string, unknown>, pais: string, cuentas: string[]) {
  const lista = menu.map((p) => `${p.id} | ${p.nombre} | ${p.categoria} | ${p.precio}`).join('\n')
  const mx = pais === 'MX'
  const instruccion = [
    `Eres el asistente de caja de un negocio en ${mx ? 'México' : 'Colombia'}. El cajero cuenta en español lo que vendió.`,
    'Devuelve SOLO productos de este menú (id | nombre | categoría | precio), eligiendo el más parecido a lo que dijo:',
    lista,
    'Reglas: si no dice cantidad es 1 ("dos hawaianas" = 2). Ignora lo que no esté en el menú y ponlo en noEncontrados.',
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

// Transferencia sin cuenta, habiendo cuentas registradas: hay que preguntar a cuál llegó
const faltaCuenta = (b: Resumen) => b.metodo === 'transferencia' && !b.cuenta && (b.cuentas?.length ?? 0) > 0

function textoBorrador(b: Resumen, escuchado?: string, faltan?: string[]) {
  return [
    ...(escuchado ? [`🎧 <i>${html(escuchado.slice(0, 300))}</i>`, ''] : []),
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

// De a dos botones por fila
const enFilas = (bs: Boton[]) => bs.reduce<Boton[][]>((f, b, i) => (i % 2 ? f[f.length - 1].push(b) : f.push([b]), f), [])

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
  // La cuenta va por su posición en la lista (callback_data tiene máximo 64 bytes)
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

async function descargarAudio(fileId: string): Promise<string | null> {
  const f = await tg('getFile', { file_id: fileId })
  const ruta = f.result?.file_path
  if (!ruta || (f.result?.file_size ?? 0) > 5_000_000) return null
  const r = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${ruta}`)
  if (!r.ok) return null
  const bytes = new Uint8Array(await r.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

// Devuelve true si el chat era de un cajero (aunque haya fallado algo); false si no es cajero
async function ventaPorMensaje(chat: number, m: NonNullable<Update['message']>): Promise<boolean> {
  const { data: cat } = await db.rpc('telegram_catalogo', { p_chat: chat })
  if (!cat) return false
  const c = cat as { error?: string; cajero: string; punto: string; productos: Producto[]; pais?: string; cuentas?: string[] }
  const pais = c.pais ?? 'CO'
  const cuentas = Array.isArray(c.cuentas) ? c.cuentas : []
  if (c.error) return (await enviar(chat, `⏳ ${html(c.error)}`), true)
  if (!GEMINI_KEY) return (await enviar(chat, 'Las ventas por audio todavía no están activadas. Registra la venta en la app.'), true)

  const audio = m.voice ?? m.audio
  if (audio && (audio.duration ?? 0) > 90) return (await enviar(chat, 'El audio es muy largo. Mándalo de menos de 1 minuto y medio.'), true)
  await tg('sendChatAction', { chat_id: chat, action: 'typing' })
  let entendido
  try {
    if (audio) {
      const datos = await descargarAudio(audio.file_id)
      if (!datos) return (await enviar(chat, 'No pude bajar el audio. Mándalo otra vez.'), true)
      entendido = await entender(c.productos, { inlineData: { mimeType: audio.mime_type ?? 'audio/ogg', data: datos } }, pais, cuentas)
    } else {
      entendido = await entender(c.productos, { text: (m.text ?? '').slice(0, 500) }, pais, cuentas)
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
      ),
      true
    )
  }

  const { data } = await db.rpc('telegram_borrador_guardar', {
    p_chat: chat,
    p_items: entendido.items ?? [],
    p_metodo: entendido.metodo ?? null,
    p_cuenta: entendido.cuenta ?? null,
  })
  const b = data as Resumen
  if (!b || b.error) {
    const oido = entendido.escuchado ? `🎧 <i>${html(entendido.escuchado.slice(0, 300))}</i>\n\n` : ''
    return (await enviar(chat, `${oido}${html(b?.error ?? 'No entendí qué se vendió.')}`), true)
  }
  await enviar(chat, textoBorrador(b, entendido.escuchado, entendido.noEncontrados), botonesBorrador(b))
  return true
}

async function botonVenta(chat: number, msg: number, qid: string, tipo: string, valor: string) {
  if (tipo === 'x') {
    await db.rpc('telegram_borrador_cancelar', { p_chat: chat })
    await tg('answerCallbackQuery', { callback_query_id: qid, text: 'Cancelada' })
    return editar(chat, msg, '❌ Venta cancelada. No se registró nada.')
  }
  if (tipo === 'k') {
    // Cuenta por posición: se lee la lista actual del negocio desde el borrador
    const { data: actual } = await db.rpc('telegram_borrador_metodo', { p_chat: chat, p_metodo: 'transferencia' })
    const cuenta = (actual as Resumen | null)?.cuentas?.[Number(valor)]
    const { data } = cuenta
      ? await db.rpc('telegram_borrador_metodo', { p_chat: chat, p_metodo: 'transferencia', p_cuenta: cuenta })
      : { data: actual }
    const b = data as Resumen | null
    if (!b || b.error) {
      await tg('answerCallbackQuery', { callback_query_id: qid, text: b?.error ?? 'No se pudo', show_alert: true })
      return editar(chat, msg, html(b?.error ?? 'Esa venta ya no está.'))
    }
    await tg('answerCallbackQuery', { callback_query_id: qid })
    return editar(chat, msg, textoBorrador(b), botonesBorrador(b))
  }
  if (tipo === 'm') {
    const { data } = await db.rpc('telegram_borrador_metodo', { p_chat: chat, p_metodo: valor === 'otro' ? 'ninguno' : valor })
    const b = data as Resumen | null
    if (!b || b.error) {
      await tg('answerCallbackQuery', { callback_query_id: qid, text: b?.error ?? 'No se pudo', show_alert: true })
      return editar(chat, msg, html(b?.error ?? 'Esa venta ya no está.'))
    }
    await tg('answerCallbackQuery', { callback_query_id: qid })
    return editar(chat, msg, textoBorrador(b), botonesBorrador(b))
  }
  if (tipo === 'v') {
    const { data } = await db.rpc('telegram_borrador_registrar', { p_chat: chat })
    const r = (data ?? { error: 'No se pudo registrar.' }) as {
      error?: string
      numero?: string
      total?: number
      metodo?: string
      cuenta?: string | null
      codigo?: string | null
      pais?: string
    }
    if (r.error) {
      await tg('answerCallbackQuery', { callback_query_id: qid, text: r.error.slice(0, 190), show_alert: true })
      return editar(chat, msg, `⚠️ ${html(r.error)}`)
    }
    await tg('answerCallbackQuery', { callback_query_id: qid, text: 'Venta registrada ✅' })
    return editar(
      chat,
      msg,
      [
        `✅ <b>Venta #${html(r.numero ?? '')} registrada</b>`,
        `${pesos(r.total ?? 0, r.pais)} · ${html(etiquetaPago(r.metodo ?? '', r.cuenta))}`,
        ...(r.codigo ? ['', `Código de sellos para el cliente: <b>${html(r.codigo)}</b>`] : []),
      ].join('\n'),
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

async function atender(u: Update) {
  const m = u.message
  if (m) {
    const chat = m.chat.id
    if (m.chat.type !== 'private') return
    const [cmd, codigo] = (m.text ?? '').trim().split(/\s+/)
    // Código de cajero: "c" + 17 hex. Como la c también es hex, si no existe como de cajero se prueba como de jefe.
    if (cmd === '/start' && codigo && /^c[0-9a-f]{17}$/.test(codigo)) {
      const { data } = await db.rpc('telegram_vincular_cajero', { p_codigo: codigo, p_chat: chat, p_nombre: m.from?.first_name ?? '' })
      const v = data as { negocio: string; punto: string; cajero: string; jefes: number[] } | null
      if (v) {
        const quien = m.from?.first_name ? ` (Telegram de ${html(m.from.first_name)})` : ''
        for (const jefe of v.jefes ?? [])
          if (jefe !== chat)
            await enviar(
              jefe,
              `🔔 <b>${html(v.cajero)}</b> conectó su Telegram${quien} para registrar ventas por audio en <b>${html(v.punto)}</b>.\n\nSi no fue él o ella, desconéctalo en VendiMax → Configuración → Avisos por Telegram.`,
            )
      }
      if (v)
        return enviar(
          chat,
          `✅ Hola ${html(v.cajero)}, quedaste conectado a la caja de <b>${html(v.punto)}</b> (${html(v.negocio)}).\n\nSi se te olvidó registrar una venta, mándame un <b>audio</b> o escríbeme, por ejemplo: <i>“una hawaiana y una botella de agua, pagó en efectivo”</i>. Te muestro lo que entendí y tú confirmas.`,
        )
      if (!/^[0-9a-f]{18}$/.test(codigo))
        return enviar(chat, 'Ese código ya venció o ya se usó. En la caja del celular toca ≡ → “Conectar mi Telegram” otra vez.')
    }
    if (cmd === '/start' && codigo && /^[0-9a-f]{18}$/.test(codigo)) {
      const { data: negocio } = await db.rpc('telegram_vincular', {
        p_codigo: codigo,
        p_chat: chat,
        p_nombre: m.from?.first_name ?? '',
      })
      if (negocio)
        return enviar(
          chat,
          `✅ Listo, quedaste conectado a <b>${html(String(negocio))}</b>.\n\nTe escribo aquí cuando un cajero pida inventario y cada mañana si algo está por acabarse.`,
        )
      return enviar(chat, 'Ese código ya venció o ya se usó. En VendiMax ve a Configuración → Avisos por Telegram y toca “Conectar” otra vez.')
    }
    if ((m.voice || m.audio || (m.text && !m.text.startsWith('/'))) && (await ventaPorMensaje(chat, m))) return
    return enviar(
      chat,
      'Hola 👋 Soy el bot de VendiMax.\n\n• Si eres <b>jefe</b>: conéctame desde el computador en Configuración → Avisos por Telegram.\n• Si eres <b>cajero</b>: en la caja del celular toca ≡ → “Conectar mi Telegram”, y después me mandas audios con las ventas.',
    )
  }

  const q = u.callback_query
  if (!q?.data || !q.message) return
  const chat = q.message.chat.id
  const msg = q.message.message_id
  const [tipo, idTexto = ''] = q.data.split(':')
  if (tipo === 'm' || tipo === 'v' || tipo === 'x' || tipo === 'k') return botonVenta(chat, msg, q.id, tipo, idTexto)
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
    } else if (cuerpo.tipo === 'cierre' && Number.isSafeInteger(cuerpo.id)) {
      await avisarCierre(cuerpo.id as number)
    } else if (cuerpo.tipo === 'anulada' && Number.isSafeInteger(cuerpo.id)) {
      await avisarAnulada(cuerpo.id as number)
    } else if (cuerpo.tipo === 'resumen') {
      await resumenDiario()
    } else {
      return new Response('No', { status: 400 })
    }
  } catch (e) {
    console.error(e)
  }
  // A Telegram siempre 200: si no, reintenta el mismo mensaje una y otra vez
  return new Response('ok')
})
