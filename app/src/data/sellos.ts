// Reglas de la tarjeta de sellos que usan tanto el panel como la página pública del QR.
// Están aparte de store.ts para que la página del QR no descargue todo el sistema.
import type { Fidelidad } from './tipos'

// Solo cuentan las compras de al menos f.minimo. La primera que cuenta = bonoPrimera sellos; cada siguiente = 1.
// Los canjes descuentan tarjetas llenas.
export const cuentaParaSello = (total: number, f: Fidelidad) => total >= f.minimo

// Sellos de la tarjeta actual a partir de los conteos (la página pública solo recibe conteos, no las compras)
export function sellosDe(canjes: number, compras: number, conSello: number, f: Fidelidad) {
  const ganados = conSello === 0 ? 0 : f.bonoPrimera + (conSello - 1)
  const sellos = Math.min(Math.max(0, ganados - canjes * f.meta), f.meta)
  return { compras, comprasConSello: conSello, sellos, completa: sellos >= f.meta }
}

// Códigos de sellos
export const DIAS_CODIGO = 7
export const normalizarCodigo = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '')
