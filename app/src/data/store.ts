// Almacén de la app, conectado a Supabase.
// Las pantallas leen una copia en memoria (useDatos, useNegocios…) que se llena desde la nube al iniciar sesión
// y se refresca sola cuando otra caja o el QR cambian algo (tiempo real). Los cambios se ven al instante en
// pantalla y se mandan a la nube; si la nube los rechaza, se avisa y se vuelve a cargar lo que hay allá.
// Ventas, anulaciones y ajustes de stock los hace la base de datos (funciones en supabase/migrations) para que
// dos celulares a la vez no repitan números ni descuadren el inventario.
import { useSyncExternalStore } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './nube'
import { FIDELIDAD_INICIAL } from './local'
import { ponerPais } from '../formato'
import { cuentaParaSello, DIAS_CODIGO, normalizarCodigo, sellosDe } from './sellos'
import type {
  Apertura,
  CuentaAbierta,
  Descuento,
  TipoDescuento,
  CategoriaEgreso,
  Egreso,
  Caja,
  Cajero,
  Cierre,
  Cliente,
  Datos,
  EstadoNegocio,
  EstadoPedido,
  Fidelidad,
  Insumo,
  LineaReceta,
  ConfigSabores,
  SaborLinea,
  MetodoPago,
  Negocio,
  Pais,
  Pedido,
  PedidoItem,
  Producto,
  Punto,
  Solicitud,
  Unidad,
} from './tipos'

export { FIDELIDAD_INICIAL }

// ───────────── Estado ─────────────

export type EstadoNube = 'cargando' | 'sin-sesion' | 'listo'

// Lo que la persona escribió al crear su cuenta; solo sirve para rellenar el formulario de su negocio
export interface DatosRegistro {
  nombre?: string
  negocio?: string
  ciudad?: string
  telefono?: string
  terminos?: string // versión de términos y privacidad aceptada al crear la cuenta (queda en user_metadata)
}

interface Nube {
  estado: EstadoNube
  correo?: string
  registro?: DatosRegistro
  // Entró con el enlace de "Olvidé mi contraseña": antes de seguir debe poner una nueva
  recuperando?: boolean
  // Entró con el enlace de un correo de invitación: crea su contraseña
  invitado?: boolean
  // Rol en el equipo de VendiMax (se da desde la página): plataforma = el dueño de VendiMax, completo = administrador,
  // soporte = ve y edita negocios pero no borra, no suspende ni ve clientes. Sin rol = dueño de un negocio o caja.
  rol: RolEquipo | null
  // plataforma o completo: crear, suspender y borrar negocios
  admin: boolean
  // Cualquier rol del equipo: ve el panel con todos los negocios
  equipo: boolean
  // Sesión anónima = celular de caja. Si ya está vinculado, `caja` dice de qué negocio y punto.
  anonima?: boolean
  caja?: Caja & { negocioId: number }
  // Encargado de un punto: negocio → el único punto que puede ver y manejar (la base de datos ya filtra lo demás)
  puntosFijos: Record<number, number>
  // Último error al guardar (se muestra arriba hasta cerrarlo)
  error: string | null
}

let nube: Nube = { estado: 'cargando', rol: null, admin: false, equipo: false, error: null, puntosFijos: {} }
let negocios: Negocio[] = []
let activoId: number | null = null
const oyentes = new Set<() => void>()
// Antes de pintar, la moneda queda en la del país del negocio abierto
const avisar = () => {
  const seleccionado = negocios.find((n) => n.id === activoId)
  ponerPais(seleccionado?.pais, seleccionado?.zona)
  oyentes.forEach((o) => o())
}

function suscribir(o: () => void) {
  oyentes.add(o)
  return () => {
    oyentes.delete(o)
  }
}

const VACIO: Datos = { puntos: [], egresos: [], cajeros: [], cajas: [], cierres: [], solicitudes: [], productos: [], insumos: [], pedidos: [], siguienteNumero: 1, clientes: [], fidelidad: FIDELIDAD_INICIAL, aperturas: [], cuentas: [] }
const negocioActivo = () => negocios.find((n) => n.id === activoId)
const crudo = (): Datos => negocioActivo()?.datos ?? VACIO

// ───────────── Punto de venta elegido ─────────────
// null = "Todos los puntos" (solo para mirar: ventas de todos y stock sumado). Para vender o mover inventario hace
// falta un punto. Cada negocio recuerda en este equipo el último punto elegido.

let puntoSel: number | null = null
const clavePunto = (negocioId: number) => `vendimax:punto:${negocioId}`

// Un negocio con un solo punto activo siempre trabaja en ese
function puntoInicial(n: Negocio | undefined): number | null {
  if (!n) return null
  const activos = n.datos.puntos.filter((p) => p.activo)
  if (n.datos.puntos.length <= 1) return n.datos.puntos[0]?.id ?? null
  let guardado: string | null = null
  try {
    guardado = localStorage.getItem(clavePunto(n.id))
  } catch {
    // sin almacenamiento: arranca en "Todos"
  }
  if (guardado === 'todos') return null
  const id = Number(guardado)
  return n.datos.puntos.some((p) => p.id === id) ? id : activos.length === 1 ? activos[0].id : null
}

export function elegirPunto(id: number | null) {
  // La caja vinculada trabaja siempre en su punto
  if (nube.caja) return
  puntoSel = id
  if (activoId != null)
    try {
      localStorage.setItem(clavePunto(activoId), id == null ? 'todos' : String(id))
    } catch {
      // sin almacenamiento: dura mientras la app esté abierta
    }
  avisar()
}

export const usePunto = (): number | null => useSyncExternalStore(suscribir, () => puntoSel)
export const usePuntos = (): Punto[] => useSyncExternalStore(suscribir, () => crudo().puntos)

// Lo que ven las pantallas: ventas e inventario del punto elegido (o de todos).
let cache: { datos: Datos; punto: number | null; vista: Datos } | null = null
function actual(): Datos {
  const datos = crudo()
  if (cache && cache.datos === datos && cache.punto === puntoSel) return cache.vista
  const p = puntoSel
  const vista: Datos =
    p == null
      ? datos
      : {
          ...datos,
          pedidos: datos.pedidos.filter((x) => x.puntoId === p),
          insumos: datos.insumos.map((i) => ({ ...i, stock: i.stockPorPunto?.[p] ?? 0 })),
          cierres: datos.cierres.filter((x) => x.puntoId === p),
          solicitudes: datos.solicitudes.filter((x) => x.puntoId === p),
          egresos: datos.egresos.filter((x) => x.puntoId === p),
          aperturas: datos.aperturas.filter((x) => x.puntoId === p),
          cuentas: datos.cuentas.filter((x) => x.puntoId === p),
        }
  cache = { datos, punto: p, vista }
  return vista
}

// Suma o resta insumos en un punto (en memoria, mientras la nube confirma).
function moverLocal(insumos: Insumo[], punto: number, cambios: Map<number, number>, signo: 1 | -1): Insumo[] {
  return insumos.map((i) => {
    const d = cambios.get(i.id)
    if (!d) return i
    const porPunto = { ...i.stockPorPunto, [punto]: (i.stockPorPunto?.[punto] ?? 0) + signo * d }
    return { ...i, stockPorPunto: porPunto, stock: Object.values(porPunto).reduce((a, b) => a + b, 0) }
  })
}

// Punto donde se hace una venta o un movimiento: el elegido, o el único activo.
export function puntoDeTrabajo(): number | null {
  if (puntoSel != null) return puntoSel
  const activos = crudo().puntos.filter((p) => p.activo)
  return activos.length === 1 ? activos[0].id : null
}

export const useNube = (): Nube => useSyncExternalStore(suscribir, () => nube)
// ¿Soy encargado de un solo punto en el negocio abierto? (no ve Quintas, ni productos, ni configuración)
export const useEncargado = (): boolean =>
  useSyncExternalStore(suscribir, () => activoId != null && nube.puntosFijos[activoId] != null)
export const useDatos = (): Datos => useSyncExternalStore(suscribir, actual)
export const useNegocio = (): Negocio | undefined => useSyncExternalStore(suscribir, negocioActivo)
export const useNegocios = (): Negocio[] => useSyncExternalStore(suscribir, () => negocios)

function ponerNube(cambios: Partial<Nube>) {
  nube = { ...nube, ...cambios }
  avisar()
}

export const cerrarError = () => ponerNube({ error: null })

// Cambia en memoria un negocio (copia nueva para que React lo note).
function cambiarNegocio(id: number, f: (n: Negocio) => Negocio) {
  negocios = negocios.map((n) => (n.id === id ? f(n) : n))
  avisar()
}
function cambiarDatos(f: (d: Datos) => Datos) {
  if (activoId != null) cambiarNegocio(activoId, (n) => ({ ...n, datos: f(n.datos) }))
}

// ───────────── De la base de datos a la app ─────────────

type Fila = Record<string, unknown>
const num = (x: unknown) => Number(x ?? 0)
const opc = <T>(x: unknown) => (x == null ? undefined : (x as T))
// El jsonb que llega de la base no es confiable: solo se aceptan arreglos y, dentro, objetos.
const objetos = (x: unknown): Fila[] =>
  Array.isArray(x) ? x.filter((e): e is Fila => e != null && typeof e === 'object' && !Array.isArray(e)) : []
const objeto = (x: unknown): Fila => (x != null && typeof x === 'object' && !Array.isArray(x) ? (x as Fila) : {})

const aProducto = (f: Fila): Producto => ({
  id: num(f.id),
  nombre: f.nombre as string,
  categoria: f.categoria as string,
  grupo: typeof f.grupo === 'string' && f.grupo ? f.grupo : undefined,
  imagen: opc(f.imagen),
  precio: num(f.precio),
  receta: objetos(f.receta).map((r): LineaReceta => ({ insumoId: num(r.insumoId), cantidad: num(r.cantidad) })),
  activo: f.activo as boolean,
  ...(f.sabores && typeof f.sabores === 'object'
    ? {
        sabores: {
          max: num(objeto(f.sabores).max),
          porciones: num(objeto(f.sabores).porciones),
          opciones: (Array.isArray(objeto(f.sabores).opciones) ? (objeto(f.sabores).opciones as unknown[]) : []).map(num),
        } satisfies ConfigSabores,
      }
    : {}),
})

