// Impresión directa por USB con WebUSB (Chrome en computador o Android, también la app instalada).
// Manda los bytes ESC/POS de escpos.ts al endpoint de salida de la impresora, sin ventana de imprimir.
// Pensado para la Sunmi D3 con una térmica de 80 mm por USB (SAT Q23T), pero sirve con cualquier
// impresora de tickets ESC/POS. La elección es por equipo: se guarda en este navegador.

// Tipos mínimos de WebUSB (TypeScript no los trae en la librería DOM)
interface EndpointUsb {
  endpointNumber: number
  direction: 'in' | 'out'
  type: 'bulk' | 'interrupt' | 'isochronous'
}
interface AlternativaUsb {
  alternateSetting: number
  interfaceClass: number
  endpoints: EndpointUsb[]
}
interface InterfazUsb {
  interfaceNumber: number
  claimed: boolean
  alternates: AlternativaUsb[]
}
interface DispositivoUsb {
  vendorId: number
  productId: number
  serialNumber?: string
  productName?: string
  manufacturerName?: string
  opened: boolean
  configuration: { interfaces: InterfazUsb[] } | null
  open(): Promise<void>
  close(): Promise<void>
  selectConfiguration(n: number): Promise<void>
  claimInterface(n: number): Promise<void>
  selectAlternateInterface(n: number, alt: number): Promise<void>
  transferOut(endpoint: number, datos: BufferSource): Promise<{ status: string }>
}
interface Usb {
  getDevices(): Promise<DispositivoUsb[]>
  requestDevice(o: { filters: { classCode?: number }[] }): Promise<DispositivoUsb>
}
const usb = (): Usb | undefined => (navigator as unknown as { usb?: Usb }).usb

const CLAVE = 'vendimax:impresora:usb'
const CLASE_IMPRESORA = 7

export interface ImpresoraGuardada {
  vendorId: number
  productId: number
  serialNumber?: string
  nombre: string
}

export const usbDisponible = () => usb() != null && window.isSecureContext

export function impresoraUsbGuardada(): ImpresoraGuardada | null {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE) ?? 'null')
    return v && typeof v.vendorId === 'number' && typeof v.productId === 'number' ? v : null
  } catch {
    return null
  }
}
function guardar(i: ImpresoraGuardada | null) {
  try {
    if (i) localStorage.setItem(CLAVE, JSON.stringify(i))
    else localStorage.removeItem(CLAVE)
  } catch {
    // sin almacenamiento: habrá que elegirla otra vez
  }
}

// Usar USB directo solo si este equipo tiene una impresora elegida y el navegador lo permite
export const usarUsb = () => usbDisponible() && impresoraUsbGuardada() != null

const nombreDe = (d: DispositivoUsb) =>
  [d.manufacturerName, d.productName].filter(Boolean).join(' ').trim() || `Impresora USB ${d.vendorId.toString(16)}:${d.productId.toString(16)}`

// Error con un mensaje que se puede mostrar tal cual al cajero
export class ErrorImpresora extends Error {}

function traducir(e: unknown): ErrorImpresora {
  if (e instanceof ErrorImpresora) return e
  const nombre = (e as { name?: string })?.name
  if (nombre === 'NotFoundError') return new ErrorImpresora('No elegiste ninguna impresora.')
  if (nombre === 'SecurityError')
    return new ErrorImpresora('El navegador bloqueó el acceso a USB. Abre VendiMax en Chrome (no dentro de otra app).')
  if (nombre === 'NetworkError' || nombre === 'InvalidStateError')
    return new ErrorImpresora(
      'Otra aplicación tiene tomada la impresora (por ejemplo el servicio de impresión de Android o RawBT). ' +
        'Desconecta y vuelve a conectar el cable USB e inténtalo otra vez.',
    )
  return new ErrorImpresora('No se pudo enviar el ticket a la impresora. Revisa que esté prendida, con papel y conectada.')
}

