export type Unidad = 'g' | 'ml' | 'unidad'

export type MetodoPago =
  | 'efectivo'
  | 'nequi'
  | 'daviplata'
  | 'transferencia'
  | 'tarjeta_credito'
  | 'tarjeta_debito'

// País del negocio: decide moneda, prefijo de WhatsApp, recibo y qué términos y aviso de privacidad ve el cliente
export type Pais = 'CO' | 'MX'
export const NOMBRE_PAIS: Record<Pais, string> = { CO: 'Colombia', MX: 'México' }

// Zonas de México (Colombia tiene una sola). La base acepta solo estas.
export const ZONAS_MX: { zona: string; nombre: string }[] = [
  { zona: 'America/Mexico_City', nombre: 'Centro (CDMX, Guadalajara, Puebla…)' },
  { zona: 'America/Monterrey', nombre: 'Monterrey' },
  { zona: 'America/Merida', nombre: 'Mérida' },
  { zona: 'America/Cancun', nombre: 'Quintana Roo (Cancún)' },
  { zona: 'America/Chihuahua', nombre: 'Chihuahua' },
  { zona: 'America/Mazatlan', nombre: 'Pacífico (Sinaloa, Nayarit, BCS)' },
  { zona: 'America/Hermosillo', nombre: 'Sonora' },
  { zona: 'America/Tijuana', nombre: 'Baja California' },
]

export type EstadoPedido = 'pendiente' | 'confirmado' | 'entregado' | 'anulado' | 'fiado'

export interface Insumo {
  id: number
  nombre: string
  unidad: Unidad
  // Stock del punto elegido arriba (o la suma de todos los puntos si se ven todos)
  stock: number
  // Stock de cada punto de venta: { [puntoId]: cantidad }. Sin fila = 0.
  stockPorPunto?: Record<number, number>
  stockMinimo?: number
  costoUnit: number
}

export interface LineaReceta {
  insumoId: number
  cantidad: number
}

export interface Producto {
  id: number
  nombre: string
  categoria: string
  imagen?: string
  precio: number
  receta: LineaReceta[]
  activo: boolean
  // Se arma con sabores de otros productos (pizza familiar: hasta 4 sabores, 8 porciones)
  sabores?: ConfigSabores
}

export interface ConfigSabores {
  max: number
  // Porciones personales que equivale; se reparten entre los sabores elegidos
  porciones: number
  // Productos que sirven de sabor
  opciones: number[]
}

// Sabor de una línea vendida: porciones = las de ESTE sabor (8 porciones / 2 sabores = 4)
export interface SaborLinea {
  productoId: number
  nombre: string
  porciones?: number
}

export interface PedidoItem {
  productoId: number | null
  nombre: string
  cantidad: number
  precioUnit: number
  sabores?: SaborLinea[]
  nota?: string
}

export interface Pedido {
  id: number
  // Punto de venta donde se hizo (Barona: Quintas o Restrepo)
  puntoId?: number
  numero: string
  fecha: string
  estado: EstadoPedido
  metodo: MetodoPago
  // Solo en transferencias: a qué cuenta del negocio llegó la plata (Nequi, BBVA…)
  cuenta?: string
  items: PedidoItem[]
  total: number
  // tiendana = importada; estimado = venta de ejemplo inventada (Restrepo, octubre 2026). Ninguna mueve inventario al anular.
  origen?: 'tiendana' | 'estimado'
  // Cliente del programa de fidelidad que hizo la compra
  clienteId?: number
  // Código de un solo uso que la caja le da al cliente para sumar los sellos de esta compra
  codigo?: string
  // Cajero que la hizo (sin cajero = el dueño desde su cuenta)
  cajeroId?: number
  anuladoEn?: string
  // Cajero que la anuló (anulada sin cajero = el dueño)
  anuladoPor?: number
  // Descuento al cobrar: subtotal del catálogo, lo rebajado y cómo se pidió (10 % o $5.000). total = subtotal − descuento
  subtotal?: number
  descuento?: number
  descuentoTipo?: TipoDescuento
  descuentoValor?: number
}

export type TipoDescuento = 'porcentaje' | 'valor'
// Lo que la caja escribe al cobrar; la base calcula el valor final
export interface Descuento {
  tipo: TipoDescuento
  valor: number
}