const aInsumo = (f: Fila, stock: Fila[]): Insumo => {
  const id = num(f.id)
  const stockPorPunto: Record<number, number> = {}
  for (const s of stock) if (num(s.insumo_id) === id) stockPorPunto[num(s.punto_id)] = num(s.cantidad)
  return {
    id,
    nombre: f.nombre as string,
    unidad: f.unidad as Unidad,
    stock: Object.values(stockPorPunto).reduce((a, b) => a + b, 0),
    stockPorPunto,
    stockMinimo: f.stock_minimo == null ? undefined : num(f.stock_minimo),
    diasEntrega: f.dias_entrega == null ? undefined : num(f.dias_entrega),
    vidaUtilDias: f.vida_util_dias == null ? undefined : num(f.vida_util_dias),
    costoUnit: num(f.costo_unit),
  }
}

const aPunto = (f: Fila): Punto => ({
  id: num(f.id),
  nombre: f.nombre as string,
  direccion: (f.direccion as string) ?? '',
  activo: f.activo as boolean,
})

export const aPedido = (f: Fila): Pedido => ({
  id: num(f.id),
  ...(f.punto_id != null ? { puntoId: num(f.punto_id) } : {}),
  numero: f.numero as string,
  fecha: new Date(f.fecha as string).toISOString(),
  estado: f.estado as EstadoPedido,
  metodo: f.metodo as MetodoPago,
  ...(f.cuenta ? { cuenta: f.cuenta as string } : {}),
  items: objetos(f.items).map((it): PedidoItem => ({
    ...(it as unknown as PedidoItem),
    productoId: it.productoId == null ? null : num(it.productoId),
    cantidad: num(it.cantidad),
    precioUnit: num(it.precioUnit),
    ...(Array.isArray(it.sabores)
      ? {
          sabores: objetos(it.sabores).map(
            (s): SaborLinea => ({ productoId: num(s.productoId), nombre: String(s.nombre ?? ''), porciones: num(s.porciones) }),
          ),
        }
      : {}),
    ...(typeof it.nota === 'string' && it.nota.trim() ? { nota: it.nota.trim() } : {}),
  })),
  total: num(f.total),
  ...(f.origen ? { origen: f.origen as Pedido['origen'] } : {}),
  ...(f.cliente_id != null ? { clienteId: num(f.cliente_id) } : {}),
  ...(f.codigo ? { codigo: f.codigo as string } : {}),
  ...(f.cajero_id != null ? { cajeroId: num(f.cajero_id) } : {}),
  ...(f.anulado_en ? { anuladoEn: new Date(f.anulado_en as string).toISOString() } : {}),
  ...(f.anulado_por != null ? { anuladoPor: num(f.anulado_por) } : {}),
  ...(f.subtotal != null ? { subtotal: num(f.subtotal) } : {}),
  ...(num(f.descuento) > 0
    ? { descuento: num(f.descuento), descuentoTipo: f.descuento_tipo as TipoDescuento, descuentoValor: num(f.descuento_valor) }
    : {}),
})

const aEgreso = (f: Fila): Egreso => ({
  id: num(f.id),
  ...(f.punto_id != null ? { puntoId: num(f.punto_id) } : {}),
  fecha: f.fecha as string,
  ...(f.creado_en ? { creadoEn: new Date(f.creado_en as string).toISOString() } : {}),
  concepto: f.concepto as string,
  categoria: f.categoria as CategoriaEgreso,
  proveedor: (f.proveedor as string) ?? '',
  valor: num(f.valor),
  metodo: f.metodo as MetodoPago,
  ...(f.cuenta ? { cuenta: f.cuenta as string } : {}),
  ...(f.insumo_id != null ? { insumoId: num(f.insumo_id), cantidad: num(f.cantidad) } : {}),
  nota: (f.nota as string) ?? '',
})

const aCajero = (f: Fila): Cajero => ({
  id: num(f.id),
  nombre: f.nombre as string,
  activo: f.activo as boolean,
  bloqueado: f.bloqueado === true,
  puntoId: f.punto_id == null ? undefined : num(f.punto_id),
})

const aCaja = (f: Fila): Caja => ({
  id: num(f.id),
  puntoId: num(f.punto_id),
  nombre: f.nombre as string,
  ...(f.cajero_id != null ? { cajeroId: num(f.cajero_id) } : {}),
  ...(f.turno_desde ? { turnoDesde: new Date(f.turno_desde as string).toISOString() } : {}),
  creadoEn: new Date(f.creado_en as string).toISOString(),
})

export const aCierre = (f: Fila): Cierre => ({
  id: num(f.id),
  puntoId: num(f.punto_id),
  ...(f.cajero_id != null ? { cajeroId: num(f.cajero_id) } : {}),
  hechoPor: f.hecho_por as string,
  desde: new Date(f.desde as string).toISOString(),
  hasta: new Date(f.hasta as string).toISOString(),
  ventas: num(f.ventas),
  total: num(f.total),
  porMetodo: Object.fromEntries(Object.entries((f.por_metodo as Record<string, unknown>) ?? {}).map(([k, v]) => [k, num(v)])),
  efectivoEsperado: num(f.efectivo_esperado),
  efectivoContado: num(f.efectivo_contado),
  diferencia: num(f.diferencia),
  anuladas: num(f.anuladas),
  anuladoTotal: num(f.anulado_total),
  nota: (f.nota as string) ?? '',
  base: num(f.base ?? 0),
  egresosEfectivo: num(f.egresos_efectivo ?? 0),
})

export const aApertura = (f: Fila): Apertura => ({
  id: num(f.id),
  puntoId: num(f.punto_id),
  base: num(f.base),
  abiertaEn: new Date(f.abierta_en as string).toISOString(),
  abiertaPor: f.abierta_por as string,
  cajeroId: f.cajero_id == null ? undefined : num(f.cajero_id),
})

export const aCuentaAbierta = (f: Fila): CuentaAbierta => ({
  id: num(f.id),
  puntoId: num(f.punto_id),
  nombre: f.nombre as string,
  items: objetos(f.items).map((l) => ({
    productoId: num(l.productoId),
    cantidad: num(l.cantidad),
    ...(Array.isArray(l.sabores) ? { sabores: (l.sabores as unknown[]).map(num) } : {}),
    ...(typeof l.nota === 'string' && l.nota.trim() ? { nota: l.nota.trim() } : {}),
  })),
  creadaEn: new Date(f.creada_en as string).toISOString(),
  creadaPor: f.creada_por as string,
})

const lineas = (x: unknown) =>
  objetos(x).map((l) => ({
    insumoId: num(l.insumoId),
    cantidad: num(l.cantidad),
    ...(l.valor != null ? { valor: num(l.valor) } : {}),
  }))
const fecha = (x: unknown) => (x ? new Date(x as string).toISOString() : undefined)
export const aSolicitud = (f: Fila): Solicitud => ({
  id: num(f.id),
  puntoId: num(f.punto_id),
  ...(f.cajero_id != null ? { cajeroId: num(f.cajero_id) } : {}),
  origen: f.origen === 'aviso' ? 'aviso' : 'caja',
  estado: f.estado as Solicitud['estado'],
  items: lineas(f.items),
  ...(f.recibido != null ? { recibido: lineas(f.recibido) } : {}),
  nota: (f.nota as string) ?? '',
  creadoEn: new Date(f.creado_en as string).toISOString(),
  respondidaEn: fecha(f.respondida_en),
  respondidaPor: opc(f.respondida_por),
  compradaEn: fecha(f.comprada_en),
})

const aCliente = (f: Fila): Cliente => ({
  id: num(f.id),
  nombre: f.nombre as string,
  telefono: f.telefono as string,
  cumple: opc(f.cumple),
  creadoEn: new Date(f.creado_en as string).toISOString(),
  origen: f.origen as Cliente['origen'],
  canjes: num(f.canjes),
  autorizaEn: f.autoriza_datos_en ? new Date(f.autoriza_datos_en as string).toISOString() : undefined,
  autorizaMedio: opc(f.autoriza_medio) as Cliente['autorizaMedio'],
})

type Hijos = { puntos: Fila[]; egresos: Fila[]; cajeros: Fila[]; cajas: Fila[]; cierres: Fila[]; solicitudes: Fila[]; stock: Fila[]; productos: Fila[]; insumos: Fila[]; pedidos: Fila[]; clientes: Fila[]; aperturas: Fila[]; cuentas: Fila[] }
const aNegocio = (f: Fila, hijos: Hijos): Negocio => {
  const id = num(f.id)
  const de = (filas: Fila[]) => filas.filter((x) => num(x.negocio_id) === id)
  return {
    id,
    nombre: f.nombre as string,
    tipo: f.tipo as string,
    dueno: f.dueno as string,
    telefono: f.telefono as string,
    correo: f.correo as string,
    ciudad: f.ciudad as string,
    logo: opc(f.logo),
    color: opc(f.color),
    sello: opc(f.sello),
    prefijo: f.prefijo as string,
    slug: f.slug as string,
    estado: f.estado as EstadoNegocio,
    creadoEn: new Date(f.creado_en as string).toISOString(),
    recibo: objeto(f.recibo) as Negocio['recibo'],
    pais: f.pais === 'MX' ? 'MX' : 'CO',
    zona: typeof f.zona === 'string' ? f.zona : 'America/Bogota',
    cuentas: Array.isArray(f.cuentas) ? (f.cuentas as unknown[]).filter((c): c is string => typeof c === 'string') : [],
    datos: {
      puntos: de(hijos.puntos).map(aPunto),
      egresos: de(hijos.egresos).map(aEgreso),
      cajeros: de(hijos.cajeros).map(aCajero),
      // La caja del celular ve su propia fila; la del dueño, las de sus puntos
      cajas: de(hijos.cajas).map(aCaja),
      cierres: de(hijos.cierres).map(aCierre),
      solicitudes: de(hijos.solicitudes).map(aSolicitud),
      productos: de(hijos.productos).map(aProducto),
      insumos: de(hijos.insumos).map((i) => aInsumo(i, de(hijos.stock))),
      pedidos: de(hijos.pedidos).map(aPedido),
      siguienteNumero: num(f.siguiente_numero),
      clientes: de(hijos.clientes).map(aCliente),
      fidelidad: { ...FIDELIDAD_INICIAL, ...(objeto(f.fidelidad) as Partial<Fidelidad>) },
      aperturas: de(hijos.aperturas).map(aApertura),
      cuentas: de(hijos.cuentas).map(aCuentaAbierta),
    },
  }
}

