// Formas de pago de la caja: Efectivo, Tarjeta (débito/crédito) y Transferencia (a una cuenta del negocio).
// Nequi y DaviPlata siguen existiendo como método en ventas viejas: se muestran como "Transferencia · Nequi".
import { NOMBRE_METODO, type MetodoPago, type Pais } from './data/tipos'

export type FormaPago = 'efectivo' | 'tarjeta' | 'transferencia'
export const FORMAS: { forma: FormaPago; nombre: string }[] = [
  { forma: 'efectivo', nombre: 'Efectivo' },
  { forma: 'tarjeta', nombre: 'Tarjeta' },
  { forma: 'transferencia', nombre: 'Transferencia' },
]
export const formaDe = (m: MetodoPago): FormaPago =>
  m === 'efectivo' ? 'efectivo' : m === 'tarjeta_debito' || m === 'tarjeta_credito' ? 'tarjeta' : 'transferencia'

// Cómo se muestra un pago en listas, recibos y reportes
export function etiquetaPago(metodo: MetodoPago, cuenta?: string): string {
  if (metodo === 'nequi' || metodo === 'daviplata') return `Transferencia · ${NOMBRE_METODO[metodo]}`
  if (metodo === 'transferencia') return cuenta ? `Transferencia · ${cuenta}` : 'Transferencia'
  return NOMBRE_METODO[metodo]
}

// Para escoger rápido al registrar las cuentas en Configuración (el dueño también puede escribir otra)
export const CUENTAS_SUGERIDAS: Record<Pais, string[]> = {
  CO: ['Llave Bre-B', 'Nequi', 'DaviPlata', 'Bancolombia', 'Davivienda', 'Banco de Bogotá', 'BBVA', 'Nu', 'Banco Caja Social'],
  MX: ['BBVA', 'Banorte', 'Santander', 'Banamex', 'Banco Azteca', 'HSBC', 'Scotiabank', 'Inbursa', 'BanCoppel', 'Nu', 'Mercado Pago', 'Spin by OXXO', 'Hey Banco'],
}

// Métodos para registrar un pago del negocio (egresos, compras). Si se edita uno viejo con Nequi/DaviPlata, se conserva.
export const METODOS_PAGO: MetodoPago[] = ['efectivo', 'transferencia', 'tarjeta_debito', 'tarjeta_credito']
export const metodosCon = (actual: MetodoPago) => (METODOS_PAGO.includes(actual) ? METODOS_PAGO : [...METODOS_PAGO, actual])
