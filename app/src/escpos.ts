// Recibo y comanda en ESC/POS, el idioma de las impresoras térmicas de tickets.
// Se usa al imprimir directo por USB (impresoraUsb.ts): el texto va en columnas fijas
// (48 en papel de 80 mm, 32 en 58 mm), en la página de códigos PC850 para las tildes y la ñ,
// y termina con el corte de papel que se eligió en este equipo (ajusteCorte).
import { DIAS_CODIGO } from './data/store'
import { etiquetaPago } from './pagos'
import { cantidad, dinero } from './formato'
import type { DatosComanda, DatosRecibo } from './recibo'

const ESC = 0x1b
const GS = 0x1d

// Caracteres de PC850 que no son ASCII (los demás se cambian por uno parecido o se quitan)
const PC850: Record<string, number> = {
  á: 0xa0, é: 0x82, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, ü: 0x81, Ü: 0x9a,
  Á: 0xb5, É: 0x90, Í: 0xd6, Ó: 0xe0, Ú: 0xe9, '¿': 0xa8, '¡': 0xad, '°': 0xf8, '·': 0xfa,
}
const PARECIDOS: Record<string, string> = {
  ' ': ' ', ' ': ' ', '×': 'x', '–': '-', '—': '-', '“': '"', '”': '"', '‘': "'", '’': "'", '…': '...',
  à: 'a', è: 'e', ì: 'i', ò: 'o', ù: 'u', â: 'a', ê: 'e', î: 'i', ô: 'o', û: 'u', ç: 'c', '€': 'EUR',
}

function codificar(texto: string): number[] {
  const bytes: number[] = []
  for (const c of texto) {
    const cp = c.codePointAt(0)!
    if (cp >= 0x20 && cp < 0x7f) bytes.push(cp)
    else if (c === '\n') bytes.push(0x0a)
    else if (PC850[c] != null) bytes.push(PC850[c])
    else if (PARECIDOS[c] != null) bytes.push(...codificar(PARECIDOS[c]))
    // Emojis y demás símbolos no existen en la impresora: se omiten
  }
  return bytes
}

// Parte un texto en renglones de `ancho` columnas sin cortar palabras (salvo las más largas que el renglón)
function partir(texto: string, ancho: number): string[] {
  const renglones: string[] = []
  let actual = ''
  for (const palabra of texto.split(/\s+/).filter(Boolean)) {
    let p = palabra
    while (p.length > ancho) {
      if (actual) {
        renglones.push(actual)
        actual = ''
      }
      renglones.push(p.slice(0, ancho))
      p = p.slice(ancho)
    }
    if (!actual) actual = p
    else if (actual.length + 1 + p.length <= ancho) actual += ' ' + p
    else {
      renglones.push(actual)
      actual = p
    }
  }
  if (actual) renglones.push(actual)
  return renglones.length ? renglones : ['']
}

class Ticket {
  private b: number[] = [ESC, 0x40, ESC, 0x74, 2] // inicializar y elegir PC850
  readonly cols: number
  constructor(cols: number) {
    this.cols = cols
  }
  private alinear(n: 0 | 1 | 2) {
    this.b.push(ESC, 0x61, n)
  }
  private negrilla(si: boolean) {
    this.b.push(ESC, 0x45, si ? 1 : 0)
  }
  // Tamaño: 1 normal, 2 doble alto y ancho
  private tamano(t: 1 | 2) {
    this.b.push(GS, 0x21, t === 2 ? 0x11 : 0x00)
  }
  texto(t: string, o: { centro?: boolean; negrilla?: boolean; grande?: boolean } = {}) {
    const cols = o.grande ? Math.floor(this.cols / 2) : this.cols
    this.alinear(o.centro ? 1 : 0)
    if (o.negrilla) this.negrilla(true)
    if (o.grande) this.tamano(2)
    for (const r of partir(t, cols)) this.b.push(...codificar(r), 0x0a)
    if (o.grande) this.tamano(1)
    if (o.negrilla) this.negrilla(false)
    this.alinear(0)
  }
  // Texto a la izquierda y valor a la derecha en el mismo renglón; si no cabe, el texto baja de renglón
  fila(izq: string, der: string, o: { negrilla?: boolean; sangria?: number } = {}) {
    const sangria = ' '.repeat(o.sangria ?? 0)
    const espacio = this.cols - der.length - 1
    const renglones = partir(izq, Math.max(espacio - sangria.length, 8))
    if (o.negrilla) this.negrilla(true)
    renglones.forEach((r, i) => {
      const linea = sangria + r
      const fin = i === renglones.length - 1 ? der : ''
      this.b.push(...codificar(linea + ' '.repeat(Math.max(1, this.cols - linea.length - fin.length)) + fin), 0x0a)
    })
    if (o.negrilla) this.negrilla(false)
  }
  sangria(t: string, n = 2) {
    for (const r of partir(t, this.cols - n)) this.b.push(...codificar(' '.repeat(n) + r), 0x0a)
  }
  separador() {
    this.b.push(...codificar('-'.repeat(this.cols)), 0x0a)
  }
  // GS V 65/66 n: la impresora avanza solo lo necesario para que lo impreso pase la cuchilla y corta
  // (65 = corte completo, 66 = parcial). Con avance 0 corta justo al terminar; más renglones dejan margen.
  cortar() {
    const c = ajusteCorte()
    if (c.tipo === 'ninguno') { this.b.push(ESC, 0x64, Math.max(3, c.avance)); return }
    if (c.avance) this.b.push(ESC, 0x64, c.avance)
    this.b.push(GS, 0x56, c.tipo === 'total' ? 65 : 66, 0)
  }
  bytes() {
    return new Uint8Array(this.b)
  }
}