// La API entrega máximo 1000 filas por consulta: se piden por páginas.
async function todas(tabla: string, orden: string, ascendente = true, desempate = 'id', columnas = '*'): Promise<Fila[]> {
  const filas: Fila[] = []
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await supabase
      .from(tabla)
      .select(columnas)
      .order(orden, { ascending: ascendente })
      .order(desempate, { ascending: ascendente })
      .range(desde, desde + 999)
    if (error) throw error
    filas.push(...(data as unknown as Fila[]))
    if (data.length < 1000) return filas
  }
}

const COLUMNAS_NEGOCIO =
  'id,nombre,tipo,dueno,telefono,ciudad,logo,color,sello,prefijo,slug,estado,siguiente_numero,fidelidad,creado_en,recibo,pais,cuentas,zona'

let cargando: Promise<void> | null = null
let otraVez = false

// Trae todo lo que el usuario puede ver. Si llega otro aviso mientras carga, vuelve a cargar al terminar.
export function recargar(): Promise<void> {
  if (cargando) {
    otraVez = true
    return cargando
  }
  cargando = (async () => {
    try {
      // La caja del celular no ve egresos: la consulta le devuelve vacío
      const [filasNegocios, puntos, egresos, cajeros, cajas, cierres, solicitudes, stock, productos, insumos, pedidos, clientes, miRol] = await Promise.all([
        // negocio.correo no se lee directo (soporte no debe verlo): llega aparte con correos_negocios
        todas('negocio', 'creado_en', true, 'id', COLUMNAS_NEGOCIO),
        todas('punto', 'id'),
        todas('egreso', 'fecha', false),
        todas('cajero', 'nombre'),
        todas('caja', 'id'),
        todas('cierre', 'hasta', false),
        // Si la tabla aún no existe (app publicada antes que la migración), no tumba la carga
        todas('solicitud', 'creado_en', false).catch(() => [] as Fila[]),
        todas('stock', 'punto_id', true, 'insumo_id'),
        todas('producto', 'id'),
        todas('insumo', 'id'),
        todas('pedido', 'fecha', false),
        todas('cliente', 'id'),
        supabase.rpc('mi_rol'),
      ])
      // Cajas abiertas y cuentas sin pagar (pocas filas; si la tabla aún no existe, no tumba la carga)
      const [aperturas, cuentas] = await Promise.all([
        supabase.from('apertura').select('*').is('cerrada_en', null).then((r) => (r.error ? [] : (r.data as Fila[]))),
        supabase.from('cuenta_abierta').select('*').order('creada_en').then((r) => (r.error ? [] : (r.data as Fila[]))),
      ])
      const { data: filasCorreos } = await supabase.rpc('correos_negocios')
      // Mis membresías: con punto = encargado de ese punto (el admin ve todas: se filtran las mías)
      const { data: filasMiembro } = await supabase.from('miembro').select('negocio_id,punto_id,usuario_id')
      const puntosFijos: Record<number, number> = {}
      for (const m of (filasMiembro as Fila[] | null) ?? [])
        if (m.usuario_id === usuarioId && m.punto_id != null) puntosFijos[num(m.negocio_id)] = num(m.punto_id)
      const correos = new Map(((filasCorreos as Fila[] | null) ?? []).map((c) => [num(c.negocio_id), c.correo]))
      for (const f of filasNegocios) f.correo = correos.get(num(f.id)) ?? ''
      // Un negocio con una fila dañada no debe tumbar la carga de todos los demás
      negocios = filasNegocios.flatMap((f) => {
        try {
          return [aNegocio(f, { puntos, egresos, cajeros, cajas, cierres, solicitudes, stock, productos, insumos, pedidos, clientes, aperturas, cuentas })]
        } catch (e) {
          console.error(`No se pudo leer el negocio ${String(f.id)}:`, e)
          return []
        }
      })
      // Celular de caja: su negocio y su punto, fijos
      const mia = nube.anonima ? cajas.find((c) => c.usuario_id === usuarioId) : undefined
      const caja = mia ? { ...aCaja(mia), negocioId: num(mia.negocio_id) } : undefined
      if (caja) {
        activoId = caja.negocioId
        puntoSel = caja.puntoId
      }
      // Si borraron o cambiaron el punto elegido, se vuelve a escoger
      const n = negocioActivo()
      if (n && puntoSel != null && !n.datos.puntos.some((p) => p.id === puntoSel)) puntoSel = puntoInicial(n)
      nube = { ...nube, estado: 'listo', ...permisos(miRol.data as RolEquipo | null), caja, puntosFijos }
      cache = null
      avisar()
    } catch (e) {
      ponerNube({ error: `No se pudieron cargar los datos: ${mensaje(e)}` })
    } finally {
      cargando = null
      if (otraVez) {
        otraVez = false
        void recargar()
      }
    }
  })()
  return cargando
}

// ───────────── Sesión y tiempo real ─────────────

let canal: ReturnType<typeof supabase.channel> | null = null
let espera: ReturnType<typeof setTimeout> | undefined

function escucharCambios() {
  if (canal) return
  canal = supabase
    .channel('vendimax')
    .on('postgres_changes', { event: '*', schema: 'public' }, () => {
      // Una venta cambia varias tablas a la vez: se agrupan los avisos en una sola recarga
      clearTimeout(espera)
      espera = setTimeout(() => void recargar(), 500)
    })
    .subscribe()
}

let usuarioId: string | null = null

function alCambiarSesion(sesion: Session | null) {
  if (!sesion) {
    if (canal) void supabase.removeChannel(canal)
    canal = null
    negocios = []
    activoId = null
    puntoSel = null
    usuarioId = null
    nube = { estado: 'sin-sesion', rol: null, admin: false, equipo: false, error: null, puntosFijos: {} }
    avisar()
    return
  }
  const primeraVez = nube.estado !== 'listo' || usuarioId !== sesion.user.id
  usuarioId = sesion.user.id
  nube = {
    ...nube,
    correo: sesion.user.email || undefined,
    registro: sesion.user.user_metadata as DatosRegistro,
    anonima: sesion.user.is_anonymous === true,
  }
  if (primeraVez) {
    void recargar()
    escucharCambios()
  }
}

if (typeof window !== 'undefined') {
  // La página pública del QR no necesita sesión ni datos del negocio
  const esRegistro = /\/registro\/?$/.test(location.pathname) || location.hash.startsWith('#/registro/')
  if (!esRegistro) {
    let llegoPorInvitacion = new URLSearchParams(location.search).get('invitacion') === '1'
    if (llegoPorInvitacion) history.replaceState(null, '', location.pathname + location.hash)
    supabase.auth.onAuthStateChange((evento, sesion) => {
      // No llamar a Supabase dentro de este aviso (se bloquea): se deja para el siguiente turno
      if (evento === 'PASSWORD_RECOVERY') ponerNube({ recuperando: true })
      // Enlace del correo de invitación (/entrar?invitacion=1): primero crea su contraseña
      if (llegoPorInvitacion && sesion && (evento === 'SIGNED_IN' || evento === 'INITIAL_SESSION')) {
        llegoPorInvitacion = false
        ponerNube({ recuperando: true, invitado: true })
      }
      if (evento === 'INITIAL_SESSION' || evento === 'SIGNED_IN' || evento === 'SIGNED_OUT' || evento === 'PASSWORD_RECOVERY')
        setTimeout(() => alCambiarSesion(sesion), 0)
    })
    // Al volver a la app (el celular la dejó en segundo plano) se trae lo último
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && nube.estado === 'listo') void recargar()
    })
  }
}

export async function entrar(correo: string, clave: string): Promise<string | null> {
  const { error } = await supabase.auth.signInWithPassword({ email: correo.trim(), password: clave })
  if (!error) return null
  if (error.message.includes('Invalid login')) return 'Correo o contraseña incorrectos.'
  if (error.message.includes('Email not confirmed')) return 'Falta confirmar el correo (revisa tu bandeja de entrada).'
  return `No se pudo entrar: ${error.message}`
}

// Al salir se vuelve a la landing (/): /admin o /<negocio> sin sesión no son páginas
export const salir = async () => {
  await supabase.auth.signOut()
  history.replaceState(null, '', '/')
  dispatchEvent(new PopStateEvent('popstate'))
}

// Cuenta nueva. Si el proyecto pide confirmar el correo, no entra hasta abrir el enlace que le llega.
export async function crearCuenta(
  correo: string,
  clave: string,
  datos: Required<DatosRegistro>,
): Promise<{ error: string } | { confirmar: boolean }> {
  const { data, error } = await supabase.auth.signUp({
    email: correo.trim(),
    password: clave,
    options: { data: datos, emailRedirectTo: location.origin },
  })
  if (error) {
    if (/already registered|already been registered/i.test(error.message)) return { error: 'Ese correo ya tiene cuenta. Entra con tu contraseña.' }
    if (/signups not allowed/i.test(error.message)) return { error: 'El registro está cerrado por ahora. Pídele una cuenta al equipo de VendiMax.' }
    if (/password/i.test(error.message)) return { error: 'La contraseña es muy débil: usa al menos 8 caracteres, con letras y números.' }
    if (/rate limit/i.test(error.message)) return { error: 'Se enviaron muchos correos en poco tiempo. Espera unos minutos e inténtalo otra vez.' }
    return { error: `No se pudo crear la cuenta: ${mensaje(error)}` }
  }
  // Con confirmación activa, Supabase responde sin sesión (y sin identidades si el correo ya existía)
  if (!data.session && data.user && data.user.identities?.length === 0)
    return { error: 'Ese correo ya tiene cuenta. Entra con tu contraseña.' }
  return { confirmar: !data.session }
}

// "Olvidé mi contraseña": manda un correo con un enlace que abre la app lista para poner una clave nueva.
export async function recuperarClave(correo: string): Promise<string | null> {
  const { error } = await supabase.auth.resetPasswordForEmail(correo.trim(), { redirectTo: location.origin })
  if (!error) return null
  if (/rate limit|seconds/i.test(error.message)) return 'Ya te enviamos un correo hace poco. Espera un minuto e inténtalo otra vez.'
  return `No se pudo enviar el correo: ${mensaje(error)}`
}