// Comprador de un negocio, registrado con el QR o a mano.
export interface Cliente {
  id: number
  nombre: string
  telefono: string
  cumple?: string // MM-DD
  creadoEn: string
  origen: 'qr' | 'manual'
  // Premios ya reclamados: cada uno gasta una tarjeta llena
  canjes: number
  // Autorización de tratamiento de datos (Ley 1581): cuándo y cómo la dio. Sin fecha = no hay prueba.
  autorizaEn?: string
  autorizaMedio?: 'qr' | 'caja'
}

// Tarjeta de sellos: `meta` sellos dan el premio; la primera compra marca `bonoPrimera`.
// Solo cuentan las compras de al menos `minimo` pesos (Barona: una porción de pizza).
export interface Fidelidad {
  minimo: number
  meta: number
  bonoPrimera: number
  premio: string
}

// Sede o caja de un negocio (Barona: Quintas y Restrepo). Cada una tiene su inventario y sus ventas.
export interface Punto {
  id: number
  nombre: string
  direccion: string
  activo: boolean
}

// Empleado que vende en la caja del celular. Entra con un PIN de 4 números (el PIN nunca llega a la app).
export interface Cajero {
  id: number
  nombre: string
  activo: boolean
  // 10 PIN mal puestos seguidos: no entra hasta que el dueño le ponga un PIN nuevo
  bloqueado?: boolean
  // Punto donde trabaja (sin punto: en todos). Es responsable de la caja de ese punto con su PIN
  puntoId?: number
}

// Celular o tablet vinculado como caja de un punto
export interface Caja {
  id: number
  puntoId: number
  nombre: string
  // Cajero en turno (sin cajero = pantalla de PIN)
  cajeroId?: number
  turnoDesde?: string
  creadoEn: string
}

// Cierre de caja guardado. Las cifras las calcula la base de datos al cerrar.
export interface Cierre {
  id: number
  puntoId: number
  cajeroId?: number
  // Nombre del cajero o correo del dueño
  hechoPor: string
  desde: string
  hasta: string
  ventas: number
  total: number
  porMetodo: Partial<Record<MetodoPago, number>>
  efectivoEsperado: number
  efectivoContado: number
  // contado − esperado: 0 cuadra, + sobra, − falta
  diferencia: number
  anuladas: number
  anuladoTotal: number
  nota: string
  // Efectivo con el que se abrió la caja y gastos pagados en efectivo durante el turno (esperado = base + ventas − gastos)
  base: number
  egresosEfectivo: number
}

// Caja abierta de un punto (una por local): sin ella no se puede vender
export interface Apertura {
  id: number
  puntoId: number
  base: number
  abiertaEn: string
  abiertaPor: string
  // Empleado responsable del turno (con su PIN); sin él, la abrió el dueño o el encargado
  cajeroId?: number
}

// Venta en pausa ("Mesa 3", "Laura"): todavía no es venta; al cobrarla se vuelve una
export interface CuentaAbierta {
  id: number
  puntoId: number
  nombre: string
  items: { productoId: number; cantidad: number; sabores?: number[]; nota?: string }[]
  creadaEn: string
  creadaPor: string
}

export type CategoriaEgreso =
  | 'materia_prima'
  | 'bebidas'
  | 'arriendo'
  | 'servicios'
  | 'nomina'
  | 'empaques_aseo'
  | 'publicidad'
  | 'mantenimiento'
  | 'otros'

export const NOMBRE_CATEGORIA: Record<CategoriaEgreso, string> = {
  materia_prima: 'Materia prima',
  bebidas: 'Bebidas',
  arriendo: 'Arriendo',
  servicios: 'Servicios públicos',
  nomina: 'Nómina',
  empaques_aseo: 'Empaques y aseo',
  publicidad: 'Publicidad',
  mantenimiento: 'Mantenimiento',
  otros: 'Otros',
}

// Pago que hace el negocio. Si es compra de un insumo con cantidad, esa cantidad entra al inventario del punto.
export interface Egreso {
  id: number
  // Sin punto = gasto del negocio en general
  puntoId?: number
  fecha: string // AAAA-MM-DD
  // Cuándo se registró (el cierre de caja resta los gastos en efectivo hechos durante el turno)
  creadoEn?: string
  concepto: string
  categoria: CategoriaEgreso
  proveedor: string
  valor: number
  metodo: MetodoPago
  // Solo en transferencias: de qué cuenta del negocio salió
  cuenta?: string
  insumoId?: number
  cantidad?: number
  nota: string
}

