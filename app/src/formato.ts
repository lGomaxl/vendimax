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
// Idioma público predeterminado: español de México. Si se abre un negocio
// colombiano, la moneda, fecha y hora se ajustan a su región.
let pais: Pais = 'MX'
let zonaNegocio = 'America/Mexico_City'
export const ponerPais = (p: Pais | undefined, zona?: string) => {
  pais = p === 'CO' ? 'CO' : 'MX'
  zonaNegocio = zona || (pais === 'CO' ? 'America/Bogota' : 'America/Mexico_City')
}
export const paisActual = () => pais
export const idiomaActual = () => (pais === 'CO' ? 'es-CO' : 'es-MX')

// `p` permite mostrar negocios de diferentes países en el panel VendiMax.
export const dinero = (n: number, p?: Pais) => FORMATOS[p ?? pais].pesos.format(n)
export const cantidad = (n: number) => FORMATOS[pais].numero.format(n)
export const fecha = (iso: string) =>
  new Intl.DateTimeFormat(idiomaActual(), {
    dateStyle: 'medium', timeStyle: 'short', timeZone: zonaNegocio,
  }).format(new Date(iso))

// Etiqueta AAAA-MM-DD del día LOCAL del establecimiento, independiente del
// huso horario del celular del dueño. Los pedidos en Supabase se guardan en UTC.
export const diaLocal = (iso: string) => {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: zonaNegocio, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(iso))
  const valor = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? ''
  return `${valor('year')}-${valor('month')}-${valor('day')}`
}
export const unidadCorta = (u: string) => (u === 'unidad' ? (pais === 'CO' ? 'und' : 'pza') : u)