export async function cambiarClave(clave: string): Promise<string | null> {
  const { error } = await supabase.auth.updateUser({ password: clave })
  if (error) {
    if (/different from the old/i.test(error.message)) return 'La nueva contraseña tiene que ser distinta a la anterior.'
    if (/weak|password/i.test(error.message)) return 'La contraseña es muy débil: usa al menos 8 caracteres, con letras y números.'
    return `No se pudo cambiar la contraseña: ${mensaje(error)}`
  }
  ponerNube({ recuperando: false, invitado: false })
  return null
}

// Primer ingreso de una cuenta nueva: crea su negocio (en prueba) y lo abre.
export async function crearMiNegocio(d: { nombre: string; tipo: string; ciudad: string; telefono: string; pais: Pais }): Promise<string | null> {
  const { data, error } = await supabase.rpc('crear_mi_negocio', {
    p_nombre: d.nombre,
    p_tipo: d.tipo,
    p_ciudad: d.ciudad,
    p_telefono: d.telefono,
    p_pais: d.pais,
  })
  if (error) return mensaje(error)
  await recargar()
  abrirNegocio(num(data))
  return null
}

// Invitaciones a ser encargado de un punto, para el correo (confirmado) de esta cuenta
export interface Invitacion {
  negocioId: number
  negocio: string
  punto: string
}
export async function misInvitaciones(): Promise<Invitacion[]> {
  const { data } = await supabase.rpc('mis_invitaciones')
  return ((data as Fila[] | null) ?? []).map((f) => ({
    negocioId: num(f.negocio_id),
    negocio: f.negocio as string,
    punto: f.punto as string,
  }))
}
export async function aceptarInvitacion(negocioId: number): Promise<string | null> {
  const { error } = await supabase.rpc('aceptar_invitacion', { p_negocio: negocioId })
  if (error) return mensaje(error)
  await recargar()
  abrirNegocio(negocioId)
  return null
}

// ───────────── Guardar en la nube ─────────────

function mensaje(e: unknown): string {
  const m = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e)
  if (/fetch|network|Load failed/i.test(m)) return 'no hay conexión a internet'
  return m
}

type Respuesta = { error: { message: string; code?: string } | null }

// Manda un cambio que ya se mostró en pantalla. Si falla, avisa y vuelve a dejar la pantalla como la nube.
async function enviar(peticion: PromiseLike<Respuesta>) {
  try {
    const { error } = await peticion
    if (error) throw error
  } catch (e) {
    ponerNube({ error: `No se guardó el último cambio: ${mensaje(e)}.` })
    void recargar()
  }
}

// ───────────── Clientes de VendiMax (negocios) ─────────────

// "Barona Pizza" → "barona-pizza". Rutas reservadas de la app no se pueden usar.
const RESERVADOS = new Set(['assets', 'barona', 'registro', 'api', 'admin', 'vite.svg', 'inicio', 'entrar', 'crear-cuenta', 'terminos', 'privacidad', 'equipo'])
export const hacerSlug = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
export const slugValido = (slug: string, usados: string[]) =>
  /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) && !RESERVADOS.has(slug) && !usados.includes(slug)

function slugLibre(nombre: string, usados: string[]) {
  const base = hacerSlug(nombre) || 'negocio'
  let slug = base
  for (let i = 2; !slugValido(slug, usados); i++) slug = `${base}-${i}`
  return slug
}

// La app instalada abre en el último lugar donde estaba la persona (panel general o un negocio)
const CLAVE_ULTIMO = 'vendimax:ultimo'
export function recordarUbicacion() {
  try {
    localStorage.setItem(CLAVE_ULTIMO, location.pathname)
  } catch {
    // sin almacenamiento: abre en el panel general
  }
}
export function ultimaUbicacion() {
  try {
    return localStorage.getItem(CLAVE_ULTIMO)
  } catch {
    return null
  }
}

// Abre un negocio y deja su link en la barra (vendimax…/barona-pizza) para poder compartirlo o recargar.
export function abrirNegocio(id: number | null, actualizarUrl = true) {
  if (id !== activoId) puntoSel = puntoInicial(negocios.find((n) => n.id === id))
  activoId = id
  if (actualizarUrl) {
    // Sin negocio: el equipo de VendiMax va a su panel /admin (RUTA_ADMIN en Bienvenida.tsx)
    const ruta = id ? `/${negocios.find((n) => n.id === id)?.slug ?? ''}` : nube.equipo ? '/admin' : '/'
    if (location.pathname !== ruta || location.hash) history.pushState(null, '', ruta)
    recordarUbicacion()
  }
  avisar()
}

export type DatosNegocio = Omit<Negocio, 'id' | 'creadoEn' | 'datos'>

export const negocioPorSlug = (slug: string) => negocios.find((n) => n.slug === slug)

const filaNegocio = (n: DatosNegocio) => ({
  nombre: n.nombre,
  tipo: n.tipo,
  dueno: n.dueno,
  telefono: n.telefono,
  correo: n.correo,
  ciudad: n.ciudad,
  logo: n.logo ?? null,
  color: n.color ?? null,
  sello: n.sello ?? null,
  prefijo: n.prefijo,
  slug: n.slug,
  estado: n.estado,
  pais: n.pais,
  zona: n.zona,
})

export async function crearNegocio(n: DatosNegocio): Promise<number | null> {
  const usados = negocios.map((x) => x.slug)
  const slug = slugValido(n.slug, usados) ? n.slug : slugLibre(n.nombre, usados)
  const logo = await subirImagen(n.logo, 'plataforma')
  const { data, error } = await supabase
    .from('negocio')
    .insert({ ...filaNegocio({ ...n, slug, logo }), fidelidad: FIDELIDAD_INICIAL, cuentas: n.cuentas })
    .select('id')
    .single()
  if (error) {
    ponerNube({ error: `No se pudo crear el negocio: ${mensaje(error)}.` })
    return null
  }
  await recargar()
  return num(data.id)
}

export function editarNegocio(id: number, cambios: DatosNegocio) {
  cambiarNegocio(id, (n) => ({ ...n, ...cambios }))
  void (async () => {
    const logo = await subirImagen(cambios.logo, String(id))
    if (logo !== cambios.logo) cambiarNegocio(id, (n) => ({ ...n, logo }))
    await enviar(supabase.from('negocio').update(filaNegocio({ ...cambios, logo })).eq('id', id))
  })()
}

// ───────────── Roles del equipo de VendiMax ─────────────

export type RolEquipo = 'plataforma' | 'completo' | 'soporte'
export const NOMBRE_ROL: Record<RolEquipo, string> = {
  plataforma: 'Dueño de VendiMax',
  completo: 'Administrador completo',
  soporte: 'Soporte',
}
function permisos(r: RolEquipo | null) {
  const rol = r === 'plataforma' || r === 'completo' || r === 'soporte' ? r : null
  return { rol, admin: rol === 'plataforma' || rol === 'completo', equipo: rol != null }
}

export interface MiembroEquipo {
  correo: string
  rol: RolEquipo
  asignadoEn: string
  soyYo: boolean
}

// Solo el dueño de VendiMax puede leerlos y cambiarlos (lo revisa la base de datos)
export async function rolesEquipo(): Promise<MiembroEquipo[] | string> {
  const { data, error } = await supabase.rpc('roles_equipo')
  if (error) return mensaje(error)
  return ((data as Fila[] | null) ?? []).map((f) => ({
    correo: f.correo as string,
    rol: f.rol as RolEquipo,
    asignadoEn: f.asignado_en as string,
    soyYo: f.soy_yo === true,
  }))
}
export async function darRol(correo: string, rol: Exclude<RolEquipo, 'plataforma'>): Promise<string | null> {
  const { error } = await supabase.rpc('dar_rol', { p_correo: correo.trim(), p_rol: rol })
  return error ? mensaje(error) : null
}
export async function quitarRol(correo: string): Promise<string | null> {
  const { error } = await supabase.rpc('quitar_rol', { p_correo: correo })
  return error ? mensaje(error) : null
}

// ───────────── Equipo del negocio (dueños y encargados de punto) ─────────────

export interface PersonaNegocio {
  correo: string
  rol: 'dueno' | 'encargado'
  puntoId?: number
  // Invitado que todavía no crea su cuenta o no confirma el correo
  pendiente: boolean
  soyYo: boolean
}

// Solo el dueño (o el equipo de VendiMax) puede verlo: lo revisa la base de datos
export async function equipoNegocio(id: number): Promise<PersonaNegocio[] | string> {
  const { data, error } = await supabase.rpc('equipo_negocio', { p_negocio: id })
  if (error) return mensaje(error)
  return ((data as Fila[] | null) ?? []).map((f) => ({
    correo: f.correo as string,
    rol: f.rol === 'encargado' ? 'encargado' : 'dueno',
    ...(f.punto_id != null ? { puntoId: num(f.punto_id) } : {}),
    pendiente: f.pendiente === true,
    soyYo: f.soy_yo === true,
  }))
}

// 'agregado' = la cuenta ya existía y entra de una; 'invitado' = entra cuando cree su cuenta y confirme el correo
export async function invitarEncargado(id: number, correo: string, puntoId: number): Promise<{ error: string } | { estado: string }> {
  const { data, error } = await supabase.rpc('invitar_encargado', { p_negocio: id, p_correo: correo.trim(), p_punto: puntoId })
  if (error) return { error: mensaje(error) }
  return { estado: String(data) }
}

export async function quitarEncargado(id: number, correo: string): Promise<string | null> {
  const { error } = await supabase.rpc('quitar_encargado', { p_negocio: id, p_correo: correo })
  return error ? mensaje(error) : null
}

// Correos de los dueños de un negocio (solo administradores).
// Muestra un error en la franja de arriba de la app
export function avisarError(texto: string) {
  ponerNube({ error: texto })
}

// Manda el correo de invitación al dueño (función `invitar`; solo equipo plataforma/completo).
// Devuelve 'invitado' (le llegó el correo), 'agregado' (ya tenía cuenta: ya es dueño) o 'ya-era-miembro'.
export async function invitarDueno(negocio: number, correo: string): Promise<{ resultado?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke('invitar', { body: { negocio, correo } })
  if (error) {
    const ctx = (error as { context?: Response }).context
    const cuerpo = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null
    if (cuerpo && typeof cuerpo.error === 'string') return { error: cuerpo.error }
    return { error: /fetch|network|Load failed/i.test(error.message) ? 'No hay conexión a internet.' : 'No se pudo mandar la invitación.' }
  }
  return { resultado: String((data as { resultado?: string } | null)?.resultado ?? '') }
}

