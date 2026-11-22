// Recibo impreso (comprobante de venta, NO factura electrónica).
// Se arma como una página aparte con el ancho del papel térmico (58 u 80 mm) y se manda a la ventana de imprimir
// del navegador desde un iframe oculto, así sirve con cualquier impresora instalada en el equipo.
import { DIAS_CODIGO } from './data/store'
import { type Negocio, type Pedido, type PedidoItem, type Recibo } from './data/tipos'
import { etiquetaPago } from './pagos'
import { SUPABASE_URL } from './data/conexion'
import { cantidad, dinero } from './formato'
import { escposComanda, escposRecibo } from './escpos'
import { avisoFalloImpresion, imprimirUsb, usarUsb } from './impresoraUsb'

export const RECIBO_INICIAL: Recibo = { ancho: 80, nit: '', direccion: '', telefono: '', pie: '¡Gracias por tu compra!' }

export interface DatosRecibo {
  negocio: Pick<Negocio, 'nombre' | 'logo'> & { pais?: Negocio['pais'] }
  recibo: Recibo
  pedido: Pedido
  punto?: string
  cajero?: string
  // Efectivo que entregó el cliente (para mostrar las vueltas)
  recibido?: number
  prueba?: boolean
}

export interface DatosComanda {
  negocio: Pick<Negocio, 'nombre' | 'logo' | 'recibo'>
  nombre: string
  items: PedidoItem[]
  punto?: string
  cajero?: string
}

const esc = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

// Solo imágenes propias o en data URL (las que sube el dueño); nada de enlaces externos en el recibo
// Logo: data URL, archivo de la app o imagen del bucket público de VendiMax en Supabase Storage
const logoSeguro = (src?: string) =>
  src && (src.startsWith('data:image/') || src.startsWith('/') || src.startsWith(`${SUPABASE_URL}/storage/v1/object/public/imagenes/`))
    ? src
    : undefined

