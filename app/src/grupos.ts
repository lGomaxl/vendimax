// Productos agrupados para la caja: los del mismo `grupo` salen como un solo botón ("Baguette clásica")
// y al tocarlo se elige el sabor. Un grupo con un solo producto activo sale como producto suelto.
import type { Producto } from './data/tipos'

export type Mosaico = { tipo: 'producto'; producto: Producto } | { tipo: 'grupo'; nombre: string; productos: Producto[] }

export function agrupar(productos: Producto[]): Mosaico[] {
  const grupos = new Map<string, Producto[]>()
  for (const p of productos) {
    const g = p.grupo?.trim()
    if (g) grupos.set(g, [...(grupos.get(g) ?? []), p])
  }
  const vistos = new Set<string>()
  const salida: Mosaico[] = []
  for (const p of productos) {
    const g = p.grupo?.trim()
    const del = g ? grupos.get(g)! : []
    if (!g || del.length < 2) {
      salida.push({ tipo: 'producto', producto: p })
    } else if (!vistos.has(g)) {
      vistos.add(g)
      salida.push({ tipo: 'grupo', nombre: g, productos: del })
    }
  }
  return salida
}

// "Baguette Cubana" dentro del grupo "Baguette" → "Cubana"; "Taco de arrachera" en "Taco" → "Arrachera";
// "Agua con gas 600 ml" en "Agua" → "Con gas 600 ml"
export function nombreEnGrupo(p: Producto): string {
  const g = p.grupo?.trim()
  if (!g) return p.nombre
  const n = p.nombre.trim()
  if (n.toLowerCase().startsWith(g.toLowerCase()) && n.length > g.length) {
    const resto = n
      .slice(g.length)
      .replace(/^[\s:·,-]+/, '')
      .replace(/^(de|del)\s+/i, '')
    if (resto) return resto.charAt(0).toUpperCase() + resto.slice(1)
  }
  return n
}

// Precio que se muestra en el botón del grupo: "$120" si todos valen igual, "desde $50" si no
export function rangoPrecio(productos: Producto[]): { min: number; igual: boolean } {
  const precios = productos.map((p) => p.precio)
  const min = Math.min(...precios)
  return { min, igual: precios.every((x) => x === min) }
}
