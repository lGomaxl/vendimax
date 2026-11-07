const pesos = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 })
const numero = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 })
const fechaHora = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' })

export const dinero = (n: number) => pesos.format(n)
export const cantidad = (n: number) => numero.format(n)
export const fecha = (iso: string) => fechaHora.format(new Date(iso))
// Día local (AAAA-MM-DD): las fechas se guardan en UTC y una venta de las 10 p. m. ya es "mañana" en UTC.
export const diaLocal = (iso: string) => new Date(iso).toLocaleDateString('sv-SE')
export const unidadCorta = (u: string) => (u === 'unidad' ? 'und' : u)