export function htmlRecibo(d: DatosRecibo): string {
  const { negocio, recibo, pedido: p } = d
  const ancho = recibo.ancho === 58 ? 58 : 80
  const fecha = new Date(p.fecha).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })
  const vueltas = d.recibido && p.metodo === 'efectivo' && d.recibido >= p.total ? d.recibido - p.total : undefined
  const logo = logoSeguro(negocio.logo)
  const mx = negocio.pais === 'MX'
  const linea = (izq: string, der: string, clase = '') => `<div class="fila ${clase}"><span>${izq}</span><span>${der}</span></div>`

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Recibo ${esc(p.numero)}</title>
<style>
  @page { size: ${ancho}mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; }
  body { width: ${ancho}mm; padding: 3mm ${ancho === 58 ? 2 : 4}mm 6mm; font: ${ancho === 58 ? 11 : 12}px/1.35 'Courier New', ui-monospace, monospace; }
  .centro { text-align: center; }
  .logo { display: block; max-width: 60%; max-height: 22mm; margin: 0 auto 2mm; filter: grayscale(1); }
  h1 { font-size: 1.35em; margin: 0 0 1mm; }
  .sep { border-top: 1px dashed #000; margin: 2mm 0; }
  .fila { display: flex; justify-content: space-between; gap: 2mm; }
  .fila span:first-child { overflow-wrap: anywhere; }
  .fila span:last-child { white-space: nowrap; }
  .item-precio { padding-left: 3mm; color: #333; }
  .total { font-size: 1.3em; font-weight: 700; margin-top: 1mm; }
  .codigo { font-size: 1.6em; font-weight: 700; letter-spacing: 2px; margin: 1mm 0; }
  .pequeno { font-size: .85em; }
  .anulada { font-size: 1.4em; font-weight: 700; border: 2px solid #000; padding: 1mm; margin: 2mm 0; }
</style></head><body>
<div class="centro">
  ${logo ? `<img class="logo" src="${esc(logo)}" alt="">` : ''}
  <h1>${esc(negocio.nombre)}</h1>
  ${recibo.nit ? `<div>${mx ? 'RFC' : 'NIT'} ${esc(recibo.nit)}</div>` : ''}
  ${recibo.direccion ? `<div>${esc(recibo.direccion)}</div>` : ''}
  ${recibo.telefono ? `<div>Tel. ${esc(recibo.telefono)}</div>` : ''}
</div>
<div class="sep"></div>
${d.prueba ? '<div class="centro anulada">PRUEBA DE IMPRESIÓN</div>' : ''}
${p.estado === 'anulado' ? '<div class="centro anulada">VENTA ANULADA</div>' : ''}
${linea('Venta', `#${esc(p.numero)}`)}
${linea('Fecha', esc(fecha))}
${d.punto ? linea('Punto', esc(d.punto)) : ''}
${d.cajero ? linea('Atendió', esc(d.cajero)) : ''}
<div class="sep"></div>
${p.items
  .map(
    (it) =>
      linea(`${cantidad(it.cantidad)} ${esc(it.nombre)}`, dinero(it.cantidad * it.precioUnit)) +
      (it.sabores?.length ? `<div class="item-precio pequeno">${esc(it.sabores.map((s) => s.nombre).join(' / '))}</div>` : '') +
      (it.nota ? `<div class="item-precio pequeno">Nota: ${esc(it.nota)}</div>` : '') +
      (it.cantidad > 1 ? `<div class="item-precio pequeno">${dinero(it.precioUnit)} c/u</div>` : ''),
  )
  .join('')}
<div class="sep"></div>
${
  p.descuento
    ? linea('Subtotal', dinero(p.subtotal ?? p.total + p.descuento)) +
      linea(`Descuento${p.descuentoTipo === 'porcentaje' ? ` ${p.descuentoValor} %` : ''}`, `-${dinero(p.descuento)}`)
    : ''
}
${linea('TOTAL', dinero(p.total), 'total')}
${linea('Pago', esc(etiquetaPago(p.metodo, p.cuenta)))}
${vueltas != null ? linea('Recibido', dinero(d.recibido!)) + linea(mx ? 'Cambio' : 'Vueltas', dinero(vueltas)) : ''}
${
  p.codigo && p.estado !== 'anulado'
    ? `<div class="sep"></div><div class="centro">
        <div>Tu código de sellos</div>
        <div class="codigo">${esc(p.codigo)}</div>
        <div class="pequeno">Escríbelo en tu tarjeta de ${esc(negocio.nombre)} (QR del local).<br>Sirve una vez y dura ${DIAS_CODIGO} días.</div>
      </div>`
    : ''
}
<div class="sep"></div>
${recibo.pie ? `<div class="centro">${esc(recibo.pie)}</div>` : ''}
<div class="centro pequeno">${mx ? 'Ticket de venta · no es comprobante fiscal (CFDI)' : 'Comprobante de venta · no es factura electrónica'}</div>
</body></html>`
}

function imprimirHtml(html: string) {
  const marco = document.createElement('iframe')
  marco.setAttribute('aria-hidden', 'true')
  marco.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(marco)
  const doc = marco.contentDocument!
  doc.open()
  doc.write(html)
  doc.close()
  const imprimir = () => {
    marco.contentWindow?.focus()
    marco.contentWindow?.print()
    // El navegador ya copió la página para imprimir: el iframe se puede quitar
    setTimeout(() => marco.remove(), 1000)
  }
  const img = doc.querySelector('img')
  if (img && !img.complete) {
    img.addEventListener('load', imprimir, { once: true })
    img.addEventListener('error', imprimir, { once: true })
  } else setTimeout(imprimir, 50)
}

// Con impresora USB elegida en este equipo, el ticket va directo en ESC/POS; si falla, aviso con
// Reintentar o la ventana de imprimir. Sin ella, se abre la ventana de imprimir del navegador.
function imprimir(bytes: () => Uint8Array, html: () => string) {
  if (!usarUsb()) return imprimirHtml(html())
  const intentar = () =>
    imprimirUsb(bytes()).catch((e: Error) => avisoFalloImpresion(e.message, intentar, () => imprimirHtml(html())))
  void intentar()
}

// Imprime el recibo. En la ventana de imprimir espera a que cargue el logo para que no salga en blanco.
export function imprimirRecibo(d: DatosRecibo) {
  imprimir(() => escposRecibo(d), () => htmlRecibo(d))
}

export function htmlComanda(d: DatosComanda): string {
  const { negocio, items } = d
  const ancho = negocio.recibo?.ancho === 58 ? 58 : 80
  const ahora = new Date().toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })
  const logo = logoSeguro(negocio.logo)
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Comanda ${esc(d.nombre)}</title>
<style>
  @page { size: ${ancho}mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; }
  body { width: ${ancho}mm; padding: 3mm ${ancho === 58 ? 2 : 4}mm 6mm; font: ${ancho === 58 ? 12 : 13}px/1.35 'Courier New', ui-monospace, monospace; }
  .centro { text-align: center; }
  .logo { display: block; max-width: 55%; max-height: 18mm; margin: 0 auto 2mm; filter: grayscale(1); }
  h1 { font-size: 1.2em; margin: 0 0 1mm; }
  .titulo { font-size: 1.15em; font-weight: 700; border: 2px solid #000; padding: 1mm; margin: 2mm 0; text-align: center; }
  .meta { display: flex; justify-content: space-between; gap: 2mm; font-size: .95em; }
  .sep { border-top: 1px dashed #000; margin: 2.5mm 0; }
  .item { margin: 2.5mm 0; }
  .item-nombre { font-size: 1.2em; font-weight: 700; }
  .item-det { padding-left: 3mm; font-size: 1.05em; margin-top: 0.5mm; }
  .item-nota { padding-left: 3mm; font-size: 1.05em; font-weight: 700; margin-top: 0.5mm; }
</style></head><body>
<div class="centro">
  ${logo ? `<img class="logo" src="${esc(logo)}" alt="">` : ''}
  <h1>${esc(negocio.nombre)}</h1>
</div>
<div class="titulo">COMANDA DE COCINA</div>
<div class="meta"><span><strong>${esc(d.nombre)}</strong></span><span>${esc(ahora)}</span></div>
${d.punto ? `<div class="meta"><span>Punto: ${esc(d.punto)}</span></div>` : ''}
${d.cajero ? `<div class="meta"><span>Tomó: ${esc(d.cajero)}</span></div>` : ''}
<div class="sep"></div>
${items
  .map(
    (it) => `<div class="item">
      <div class="item-nombre">${cantidad(it.cantidad)} × ${esc(it.nombre)}</div>
      ${it.sabores?.length ? `<div class="item-det">${esc(it.sabores.map((s) => s.nombre).join(' / '))}</div>` : ''}
      ${it.nota ? `<div class="item-nota">* ${esc(it.nota)}</div>` : ''}
    </div>`,
  )
  .join('')}
<div class="sep"></div>
</body></html>`
}

export function imprimirComanda(d: DatosComanda) {
  imprimir(() => escposComanda(d), () => htmlComanda(d))
}

// Imprimir solo después de cada venta: se decide por equipo (el computador de la caja sí, el del dueño quizá no)
const CLAVE_AUTO = 'vendimax:recibo:auto'
export function reciboAutomatico(): boolean {
  try {
    return localStorage.getItem(CLAVE_AUTO) === '1'
  } catch {
    return false
  }
}
export function ponerReciboAutomatico(si: boolean) {
  try {
    if (si) localStorage.setItem(CLAVE_AUTO, '1')
    else localStorage.removeItem(CLAVE_AUTO)
  } catch {
    // sin almacenamiento: se imprime con el botón
  }
}

// Arma lo que va en el recibo de una venta del negocio (punto solo si tiene varios, cajero si lo hubo).
export function reciboDe(negocio: Negocio, pedido: Pedido, recibido?: number): DatosRecibo {
  const { puntos, cajeros } = negocio.datos
  const recibo = { ...RECIBO_INICIAL, ...negocio.recibo }
  // Cada local imprime su propia dirección (Configuración → Puntos de venta); si no tiene, la general del recibo
  const direccionPunto = puntos.find((x) => x.id === pedido.puntoId)?.direccion?.trim()
  return {
    negocio,
    recibo: direccionPunto ? { ...recibo, direccion: direccionPunto } : recibo,
    pedido,
    punto: puntos.length > 1 ? puntos.find((x) => x.id === pedido.puntoId)?.nombre : undefined,
    cajero: cajeros.find((c) => c.id === pedido.cajeroId)?.nombre,
    recibido,
  }
}