export async function duenosDe(id: number): Promise<string[]> {
  const { data } = await supabase.rpc('duenos_de', { p_negocio: id })
  return ((data as string[] | null) ?? []).filter(Boolean)
}

// Borra el negocio con todo lo de adentro y, si se pide, las cuentas de sus dueños. No se puede deshacer.
export async function eliminarNegocio(id: number, confirmacion: string, borrarCuentas: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('eliminar_negocio', {
    p_negocio: id,
    p_confirmacion: confirmacion,
    p_borrar_cuentas: borrarCuentas,
  })
  if (error) return mensaje(error)
  if (activoId === id) activoId = null
  negocios = negocios.filter((n) => n.id !== id)
  avisar()
  void recargar()
  return null
}

// Sube los negocios que estaban guardados en el navegador. Devuelve cuántos subió y los que ya existían.
export async function subirNegocios(lista: Negocio[]): Promise<{ subidos: number; repetidos: string[]; error?: string }> {
  const repetidos: string[] = []
  let subidos = 0
  for (const n of lista) {
    if (negocios.some((x) => x.slug === n.slug)) {
      repetidos.push(n.nombre)
      continue
    }
    const { error } = await supabase.rpc('importar_negocio', { p: n })
    if (error) {
      await recargar()
      return { subidos, repetidos, error: `${n.nombre}: ${mensaje(error)}` }
    }
    subidos++
  }
  await recargar()
  return { subidos, repetidos }
}

// ───────────── Puntos de venta ─────────────

export async function crearPunto(nombre: string, direccion: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('punto')
    .insert({ negocio_id: activoId, nombre: nombre.trim(), direccion: direccion.trim() })
    .select()
    .single()
  if (error) return error.code === '23505' ? 'Ya hay un punto con ese nombre.' : mensaje(error)
  const punto = aPunto(data as Fila)
  cambiarDatos((d) => ({ ...d, puntos: [...d.puntos, punto] }))
  return null
}

export async function editarPunto(id: number, cambios: Partial<Omit<Punto, 'id'>>): Promise<string | null> {
  const fila: Record<string, unknown> = {}
  if (cambios.nombre != null) fila.nombre = cambios.nombre.trim()
  if (cambios.direccion != null) fila.direccion = cambios.direccion.trim()
  if (cambios.activo != null) fila.activo = cambios.activo
  const { error } = await supabase.from('punto').update(fila).eq('id', id)
  if (error) return error.code === '23505' ? 'Ya hay un punto con ese nombre.' : mensaje(error)
  cambiarDatos((d) => ({ ...d, puntos: d.puntos.map((p) => (p.id === id ? { ...p, ...cambios } : p)) }))
  return null
}

// ───────────── Imágenes (Supabase Storage) ─────────────

// Las fotos se eligen y se ven como data URL; al guardar se suben al bucket "imagenes" y en la base queda solo el
// link. Carpeta: el id del negocio, o "plataforma" para un negocio que todavía no existe (solo el equipo).
// Si la subida falla (sin internet, permisos), se guarda la data URL como antes, para no perder la foto.
async function subirImagen(valor: string | undefined, carpeta: string): Promise<string | undefined> {
  const datos = valor && /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(valor)
  if (!datos) return valor
  try {
    const bytes = Uint8Array.from(atob(datos[2]), (c) => c.charCodeAt(0))
    const ext = datos[1] === 'image/png' ? 'png' : datos[1] === 'image/webp' ? 'webp' : 'jpg'
    const ruta = `${carpeta}/${crypto.randomUUID()}.${ext}`
    const { error } = await supabase.storage.from('imagenes').upload(ruta, bytes, {
      contentType: datos[1],
      cacheControl: '31536000',
      upsert: false,
    })
    if (error) throw error
    return supabase.storage.from('imagenes').getPublicUrl(ruta).data.publicUrl
  } catch (e) {
    console.error('No se pudo subir la imagen; se guarda dentro de la base:', e)
    return valor
  }
}

// ───────────── Productos ─────────────

const filaProducto = (p: Omit<Producto, 'id'>) => ({
  nombre: p.nombre,
  categoria: p.categoria,
  grupo: p.grupo?.trim() ?? '',
  imagen: p.imagen ?? null,
  precio: p.precio,
  receta: p.receta,
  activo: p.activo,
  sabores: p.sabores ?? null,
})

export function guardarProducto(p: Omit<Producto, 'id'> & { id?: number }) {
  const negocioId = activoId
  if (p.id) cambiarDatos((d) => ({ ...d, productos: d.productos.map((x) => (x.id === p.id ? (p as Producto) : x)) }))
  void (async () => {
    // La foto nueva se sube primero; en la base queda el link
    const conFoto = { ...p, imagen: await subirImagen(p.imagen, String(negocioId)) }
    if (p.id) {
      if (conFoto.imagen !== p.imagen && negocioId != null)
        cambiarNegocio(negocioId, (n) => ({
          ...n,
          datos: { ...n.datos, productos: n.datos.productos.map((x) => (x.id === p.id ? (conFoto as Producto) : x)) },
        }))
      await enviar(supabase.from('producto').update(filaProducto(conFoto)).eq('id', p.id))
    } else {
      await enviar(supabase.from('producto').insert({ ...filaProducto(conFoto), negocio_id: negocioId }))
      await recargar()
    }
  })()
}

export function eliminarProducto(id: number) {
  cambiarDatos((d) => ({ ...d, productos: d.productos.filter((p) => p.id !== id) }))
  void enviar(supabase.from('producto').delete().eq('id', id))
}

// ───────────── Inventario ─────────────

export function guardarInsumo(i: Omit<Insumo, 'id'> & { id?: number }) {
  const fila = {
    nombre: i.nombre,
    unidad: i.unidad,
    stock_minimo: i.stockMinimo ?? null,
    dias_entrega: i.diasEntrega ?? null,
    vida_util_dias: i.vidaUtilDias ?? null,
    costo_unit: i.costoUnit,
  }
  const punto = puntoDeTrabajo()
  if (!i.id) {
    // El stock inicial queda en el punto elegido
    void (async () => {
      const { data, error } = await supabase.from('insumo').insert({ ...fila, negocio_id: activoId }).select('id').single()
      if (error) return void enviar(Promise.resolve({ error }))
      if (i.stock && punto != null) await enviar(supabase.rpc('ajustar_stock', { p_insumo: num(data.id), p_delta: i.stock, p_punto: punto }))
      await recargar()
    })()
    return
  }
  // El stock se cambia como "sumar/restar la diferencia" en el punto elegido, para no borrar lo que otra caja
  // vendió mientras tanto. Viendo "Todos los puntos" no se toca el stock.
  const antes = actual().insumos.find((x) => x.id === i.id)
  const delta = antes && punto != null ? i.stock - antes.stock : 0
  cambiarDatos((d) => ({
    ...d,
    insumos: d.insumos.map((x) => {
      if (x.id !== i.id) return x
      const nuevo = { ...x, nombre: i.nombre, unidad: i.unidad, stockMinimo: i.stockMinimo, diasEntrega: i.diasEntrega, vidaUtilDias: i.vidaUtilDias, costoUnit: i.costoUnit }
      return delta && punto != null ? moverLocal([nuevo], punto, new Map([[x.id, delta]]), 1)[0] : nuevo
    }),
  }))
  void enviar(supabase.from('insumo').update(fila).eq('id', i.id))
  if (delta) void enviar(supabase.rpc('ajustar_stock', { p_insumo: i.id, p_delta: delta, p_punto: punto }))
}

export function ajustarStock(insumoId: number, delta: number) {
  const punto = puntoDeTrabajo()
  if (punto == null) return ponerNube({ error: 'Elige arriba en qué punto de venta entra o sale el insumo.' })
  // El cajero solo registra entradas (llegó el proveedor)
  if (nube.caja && delta <= 0) return
  cambiarDatos((d) => ({ ...d, insumos: moverLocal(d.insumos, punto, new Map([[insumoId, delta]]), 1) }))
  void enviar(
    nube.caja
      ? supabase.rpc('caja_entrada', { p_insumo: insumoId, p_cantidad: delta })
      : supabase.rpc('ajustar_stock', { p_insumo: insumoId, p_delta: delta, p_punto: punto }),
  )
}

export function eliminarInsumo(id: number) {
  const datos = crudo()
  const usado = datos.productos.some((p) => p.receta.some((r) => r.insumoId === id))
  if (usado) return false
  cambiarDatos((d) => ({ ...d, insumos: d.insumos.filter((i) => i.id !== id) }))
  void enviar(supabase.from('insumo').delete().eq('id', id))
  return true
}

// Insumos que gasta un carrito, sumando las recetas de cada producto.
export function consumoDe(items: PedidoItem[], productos: Producto[]): Map<number, number> {
  const consumo = new Map<number, number>()
  for (const it of items) {
    const p = productos.find((x) => x.id === it.productoId)
    for (const r of p?.receta ?? []) {
      consumo.set(r.insumoId, (consumo.get(r.insumoId) ?? 0) + r.cantidad * it.cantidad)
    }
    // Cada sabor gasta su receta por porción × sus porciones (igual que private.consumo)
    for (const s of it.sabores ?? []) {
      const porciones = s.porciones ?? (p?.sabores ? p.sabores.porciones / (it.sabores?.length || 1) : 0)
      const ps = productos.find((x) => x.id === s.productoId)
      for (const r of ps?.receta ?? []) {
        consumo.set(r.insumoId, (consumo.get(r.insumoId) ?? 0) + r.cantidad * porciones * it.cantidad)
      }
    }
  }
  return consumo
}

// ───────────── Ingresos ─────────────