// Corte del papel, guardado en este equipo (Configuración → Impresora USB directa)
export type AjusteCorte = { tipo: 'parcial' | 'total' | 'ninguno'; avance: number }
const CLAVE_CORTE = 'vendimax:impresora:corte'
export function ajusteCorte(): AjusteCorte {
  try {
    const c = JSON.parse(localStorage.getItem(CLAVE_CORTE) ?? 'null')
    if (c && ['parcial', 'total', 'ninguno'].includes(c.tipo) && Number.isInteger(c.avance) && c.avance >= 0 && c.avance <= 6) return c
  } catch { /* sin almacenamiento: valores por defecto */ }
  return { tipo: 'parcial', avance: 0 }
}
export function guardarAjusteCorte(c: AjusteCorte) {
  try { localStorage.setItem(CLAVE_CORTE, JSON.stringify(c)) } catch { /* no se pudo guardar */ }
}

const columnas = (ancho?: number) => (ancho === 58 ? 32 : 48)

export function escposRecibo(d: DatosRecibo): Uint8Array {
  const { negocio, recibo, pedido: p } = d
  const t = new Ticket(columnas(recibo.ancho))
  const mx = negocio.pais === 'MX'
  const fecha = new Date(p.fecha).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })
  const vueltas = d.recibido && p.metodo === 'efectivo' && d.recibido >= p.total ? d.recibido - p.total : undefined

  t.texto(negocio.nombre, { centro: true, negrilla: true, grande: true })
  if (recibo.nit) t.texto(`${mx ? 'RFC' : 'NIT'} ${recibo.nit}`, { centro: true })
  if (recibo.direccion) t.texto(recibo.direccion, { centro: true })
  if (recibo.telefono) t.texto(`Tel. ${recibo.telefono}`, { centro: true })
  t.separador()
  if (d.prueba) t.texto('PRUEBA DE IMPRESIÓN', { centro: true, negrilla: true })
  if (p.estado === 'anulado') t.texto('VENTA ANULADA', { centro: true, negrilla: true, grande: true })
  t.fila('Venta', `#${p.numero}`)
  t.fila('Fecha', fecha)
  if (d.punto) t.fila('Punto', d.punto)
  if (d.cajero) t.fila('Atendió', d.cajero)
  t.separador()
  for (const it of p.items) {
    t.fila(`${cantidad(it.cantidad)} ${it.nombre}`, dinero(it.cantidad * it.precioUnit))
    if (it.sabores?.length) t.sangria(it.sabores.map((s) => s.nombre).join(' / '))
    if (it.nota) t.sangria(`Nota: ${it.nota}`)
    if (it.cantidad > 1) t.sangria(`${dinero(it.precioUnit)} c/u`)
  }
  t.separador()
  if (p.descuento) {
    t.fila('Subtotal', dinero(p.subtotal ?? p.total + p.descuento))
    t.fila(`Descuento${p.descuentoTipo === 'porcentaje' ? ` ${p.descuentoValor} %` : ''}`, `-${dinero(p.descuento)}`)
  }
  t.fila('TOTAL', dinero(p.total), { negrilla: true })
  t.fila('Pago', etiquetaPago(p.metodo, p.cuenta))
  if (vueltas != null) {
    t.fila('Recibido', dinero(d.recibido!))
    t.fila(mx ? 'Cambio' : 'Vueltas', dinero(vueltas))
  }
  if (p.codigo && p.estado !== 'anulado') {
    t.separador()
    t.texto('Tu código de sellos', { centro: true })
    t.texto(p.codigo, { centro: true, negrilla: true, grande: true })
    t.texto(`Escríbelo en tu tarjeta de ${negocio.nombre} (QR del local). Sirve una vez y dura ${DIAS_CODIGO} días.`, {
      centro: true,
    })
  }
  t.separador()
  if (recibo.pie) t.texto(recibo.pie, { centro: true })
  t.texto(mx ? 'Ticket de venta - no es comprobante fiscal (CFDI)' : 'Comprobante de venta - no es factura electrónica', {
    centro: true,
  })
  t.cortar()
  return t.bytes()
}

export function escposComanda(d: DatosComanda): Uint8Array {
  const t = new Ticket(columnas(d.negocio.recibo?.ancho))
  const hora = new Date().toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })
  t.texto(d.negocio.nombre, { centro: true, negrilla: true })
  t.texto('COMANDA DE COCINA', { centro: true, negrilla: true, grande: true })
  t.fila(d.nombre, hora, { negrilla: true })
  if (d.punto) t.texto(`Punto: ${d.punto}`)
  if (d.cajero) t.texto(`Tomó: ${d.cajero}`)
  t.separador()
  for (const it of d.items) {
    t.texto(`${cantidad(it.cantidad)} x ${it.nombre}`, { negrilla: true, grande: true })
    if (it.sabores?.length) t.sangria(it.sabores.map((s) => s.nombre).join(' / '))
    if (it.nota) t.texto(`  * ${it.nota}`, { negrilla: true })
  }
  t.separador()
  t.cortar()
  return t.bytes()
}
