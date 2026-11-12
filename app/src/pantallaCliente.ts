// Pantalla del cliente (segundo monitor, o la pantalla trasera de una Sunmi D3): la caja le cuenta
// qué se está vendiendo. Va por BroadcastChannel entre ventanas del mismo navegador (sin internet ni base);
// el último estado queda en localStorage para que una pantalla recién abierta arranque al día.
import type { MetodoPago, Pedido, PedidoItem } from './data/tipos'

export type EstadoPantalla =
  | { tipo: 'espera' }
  | {
      tipo: 'venta'
      items: { nombre: string; cantidad: number; precioUnit: number; sabores?: string; nota?: string }[]
      total: number
      descuento?: number
      cuenta?: string
      recibido?: number
    }
  | {
      tipo: 'pagada'
      numero: string
      total: number
      descuento?: number
      metodo: MetodoPago
      cuenta?: string
      recibido?: number
      codigo?: string
    }

const nombre = (negocioId: number) => `vendimax:pantalla:${negocioId}`

const canales = new Map<number, BroadcastChannel>()
const canal = (negocioId: number) => {
  if (typeof BroadcastChannel === 'undefined') return null
  let c = canales.get(negocioId)
  if (!c) canales.set(negocioId, (c = new BroadcastChannel(nombre(negocioId))))
  return c
}

let ultimoEnviado = ''

export function publicarPantalla(negocioId: number, estado: EstadoPantalla) {
  const texto = JSON.stringify(estado)
  if (texto === ultimoEnviado) return
  ultimoEnviado = texto
  try {
    localStorage.setItem(nombre(negocioId), JSON.stringify({ estado, en: Date.now() }))
  } catch {
    // sin almacenamiento: igual se manda por el canal
  }
  canal(negocioId)?.postMessage(estado)
}

// Estado guardado; si es de hace más de 10 minutos se ignora (una venta vieja no debe quedar en pantalla)
export function leerPantalla(negocioId: number): EstadoPantalla {
  try {
    const g = JSON.parse(localStorage.getItem(nombre(negocioId)) ?? 'null') as { estado: EstadoPantalla; en: number } | null
    if (g && Date.now() - g.en < 10 * 60_000) return g.estado
  } catch {
    // dato dañado: pantalla en espera
  }
  return { tipo: 'espera' }
}

export function escucharPantalla(negocioId: number, alCambiar: (e: EstadoPantalla) => void) {
  const c = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(nombre(negocioId))
  if (c) c.onmessage = (ev: MessageEvent<EstadoPantalla>) => alCambiar(ev.data)
  return () => c?.close()
}

// Estado a partir de lo que tiene la caja en ese momento
export function estadoDeCaja(o: {
  carrito: PedidoItem[]
  // Lo que se rebaja del total (ya calculado)
  descuento?: number
  cuenta?: string
  recibido?: number
  pagada?: Pedido | null
  pagadaRecibido?: number
}): EstadoPantalla {
  if (o.carrito.length > 0)
    return {
      tipo: 'venta',
      items: o.carrito.map((it) => ({
        nombre: it.nombre,
        cantidad: it.cantidad,
        precioUnit: it.precioUnit,
        ...(it.sabores?.length ? { sabores: it.sabores.map((s) => s.nombre).join(' · ') } : {}),
        ...(it.nota?.trim() ? { nota: it.nota.trim() } : {}),
      })),
      total: o.carrito.reduce((s, it) => s + it.cantidad * it.precioUnit, 0) - (o.descuento ?? 0),
      descuento: o.descuento || undefined,
      cuenta: o.cuenta,
      recibido: o.recibido || undefined,
    }
  if (o.pagada)
    return {
      tipo: 'pagada',
      numero: o.pagada.numero,
      total: o.pagada.total,
      descuento: o.pagada.descuento || undefined,
      metodo: o.pagada.metodo,
      cuenta: o.pagada.cuenta,
      recibido: o.pagadaRecibido,
      codigo: o.pagada.codigo,
    }
  return { tipo: 'espera' }
}

// Abre la pantalla del cliente; en Chrome de computador intenta ponerla sola en el otro monitor
export async function abrirPantallaCliente(slug: string) {
  const url = `/${slug}/pantalla`
  let opciones = 'popup,width=1024,height=640'
  try {
    const w = window as unknown as {
      getScreenDetails?: () => Promise<{ screens: ScreenDetalle[]; currentScreen: ScreenDetalle }>
    }
    if (w.getScreenDetails && (window.screen as Screen & { isExtended?: boolean }).isExtended) {
      const d = await w.getScreenDetails()
      const otra = d.screens.find((s) => s !== d.currentScreen)
      if (otra) opciones = `popup,left=${otra.availLeft},top=${otra.availTop},width=${otra.availWidth},height=${otra.availHeight}`
    }
  } catch {
    // sin permiso para ver los monitores: se abre al lado y se arrastra
  }
  const v = window.open(url, 'vendimax-pantalla-cliente', opciones)
  v?.focus()
  return v != null
}

interface ScreenDetalle {
  availLeft: number
  availTop: number
  availWidth: number
  availHeight: number
}