// La base de datos pone el número, el código de sellos y descuenta los insumos, todo junto.
export async function registrarVenta(
  items: PedidoItem[],
  metodo: MetodoPago,
  clienteId?: number,
  cuenta?: string,
  descuento?: Descuento | null,
): Promise<{ pedido: Pedido } | { error: string }> {
  const elDescuento = descuento && descuento.valor > 0 ? descuento : null
  // La cuenta solo va en transferencias (la base también lo exige)
  const laCuenta = metodo === 'transferencia' && cuenta ? cuenta : null
  const negocioId = activoId
  const punto = puntoDeTrabajo()
  if (punto == null) return { error: 'Elige arriba en qué punto de venta se hace la venta.' }
  // En el celular de caja la venta queda a nombre del cajero en turno (lo sabe la base de datos)
  const { data, error } = await (nube.caja
    ? supabase.rpc('caja_vender', { p_items: paraEnviar(items), p_metodo: metodo, p_cuenta: laCuenta, p_descuento: elDescuento })
    : supabase.rpc('registrar_venta', {
        p_negocio: negocioId,
        p_items: paraEnviar(items),
        p_metodo: metodo,
        p_cliente: clienteId ?? null,
        p_punto: punto,
        p_cuenta: laCuenta,
        p_descuento: elDescuento,
      })
  ).single()
  if (error) return { error: `No se registró la venta: ${mensaje(error)}. Inténtalo otra vez.` }
  const pedido = aPedido(data as Fila)
  // Se muestra ya; la recarga del tiempo real confirma el stock exacto
  if (negocioId != null)
    cambiarNegocio(negocioId, (n) => {
      const consumo = consumoDe(items, n.datos.productos)
      return {
        ...n,
        datos: {
          ...n.datos,
          pedidos: [pedido, ...n.datos.pedidos.filter((p) => p.id !== pedido.id)],
          insumos: moverLocal(n.datos.insumos, punto, consumo, -1),
          siguienteNumero: n.datos.siguienteNumero + 1,
        },
      }
    })
  return { pedido }
}

// Anular devuelve los insumos solo en ventas hechas en VendiMax: las importadas nunca los descontaron.
export function anularPedido(id: number) {
  const datos = crudo()
  const pedido = datos.pedidos.find((p) => p.id === id)
  if (!pedido || pedido.estado === 'anulado') return
  const devolver = pedido.origen ? new Map<number, number>() : consumoDe(pedido.items, datos.productos)
  cambiarDatos((d) => ({
    ...d,
    pedidos: d.pedidos.map((p) =>
      p.id === id ? { ...p, estado: 'anulado', anuladoEn: new Date().toISOString(), anuladoPor: nube.caja?.cajeroId } : p,
    ),
    insumos: pedido.puntoId != null ? moverLocal(d.insumos, pedido.puntoId, devolver, 1) : d.insumos,
  }))
  void enviar(nube.caja ? supabase.rpc('caja_anular', { p_pedido: id }) : supabase.rpc('anular_pedido', { p_pedido: id }))
}

// ───────────── Recibo impreso ─────────────

export async function guardarRecibo(recibo: Negocio['recibo']): Promise<string | null> {
  const id = activoId
  if (id == null) return 'No hay negocio abierto'
  const { error } = await supabase.from('negocio').update({ recibo }).eq('id', id)
  if (error) return mensaje(error)
  cambiarNegocio(id, (n) => ({ ...n, recibo }))
  return null
}

// ───────────── Cuentas para transferencias ─────────────

// Lista completa, en el orden en que salen en la caja (máx. 12 nombres distintos de 1 a 40 letras; la base lo revisa)
export async function guardarCuentas(cuentas: string[]): Promise<string | null> {
  const id = activoId
  if (id == null) return 'No hay negocio abierto'
  const limpias = cuentas.map((c) => c.trim()).filter(Boolean)
  const { error } = await supabase.from('negocio').update({ cuentas: limpias }).eq('id', id)
  if (error) return /cuentas_validas/.test(error.message) ? 'Revisa la lista: máximo 12 cuentas, sin repetir, de hasta 40 letras.' : mensaje(error)
  cambiarNegocio(id, (n) => ({ ...n, cuentas: limpias }))
  return null
}

// ───────────── WhatsApp del dueño (a donde llegan los pedidos de inventario) ─────────────

export async function guardarTelefono(telefono: string): Promise<string | null> {
  const id = activoId
  if (id == null) return 'No hay negocio abierto'
  const t = telefono.trim()
  const { error } = await supabase.from('negocio').update({ telefono: t }).eq('id', id)
  if (error) return mensaje(error)
  cambiarNegocio(id, (n) => ({ ...n, telefono: t }))
  return null
}

// ───────────── Egresos ─────────────

export type DatosEgreso = Omit<Egreso, 'id'>

const filaEgreso = (e: DatosEgreso) => ({
  punto_id: e.puntoId ?? null,
  fecha: e.fecha,
  concepto: e.concepto.trim(),
  categoria: e.categoria,
  proveedor: e.proveedor.trim(),
  valor: e.valor,
  metodo: e.metodo,
  cuenta: e.metodo === 'transferencia' && e.cuenta ? e.cuenta : null,
  insumo_id: e.insumoId ?? null,
  cantidad: e.insumoId != null ? (e.cantidad ?? null) : null,
  nota: e.nota.trim(),
})

// Crear o editar. Si es compra de insumo, la base de datos suma (o corrige) el inventario del punto.
export async function guardarEgreso(e: DatosEgreso & { id?: number }): Promise<string | null> {
  const fila = filaEgreso(e)
  const { error } = e.id
    ? await supabase.from('egreso').update(fila).eq('id', e.id)
    : await supabase.from('egreso').insert({ ...fila, negocio_id: activoId })
  if (error) return mensaje(error)
  await recargar()
  return null
}

export function eliminarEgreso(id: number) {
  cambiarDatos((d) => ({ ...d, egresos: d.egresos.filter((e) => e.id !== id) }))
  void enviar(supabase.from('egreso').delete().eq('id', id)).then(recargar)
}

// ───────────── Cajeros, cajas vinculadas y cierres ─────────────

// Desde cuándo cuenta el próximo cierre de un punto: el último cierre de hoy o la medianoche (igual que la base de datos).
export function desdeCierre(cierres: Cierre[], puntoId: number | null): Date {
  const medianoche = new Date()
  medianoche.setHours(0, 0, 0, 0)
  const ultimo = cierres
    .filter((c) => c.puntoId === puntoId)
    .reduce((m, c) => Math.max(m, new Date(c.hasta).getTime()), 0)
  return new Date(Math.max(medianoche.getTime(), ultimo))
}

// Guarda el cierre del punto: la base de datos suma las ventas desde el último cierre y lo deja a nombre de quien cierra.
export async function cerrarCaja(contado: number, nota: string, pase?: string): Promise<{ cierre: Cierre } | { error: string }> {
  const punto = puntoCaja()
  if (!nube.caja && punto == null) return { error: 'Elige en qué punto de venta vas a cerrar la caja.' }
  const { data, error } = await supabase
    .rpc('cerrar_caja', { p_contado: contado, p_nota: nota, p_punto: punto, p_pase: pase ?? null })
    .single()
  if (error) return { error: `No se guardó el cierre: ${mensaje(error)}` }
  const cierre = aCierre(data as Fila)
  cambiarDatos((d) => ({
    ...d,
    cierres: [cierre, ...d.cierres.filter((c) => c.id !== cierre.id)],
    aperturas: d.aperturas.filter((a) => a.puntoId !== cierre.puntoId),
  }))
  return { cierre }
}

// ───────────── Apertura de caja (por punto) y cuentas abiertas ─────────────

// Caja abierta del punto donde se trabaja (la del celular vinculado, el punto elegido o el único activo)
export const useApertura = (): Apertura | undefined =>
  useSyncExternalStore(suscribir, () => {
    const p = nube.caja?.puntoId ?? puntoDeTrabajo()
    return p == null ? undefined : crudo().aperturas.find((a) => a.puntoId === p)
  })

// Punto de trabajo para las funciones de caja (el celular vinculado no lo manda: la base usa el suyo)
const puntoCaja = () => (nube.caja ? null : puntoDeTrabajo())

// Empleados que pueden responder por la caja de un punto (activos, de ese punto o de todos)
export const empleadosDePunto = (cajeros: Cajero[], punto: number | null | undefined) =>
  punto == null ? [] : cajeros.filter((c) => c.activo && (c.puntoId == null || c.puntoId === punto))

// En el computador: valida el PIN del responsable y devuelve un pase de un solo uso para abrir o cerrar la caja
export async function pinResponsable(cajeroId: number, pin: string): Promise<{ pase: string; nombre: string } | { error: string }> {
  const punto = puntoCaja()
  if (punto == null) return { error: 'Elige arriba el punto de venta.' }
  const { data, error } = await supabase.rpc('pin_responsable', { p_punto: punto, p_cajero: cajeroId, p_pin: pin })
  if (error) return { error: mensaje(error) }
  const r = data as { ok: boolean; error?: string; pase?: string; nombre?: string }
  return r.ok && r.pase ? { pase: r.pase, nombre: r.nombre ?? '' } : { error: r.error ?? 'PIN incorrecto' }
}

export async function abrirCaja(base: number, pase?: string): Promise<string | null> {
  const punto = puntoCaja()
  if (!nube.caja && punto == null) return 'Elige arriba en qué punto de venta vas a abrir la caja.'
  const { data, error } = await supabase.rpc('abrir_caja', { p_base: base, p_punto: punto, p_pase: pase ?? null }).single()
  if (error) return mensaje(error)
  const a = aApertura(data as Fila)
  cambiarDatos((d) => ({ ...d, aperturas: [...d.aperturas.filter((x) => x.puntoId !== a.puntoId), a] }))
  return null
}

const ponerCuenta = (k: CuentaAbierta) =>
  cambiarDatos((d) => ({ ...d, cuentas: [...d.cuentas.filter((x) => x.id !== k.id), k] }))
const quitarCuenta = (id: number) => cambiarDatos((d) => ({ ...d, cuentas: d.cuentas.filter((x) => x.id !== id) }))

// Crea (sin id) o cambia una cuenta abierta. Devuelve la cuenta o el error.
export async function guardarCuenta(
  id: number | null,
  nombre: string,
  items: PedidoItem[],
): Promise<{ cuenta: CuentaAbierta } | { error: string }> {
  const lineas = paraEnviar(items)
  const { data, error } = await supabase
    .rpc('cuenta_guardar', { p_id: id, p_nombre: nombre.trim(), p_items: lineas, p_punto: puntoCaja() })
    .single()
  if (error) return { error: mensaje(error) }
  const k = aCuentaAbierta(data as Fila)
  ponerCuenta(k)
  return { cuenta: k }
}

