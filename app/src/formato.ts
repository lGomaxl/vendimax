import type { Pais } from './data/tipos'

// La moneda y el formato de números dependen del país del negocio abierto (lo pone el store al abrirlo)
const FORMATOS: Record<Pais, { pesos: Intl.NumberFormat; numero: Intl.NumberFormat }> = {
  CO: {
    pesos: new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }),
    numero: new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }),
  },
  // En México los precios pueden llevar centavos ($89.50)
  MX: {
    pesos: new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 0, maximumFractionDigits: 2 }),
    numero: new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 }),
  },
}
let pais: Pais = 'CO'
export const ponerPais = (p: Pais | undefined) => {
  pais = p === 'MX' ? 'MX' : 'CO'
}
export const paisActual = () => pais

const fechaHora = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' })

// `p` para pintar la plata de otro negocio (panel general con negocios de varios países)
export const dinero = (n: number, p?: Pais) => FORMATOS[p ?? pais].pesos.format(n)
export const cantidad = (n: number) => FORMATOS[pais].numero.format(n)
export const fecha = (iso: string) => fechaHora.format(new Date(iso))
// Día local (AAAA-MM-DD): las fechas se guardan en UTC y una venta de las 10 p. m. ya es "mañana" en UTC.
export const diaLocal = (iso: string) => new Date(iso).toLocaleDateString('sv-SE')
export const unidadCorta = (u: string) => (u === 'unidad' ? 'und' : u)
