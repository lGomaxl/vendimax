// Pedido de inventario por WhatsApp: lista lo que está bajo el mínimo en un punto y arma el mensaje para el dueño.
// No usa la API de Meta: abre WhatsApp (wa.me) con el texto escrito y la persona solo le da enviar.
import { consumoDe } from './data/store'
import type { Insumo, Negocio, Unidad } from './data/tipos'
import { cantidad, paisActual, unidadCorta } from './formato'

export interface PorPedir {
  insumo: Insumo
  hay: number
  minimo?: number
  // Lo que se sugiere pedir (ya redondeado); 0 si no hay con qué calcularlo
  pedir: number
}

const DIAS_USO = 30
const DIAS_COBERTURA = 7

// Hasta dónde se rellena: el mínimo más una semana de lo que se gasta (o el doble del mínimo si casi no se ha vendido)
function sugerido(hay: number, minimo: number | undefined, usoDiario: number, unidad: Unidad): number {
  const semana = usoDiario * DIAS_COBERTURA
  const objetivo = (minimo ?? 0) + Math.max(semana, minimo ?? 0)
  return redondear(Math.max(0, objetivo - Math.max(hay, 0)), unidad)
}

// Cantidades fáciles de pedir: de a 100 g / ml, de a medio kilo / litro desde 1.000, unidades enteras
function redondear(q: number, unidad: Unidad): number {
  if (q <= 0) return 0
  if (unidad === 'unidad') return Math.ceil(q)
  const paso = q >= 1000 ? 500 : 100
  return Math.ceil(q / paso) * paso
}

// 2500 g → "2,5 kg"; 300 ml → "300 ml"; 12 und
export function cantidadLegible(q: number, unidad: Unidad): string {
  if (unidad === 'g' && Math.abs(q) >= 1000) return `${cantidad(q / 1000)} kg`
  if (unidad === 'ml' && Math.abs(q) >= 1000) return `${cantidad(q / 1000)} L`
  return `${cantidad(q)} ${unidadCorta(unidad)}`
}

// Insumos de ese punto que están agotados o en el mínimo (o por debajo), con cuánto pedir.
export function porPedir(negocio: Negocio, puntoId: number): PorPedir[] {
  const { insumos, pedidos, productos } = negocio.datos
  const desde = Date.now() - DIAS_USO * 86_400_000
  const uso = new Map<number, number>()
  for (const p of pedidos) {
    if (p.puntoId !== puntoId || p.estado === 'anulado' || new Date(p.fecha).getTime() < desde) continue
    for (const [id, q] of consumoDe(p.items, productos)) uso.set(id, (uso.get(id) ?? 0) + q)
  }
  return insumos
    .map((i) => ({ i, hay: i.stockPorPunto?.[puntoId] ?? 0 }))
    .filter(({ i, hay }) => hay <= 0 || (i.stockMinimo != null && hay <= i.stockMinimo))
    .map(({ i, hay }) => ({
      insumo: i,
      hay,
      minimo: i.stockMinimo,
      pedir: sugerido(hay, i.stockMinimo, (uso.get(i.id) ?? 0) / DIAS_USO, i.unidad),
    }))
    .sort((a, b) => a.insumo.nombre.localeCompare(b.insumo.nombre))
}

export function mensajePedido(negocio: Negocio, punto: string | undefined, lista: PorPedir[], quien?: string): string {
  const dia = new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })
  const lineas = lista.map(({ insumo: i, hay, pedir }) => {
    const estado = hay <= 0 ? 'se acabó' : `quedan ${cantidadLegible(hay, i.unidad)}`
    return `• ${i.nombre}: ${estado}${pedir > 0 ? ` → pedir ${cantidadLegible(pedir, i.unidad)}` : ''}`
  })
  return [
    `📦 *Pedido de inventario · ${negocio.nombre}${punto ? ` (${punto})` : ''}*`,
    dia.charAt(0).toUpperCase() + dia.slice(1),
    '',
    ...lineas,
    '',
    `Cantidades sugeridas para cubrir el mínimo y unos ${DIAS_COBERTURA} días de ventas.`,
    quien ? `Lo envía ${quien} desde VendiMax.` : 'Enviado desde VendiMax.',
  ].join('\n')
}

// Número de WhatsApp en formato internacional sin "+": un celular de 10 dígitos gana el indicativo del país del
// negocio abierto (57 Colombia, 52 México).
export function numeroWhatsApp(telefono?: string): string | undefined {
  const d = (telefono ?? '').replace(/\D/g, '')
  if (paisActual() === 'MX' ? /^\d{10}$/.test(d) : /^3\d{9}$/.test(d)) return `${paisActual() === 'MX' ? '52' : '57'}${d}`
  if (/^\d{11,15}$/.test(d)) return d
  return undefined
}

// Sin número abre WhatsApp para que la persona elija a quién mandarlo.
export function linkWhatsApp(texto: string, telefono?: string): string {
  const n = numeroWhatsApp(telefono)
  return `https://wa.me/${n ?? ''}?text=${encodeURIComponent(texto)}`
}