// Cobra la cuenta: queda como venta normal (número, inventario y sellos) y desaparece de las abiertas
export async function cobrarCuenta(
  id: number,
  metodo: MetodoPago,
  clienteId?: number,
  cuenta?: string,
  descuento?: Descuento | null,
): Promise<{ pedido: Pedido } | { error: string }> {
  const laCuenta = metodo === 'transferencia' && cuenta ? cuenta : null
  const { data, error } = await supabase
    .rpc('cuenta_cobrar', {
      p_id: id,
      p_metodo: metodo,
      p_cliente: nube.caja ? null : (clienteId ?? null),
      p_cuenta: laCuenta,
      p_punto: puntoCaja(),
      p_descuento: descuento && descuento.valor > 0 ? descuento : null,
    })
    .single()
  if (error) return { error: `No se cobró la cuenta: ${mensaje(error)}` }
  const pedido = aPedido(data as Fila)
  cambiarDatos((d) => ({
    ...d,
    cuentas: d.cuentas.filter((x) => x.id !== id),
    pedidos: [pedido, ...d.pedidos.filter((p) => p.id !== pedido.id)],
    siguienteNumero: d.siguienteNumero + 1,
  }))
  void recargar()
  return { pedido }
}

export async function cancelarCuenta(id: number): Promise<string | null> {
  const { error } = await supabase.rpc('cuenta_cancelar', { p_id: id, p_punto: puntoCaja() })
  if (error) return mensaje(error)
  quitarCuenta(id)
  return null
}

// Líneas de una cuenta con nombre y precio de hoy (para mostrarla y cobrarla)
export function lineasDeCuenta(k: CuentaAbierta, productos: Producto[]): PedidoItem[] {
  return k.items.flatMap((l) => {
    const p = productos.find((x) => x.id === l.productoId)
    if (!p) return []
    const sabores = (l.sabores ?? []).flatMap((id): SaborLinea[] => {
      const s = productos.find((x) => x.id === id)
      return s ? [{ productoId: s.id, nombre: s.nombre }] : []
    })
    return [
      {
        productoId: p.id,
        nombre: p.nombre,
        cantidad: l.cantidad,
        precioUnit: p.precio,
        ...(sabores.length ? { sabores } : {}),
        ...(l.nota ? { nota: l.nota } : {}),
      },
    ]
  })
}

// Lo que se manda a la base: producto, cantidad y los ids de los sabores (nombre y precio los pone la base)
function paraEnviar(items: PedidoItem[]) {
  return items
    .filter((it) => it.productoId != null)
    .map((it) => ({
      productoId: it.productoId,
      cantidad: it.cantidad,
      ...(it.sabores?.length ? { sabores: it.sabores.map((s) => s.productoId) } : {}),
      ...(it.nota?.trim() ? { nota: it.nota.trim().slice(0, 160) } : {}),
    }))
}

// Identifica una línea del carrito: el mismo producto con otros sabores es otra línea
export const claveLinea = (it: Pick<PedidoItem, 'productoId' | 'sabores'>) =>
  `${it.productoId ?? 'x'}:${(it.sabores ?? []).map((s) => s.productoId).join(',')}`

// "Hawaiana · Pepperoni" para mostrar debajo de la línea
export const textoSabores = (it: Pick<PedidoItem, 'sabores'>) => (it.sabores ?? []).map((s) => s.nombre).join(' · ')

// ───────────── Solicitudes de inventario ─────────────

const ponerSolicitud = (s: Solicitud) =>
  cambiarDatos((d) => ({ ...d, solicitudes: [s, ...d.solicitudes.filter((x) => x.id !== s.id)] }))

// El cajero (celular vinculado) pide insumos al jefe
export async function solicitarInventario(items: { insumoId: number; cantidad: number }[], nota: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('caja_solicitar', { p_items: items, p_nota: nota }).single()
  if (error) return `No se envió la solicitud: ${mensaje(error)}`
  ponerSolicitud(aSolicitud(data as Fila))
  return null
}

// El jefe aprueba o rechaza
export async function responderSolicitud(id: number, aprobar: boolean): Promise<string | null> {
  const { data, error } = await supabase.rpc('responder_solicitud', { p_id: id, p_aprobar: aprobar }).single()
  if (error) return mensaje(error)
  ponerSolicitud(aSolicitud(data as Fila))
  return null
}

// El jefe confirma lo que llegó: se suma al inventario del punto (con valor, queda también como egreso)
export async function confirmarCompra(
  id: number,
  recibido: { insumoId: number; cantidad: number; valor: number }[],
  proveedor: string,
  metodo: MetodoPago,
): Promise<string | null> {
  const { data, error } = await supabase
    .rpc('confirmar_compra', { p_id: id, p_recibido: recibido, p_proveedor: proveedor, p_metodo: metodo })
    .single()
  if (error) return mensaje(error)
  ponerSolicitud(aSolicitud(data as Fila))
  // El inventario y los egresos cambiaron en la base: se traen de nuevo
  void recargar()
  return null
}

// ───────────── Avisos por Telegram (bot del jefe) ─────────────

export const BOT_TELEGRAM = 'BaronaPizzaBot'
export interface BotTelegramInfo {
  propio: boolean
  username: string | null
  nombre: string | null
}
export interface ChatTelegram {
  chatId: number
  nombre: string
  creadoEn: string
}

export async function infoBotTelegram(): Promise<BotTelegramInfo> {
  if (activoId == null) return { propio: false, username: null, nombre: null }
  const { data } = await supabase.rpc('telegram_bot_info', { p_negocio: activoId })
  const d = (data as Record<string, unknown> | null) ?? {}
  return {
    propio: Boolean(d.propio),
    username: (d.username as string) || null,
    nombre: (d.nombre as string) || null,
  }
}

export async function configurarBotTelegram(
  token: string | null,
): Promise<{ ok: true; bot: BotTelegramInfo } | { error: string }> {
  if (activoId == null) return { error: 'Elige un negocio.' }
  const { data, error } = await supabase.functions.invoke('telegram', {
    body: { accion: 'configurar_bot', negocioId: activoId, token: token?.trim() || null },
  })
  if (error) return { error: mensaje(error) }
  const r = (data as { ok?: boolean; propio?: boolean; username?: string | null; nombre?: string | null; error?: string } | null) ?? {}
  if (!r.ok) return { error: r.error ?? 'No se pudo configurar el bot.' }
  return {
    ok: true,
    bot: {
      propio: Boolean(r.propio),
      username: r.username ?? null,
      nombre: r.nombre ?? null,
    },
  }
}

// Código de un solo uso (15 min) para abrir t.me/<bot>?start=<código> y conectar el chat del jefe a este negocio
export async function codigoTelegram(): Promise<{ link: string } | { error: string }> {
  if (activoId == null) return { error: 'Elige un negocio.' }
  const [{ data, error }, info] = await Promise.all([
    supabase.rpc('crear_codigo_telegram', { p_negocio: activoId }),
    infoBotTelegram(),
  ])
  if (error) return { error: mensaje(error) }
  const bot = info.username || BOT_TELEGRAM
  return { link: `https://t.me/${bot}?start=${data as string}` }
}

export async function chatsTelegram(): Promise<ChatTelegram[]> {
  if (activoId == null) return []
  const { data } = await supabase.rpc('telegram_conectados', { p_negocio: activoId })
  return ((data as Fila[] | null) ?? []).map((f) => ({
    chatId: num(f.chat_id),
    nombre: (f.nombre as string) || 'Sin nombre',
    creadoEn: new Date(f.creado_en as string).toISOString(),
  }))
}

// Cajero (celular vinculado y con turno): conecta su Telegram para registrar ventas por audio
// Pide el PIN del cajero en turno: con el turno abierto no basta para conectar un Telegram a su nombre
export async function codigoTelegramCajero(pin: string): Promise<{ link: string } | { error: string }> {
  const { data, error } = await supabase.rpc('caja_codigo_telegram', { p_pin: pin })
  if (error) return { error: mensaje(error) }
  const r = data as { ok: boolean; codigo?: string; bot?: string | null; error?: string }
  if (!r.ok || !r.codigo) return { error: r.error ?? 'No se pudo.' }
  const bot = r.bot || BOT_TELEGRAM
  return { link: `https://t.me/${bot}?start=${r.codigo}` }
}

export interface CajeroTelegram {
  chatId: number
  cajero: string
  punto: string
  creadoEn: string
}
export async function cajerosTelegram(): Promise<CajeroTelegram[]> {
  if (activoId == null) return []
  const { data } = await supabase.rpc('telegram_cajeros_conectados', { p_negocio: activoId })
  return ((data as Fila[] | null) ?? []).map((f) => ({
    chatId: num(f.chat_id),
    cajero: f.cajero as string,
    punto: f.punto as string,
    creadoEn: new Date(f.creado_en as string).toISOString(),
  }))
}
export async function desconectarTelegramCajero(chatId: number): Promise<string | null> {
  if (activoId == null) return null
  const { error } = await supabase.rpc('desconectar_telegram_cajero', { p_negocio: activoId, p_chat: chatId })
  return error ? mensaje(error) : null
}

export async function desconectarTelegram(chatId: number): Promise<string | null> {
  if (activoId == null) return null
  const { error } = await supabase.rpc('desconectar_telegram', { p_negocio: activoId, p_chat: chatId })
  return error ? mensaje(error) : null
}

// ───────────── Equipo de VendiMax: PIN, turnos e intentos de los cajeros (lo revisa la base de datos) ─────────────

export interface SeguridadCajero {
  cajeroId: number
  pinVisible: boolean
  fallosSeguidos: number
  fallos7Dias: number
  ultimoFallo?: string
}
export interface TurnoCajero {
  id: number
  cajeroId: number
  puntoId: number
  caja: string
  inicio: string
  fin?: string
}
export interface IntentoPin {
  cajeroId: number
  caja: string
  puntoId?: number
  en: string
}