// Solicitud de inventario: el cajero pide, el jefe aprueba o rechaza y luego confirma lo que compró.
export type EstadoSolicitud = 'pendiente' | 'aprobada' | 'rechazada' | 'comprada'
export interface LineaSolicitud {
  insumoId: number
  cantidad: number
  valor?: number // solo en lo recibido
}
export interface Solicitud {
  id: number
  puntoId: number
  cajeroId?: number
  origen: 'caja' | 'aviso'
  estado: EstadoSolicitud
  items: LineaSolicitud[]
  recibido?: LineaSolicitud[]
  nota: string
  creadoEn: string
  respondidaEn?: string
  respondidaPor?: string
  compradaEn?: string
}

// Lo que tiene cada negocio por dentro.
export interface Datos {
  puntos: Punto[]
  egresos: Egreso[]
  cajeros: Cajero[]
  cajas: Caja[]
  cierres: Cierre[]
  solicitudes: Solicitud[]
  productos: Producto[]
  insumos: Insumo[]
  pedidos: Pedido[]
  siguienteNumero: number
  clientes: Cliente[]
  fidelidad: Fidelidad
  // Solo las cajas abiertas y las cuentas sin pagar de hoy
  aperturas: Apertura[]
  cuentas: CuentaAbierta[]
}

// Datos del recibo impreso del negocio
export interface Recibo {
  ancho: 58 | 80 // mm del papel térmico
  nit: string
  direccion: string
  telefono: string
  pie: string // mensaje al final, p. ej. "¡Gracias por tu compra!"
}

export type EstadoNegocio = 'activo' | 'prueba' | 'suspendido'

// Un cliente de VendiMax.
export interface Negocio {
  id: number
  nombre: string
  tipo: string
  dueno: string
  telefono: string
  correo: string
  ciudad: string
  logo?: string
  // Color de acento de su interfaz (hex); sin color usa el verde de VendiMax
  color?: string
  prefijo: string
  // Parte del link propio: vendimax…/barona-pizza (panel) y …/barona-pizza/registro (QR)
  slug: string
  // Imagen del sello de la tarjeta de fidelidad (Barona: la mascota); sin imagen se usa un ✓
  sello?: string
  estado: EstadoNegocio
  creadoEn: string
  recibo?: Partial<Recibo>
  pais: Pais
  // Zona horaria (America/Bogota, America/Mexico_City…): día de la caja, resumen y avisos del bot
  zona: string
  // Cuentas donde el negocio recibe transferencias, en el orden en que salen en la caja
  cuentas: string[]
  datos: Datos
}

export interface Plataforma {
  version: number
  negocios: Negocio[]
}

export const NOMBRE_ESTADO_NEGOCIO: Record<EstadoNegocio, string> = {
  activo: 'Activo',
  prueba: 'En prueba',
  suspendido: 'Suspendido',
}

export const NOMBRE_METODO: Record<MetodoPago, string> = {
  efectivo: 'Efectivo',
  nequi: 'Nequi',
  daviplata: 'DaviPlata',
  transferencia: 'Transferencia',
  tarjeta_credito: 'Tarjeta crédito',
  tarjeta_debito: 'Tarjeta débito',
}

export const NOMBRE_ESTADO: Record<EstadoPedido, string> = {
  pendiente: 'Pendiente',
  confirmado: 'Confirmado',
  entregado: 'Entregado',
  anulado: 'Anulado',
  fiado: 'Fiado',
}

// ───────────── Pronóstico (Prophet, calculado cada madrugada) ─────────────
export type Confianza = 'baja' | 'media' | 'alta'
export interface ModeloPronostico {
  puntoId: number
  generadoEn: string
  desde: string
  hasta: string
  diasDatos: number
  diasCerrados: number[] // 0 = lunes … 6 = domingo
  maeProphet: number | null
  maeBase: number | null
  confianza: Confianza
  nota: string
}
export interface DiaPronostico {
  puntoId: number
  dia: string // AAAA-MM-DD
  esperado: number
  minimo: number
  maximo: number
  evento: string
}
export interface InsumoPronostico {
  puntoId: number
  insumoId: number
  consumoDia: number
  alcanzaDias: number | null // null = más que el horizonte
  comprar: number
}
export interface Pronostico {
  modelos: ModeloPronostico[]
  dias: DiaPronostico[]
  insumos: InsumoPronostico[]
}