// Pide al navegador elegir la impresora (solo se puede llamar desde un clic) y la deja guardada
export async function elegirImpresoraUsb(todos = false): Promise<ImpresoraGuardada> {
  const u = usb()
  if (!u || !window.isSecureContext) throw new ErrorImpresora('Este navegador no permite USB. Usa Chrome.')
  try {
    const d = await u.requestDevice({ filters: todos ? [] : [{ classCode: CLASE_IMPRESORA }] })
    const i = { vendorId: d.vendorId, productId: d.productId, serialNumber: d.serialNumber, nombre: nombreDe(d) }
    guardar(i)
    return i
  } catch (e) {
    throw traducir(e)
  }
}

export function olvidarImpresoraUsb() {
  guardar(null)
}

async function buscar(): Promise<DispositivoUsb> {
  const g = impresoraUsbGuardada()
  const u = usb()
  if (!g || !u) throw new ErrorImpresora('No hay impresora USB elegida en este equipo.')
  const lista = await u.getDevices()
  const d =
    lista.find((x) => x.vendorId === g.vendorId && x.productId === g.productId && (!g.serialNumber || x.serialNumber === g.serialNumber)) ??
    lista.find((x) => x.vendorId === g.vendorId && x.productId === g.productId)
  if (!d) throw new ErrorImpresora('La impresora no está conectada. Revisa el cable USB y que esté prendida.')
  return d
}

// Abre el dispositivo y deja lista la interfaz con salida bulk (la de impresora si la hay)
async function preparar(d: DispositivoUsb): Promise<number> {
  if (!d.opened) await d.open()
  if (!d.configuration) await d.selectConfiguration(1)
  const interfaces = d.configuration?.interfaces ?? []
  const candidatas = interfaces
    .flatMap((i) => i.alternates.map((a) => ({ i, a, out: a.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk') })))
    .filter((c) => c.out)
    .sort((x, y) => Number(y.a.interfaceClass === CLASE_IMPRESORA) - Number(x.a.interfaceClass === CLASE_IMPRESORA))
  const c = candidatas[0]
  if (!c) throw new ErrorImpresora('Ese dispositivo USB no parece una impresora de tickets.')
  if (!c.i.claimed) await d.claimInterface(c.i.interfaceNumber)
  if (c.a.alternateSetting !== 0) await d.selectAlternateInterface(c.i.interfaceNumber, c.a.alternateSetting)
  return c.out!.endpointNumber
}

// Una impresión a la vez: si llegan dos tickets seguidos (comanda y recibo) salen en orden
let cola: Promise<unknown> = Promise.resolve()

export function imprimirUsb(bytes: Uint8Array): Promise<void> {
  const tarea = cola.then(async () => {
    try {
      const d = await buscar()
      const endpoint = await preparar(d)
      for (let i = 0; i < bytes.length; i += 4096) {
        const r = await d.transferOut(endpoint, bytes.slice(i, i + 4096))
        if (r.status !== 'ok') throw new ErrorImpresora('La impresora no recibió el ticket completo. Inténtalo otra vez.')
      }
    } catch (e) {
      throw traducir(e)
    }
  })
  cola = tarea.catch(() => undefined)
  return tarea
}

// Aviso flotante cuando falla la impresión: se ve en cualquier pantalla y deja reintentar
// o usar la ventana de imprimir de siempre.
export function avisoFalloImpresion(mensaje: string, reintentar: () => void, ventana: () => void) {
  document.getElementById('aviso-impresora')?.remove()
  const caja = document.createElement('div')
  caja.id = 'aviso-impresora'
  caja.setAttribute('role', 'alert')
  caja.className = 'aviso-impresora'
  const texto = document.createElement('p')
  texto.textContent = `🖨️ ${mensaje}`
  const fila = document.createElement('div')
  const boton = (t: string, fn: () => void, primario = false) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = primario ? 'boton primario' : 'boton'
    b.textContent = t
    b.onclick = () => (caja.remove(), fn())
    fila.append(b)
  }
  boton('Reintentar', reintentar, true)
  boton('Usar ventana de imprimir', ventana)
  boton('Cerrar', () => undefined)
  caja.append(texto, fila)
  document.body.append(caja)
}