// null = el PIN se guardó antes de que se pudieran ver (hay que ponerlo otra vez)
export async function verPinCajero(id: number): Promise<{ pin: string | null } | { error: string }> {
  const { data, error } = await supabase.rpc('ver_pin_cajero', { p_cajero: id })
  return error ? { error: mensaje(error) } : { pin: (data as string | null) ?? null }
}
export async function seguridadCajeros(negocioId: number): Promise<SeguridadCajero[]> {
  const { data } = await supabase.rpc('seguridad_cajeros', { p_negocio: negocioId })
  return ((data as Fila[] | null) ?? []).map((f) => ({
    cajeroId: num(f.cajero_id),
    pinVisible: f.pin_visible === true,
    fallosSeguidos: num(f.fallos_seguidos),
    fallos7Dias: num(f.fallos_7_dias),
    ...(f.ultimo_fallo ? { ultimoFallo: f.ultimo_fallo as string } : {}),
  }))
}
export async function turnosCajeros(negocioId: number, desde: Date): Promise<TurnoCajero[]> {
  const { data } = await supabase.rpc('turnos_cajeros', { p_negocio: negocioId, p_desde: desde.toISOString() })
  return ((data as Fila[] | null) ?? []).map((f) => ({
    id: num(f.id),
    cajeroId: num(f.cajero_id),
    puntoId: num(f.punto_id),
    caja: f.caja_nombre as string,
    inicio: f.inicio as string,
    ...(f.fin ? { fin: f.fin as string } : {}),
  }))
}
export async function intentosPin(negocioId: number, desde: Date): Promise<IntentoPin[]> {
  const { data } = await supabase.rpc('intentos_pin', { p_negocio: negocioId, p_desde: desde.toISOString() })
  return ((data as Fila[] | null) ?? []).map((f) => ({
    cajeroId: num(f.cajero_id),
    caja: f.caja_nombre as string,
    ...(f.punto_id != null ? { puntoId: num(f.punto_id) } : {}),
    en: f.en as string,
  }))
}

// Dueño: crear o editar un cajero. pin null = no cambiarlo.
export async function guardarCajero(c: {
  id?: number
  nombre: string
  pin: string | null
  activo: boolean
  puntoId?: number
}): Promise<string | null> {
  const { error } = await supabase.rpc('guardar_cajero', {
    p_negocio: activoId,
    p_id: c.id ?? null,
    p_nombre: c.nombre,
    p_pin: c.pin,
    p_activo: c.activo,
    p_punto: c.puntoId ?? null,
  })
  if (error) return mensaje(error)
  await recargar()
  return null
}

// Dueño: código de un solo uso (15 minutos) para vincular un celular como caja del punto.
export async function crearCodigoCaja(puntoId: number, nombre: string): Promise<{ codigo: string } | { error: string }> {
  const { data, error } = await supabase.rpc('crear_codigo_caja', { p_punto: puntoId, p_nombre: nombre })
  if (error) return { error: mensaje(error) }
  return { codigo: String(data) }
}

export function renombrarCaja(id: number, nombre: string) {
  cambiarDatos((d) => ({ ...d, cajas: d.cajas.map((c) => (c.id === id ? { ...c, nombre } : c)) }))
  void enviar(supabase.from('caja').update({ nombre }).eq('id', id))
}

// Dueño: el celular deja de ser caja (si alguien lo tenía abierto, vuelve a la pantalla de vincular).
export function desvincularCaja(id: number) {
  cambiarDatos((d) => ({ ...d, cajas: d.cajas.filter((c) => c.id !== id) }))
  void enviar(supabase.from('caja').delete().eq('id', id))
}

// En la pantalla de entrar: abre una sesión anónima para luego poner el código de vinculación.
export async function empezarCaja(): Promise<string | null> {
  const { error } = await supabase.auth.signInAnonymously()
  if (!error) return null
  if (/anonymous.*disabled|not enabled/i.test(error.message))
    return 'Las cajas todavía no están activadas en VendiMax. Avísale al equipo de VendiMax.'
  return `No se pudo preparar la caja: ${mensaje(error)}`
}

export async function vincularCaja(codigo: string): Promise<string | null> {
  const { error } = await supabase.rpc('vincular_caja', { p_codigo: codigo })
  if (error) return mensaje(error)
  await recargar()
  return null
}

// Caja: entrar con el PIN del cajero.
export async function entrarCajero(cajeroId: number, pin: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('iniciar_turno', { p_cajero: cajeroId, p_pin: pin })
  if (error) return mensaje(error)
  const r = data as { ok: boolean; error?: string }
  if (!r.ok) return r.error ?? 'PIN incorrecto'
  await recargar()
  return null
}

// Caja: el cajero sale (vuelve la pantalla de PIN).
export async function salirCajero() {
  if (nube.caja) ponerNube({ caja: { ...nube.caja, cajeroId: undefined } })
  const { error } = await supabase.rpc('terminar_turno')
  if (error) ponerNube({ error: `No se cerró el turno: ${mensaje(error)}` })
  await recargar()
}

// ───────────── Clientes y fidelidad ─────────────

const soloDigitos = (t: string) => t.replace(/\D/g, '')

// Cliente agregado a mano desde el negocio. Si el celular ya existe devuelve ese cliente.
export async function registrarCliente(
  negocioId: number,
  c: Pick<Cliente, 'nombre' | 'telefono' | 'cumple' | 'origen'> & { autoriza: boolean },
): Promise<{ cliente: Cliente; nuevo: boolean } | { error: string }> {
  const existente = negocios
    .find((n) => n.id === negocioId)
    ?.datos.clientes.find((x) => soloDigitos(x.telefono) === soloDigitos(c.telefono))
  if (existente) return { cliente: existente, nuevo: false }
  const { data, error } = await supabase
    .from('cliente')
    // La fecha de la autorización la pone la base de datos (trigger), no el equipo
    .insert({
      negocio_id: negocioId,
      nombre: c.nombre.trim(),
      telefono: c.telefono.trim(),
      cumple: c.cumple ?? null,
      origen: c.origen,
      autoriza_medio: c.autoriza ? 'caja' : null,
    })
    .select()
    .single()
  if (error) {
    // Lo registró otra persona hace un momento (p. ej. con el QR)
    if (error.code === '23505') {
      await recargar()
      const ya = negocios.find((n) => n.id === negocioId)?.datos.clientes.find((x) => soloDigitos(x.telefono) === soloDigitos(c.telefono))
      if (ya) return { cliente: ya, nuevo: false }
    }
    return { error: `No se guardó el cliente: ${mensaje(error)}.` }
  }
  const cliente = aCliente(data as Fila)
  cambiarNegocio(negocioId, (n) => ({ ...n, datos: { ...n.datos, clientes: [...n.datos.clientes, cliente] } }))
  return { cliente, nuevo: true }
}

// El cliente autorizó de palabra en el negocio (clientes viejos o agregados sin la casilla). La fecha la pone la base.
export async function marcarAutorizacion(id: number): Promise<string | undefined> {
  const { data, error } = await supabase.from('cliente').update({ autoriza_medio: 'caja' }).eq('id', id).select().single()
  if (error) return `No se guardó: ${mensaje(error)}.`
  const cliente = aCliente(data as Fila)
  cambiarDatos((d) => ({ ...d, clientes: d.clientes.map((c) => (c.id === id ? cliente : c)) }))
}

export function eliminarCliente(id: number) {
  cambiarDatos((d) => ({
    ...d,
    clientes: d.clientes.filter((c) => c.id !== id),
    // Las ventas se conservan, solo pierden el vínculo
    pedidos: d.pedidos.map((p) => (p.clienteId === id ? { ...p, clienteId: undefined } : p)),
  }))
  void enviar(supabase.from('cliente').delete().eq('id', id))
}

export function canjearPremio(id: number) {
  cambiarDatos((d) => ({ ...d, clientes: d.clientes.map((c) => (c.id === id ? { ...c, canjes: c.canjes + 1 } : c)) }))
  void enviar(supabase.rpc('canjear_premio', { p_cliente: id }))
}

// Clave de 4 números de la tarjeta del cliente (la pone el dueño en la caja; también desbloquea)
export async function ponerClaveCliente(id: number, clave: string): Promise<string | null> {
  const { error } = await supabase.rpc('poner_clave_cliente', { p_cliente: id, p_clave: clave })
  return error ? `No se guardó la clave: ${mensaje(error)}.` : null
}

// Quién tiene clave y quién está bloqueado: id del cliente → bloqueada
export async function clavesClientes(negocioId: number): Promise<Map<number, boolean>> {
  const { data } = await supabase.rpc('claves_clientes', { p_negocio: negocioId })
  return new Map(((data as Fila[] | null) ?? []).map((f) => [num(f.cliente_id), f.bloqueada === true]))
}

export function guardarFidelidad(f: Fidelidad) {
  cambiarDatos((d) => ({ ...d, fidelidad: f }))
  void enviar(supabase.from('negocio').update({ fidelidad: f }).eq('id', activoId))
}

export interface Tarjeta {
  compras: number
  comprasConSello: number
  sellos: number // en la tarjeta actual, de 0 a meta
  completa: boolean
  ultimaCompra?: string
  totalGastado: number
}

// Los sellos se calculan con las ventas (no se guardan): anular una venta los quita sola.
// Reglas de sellos: en data/sellos.ts (las comparte la página pública del QR)
export { cuentaParaSello, sellosDe, DIAS_CODIGO, normalizarCodigo }

export function tarjetaDe(
  cliente: Pick<Cliente, 'id' | 'canjes'>,
  pedidos: Pick<Pedido, 'clienteId' | 'estado' | 'total' | 'fecha'>[],
  f: Fidelidad,
): Tarjeta {
  const suyos = pedidos.filter((p) => p.clienteId === cliente.id && p.estado !== 'anulado')
  const conSello = suyos.filter((p) => cuentaParaSello(p.total, f)).length
  return {
    ...sellosDe(cliente.canjes, suyos.length, conSello, f),
    ultimaCompra: suyos.reduce<string | undefined>((m, p) => (!m || p.fecha > m ? p.fecha : m), undefined),
    totalGastado: suyos.reduce((s, p) => s + p.total, 0),
  }
}

// ───────────── Códigos de sellos ─────────────


// Links propios de cada negocio: el panel y el formulario que abre el QR.
export const enlaceNegocio = (n: Pick<Negocio, 'slug'>) => `${location.origin}/${n.slug}`
export const enlaceRegistro = (n: Pick<Negocio, 'slug'>) => `${enlaceNegocio(n)}/registro`
