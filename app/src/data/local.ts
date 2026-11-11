// Datos que la app guardaba en el navegador antes de la nube (clave `vendimax:plataforma`).
// Solo se usan para subirlos una vez a Supabase con el botón del panel general.
import { insumosIniciales, productosIniciales } from './catalogo'
import pedidosTiendana from './pedidos-tiendana.json'
import type { Fidelidad, Negocio, Pedido, Plataforma } from './tipos'

const CLAVE = 'vendimax:plataforma'
const CLAVE_SUBIDO = 'vendimax:plataforma:subido'

export const FIDELIDAD_INICIAL: Fidelidad = { minimo: 0, meta: 10, bonoPrimera: 2, premio: 'Un producto gratis' }

// Barona tal como venía en la app: menú de su página y las 270 ventas importadas de Tiendana.
export function baronaInicial(): Negocio {
  return {
    id: 1,
    nombre: 'Barona Pizza',
    tipo: 'Restaurante',
    dueno: '',
    telefono: '',
    correo: '',
    ciudad: 'Bogotá',
    pais: 'CO',
    zona: 'America/Bogota',
    cuentas: ['Llave Bre-B', 'Nequi', 'DaviPlata'],
    logo: '/barona/logo-barona.png',
    color: '#b93630',
    prefijo: 'ZFN',
    slug: 'barona-pizza',
    sello: '/barona/sello.png',
    estado: 'activo',
    creadoEn: '2026-09-05T00:00:00.000Z',
    datos: {
      puntos: [],
      egresos: [],
      cajeros: [],
      cajas: [],
      cierres: [],
      solicitudes: [],
      aperturas: [],
      cuentas: [],
      productos: productosIniciales,
      insumos: insumosIniciales,
      pedidos: pedidosTiendana as Pedido[],
      // Sigue la numeración de Tiendana (último #ZFN-284)
      siguienteNumero: 285,
      clientes: [],
      fidelidad: { ...FIDELIDAD_INICIAL, minimo: 13000, premio: 'Una pizza clásica gratis' },
    },
  }
}

// Negocios guardados en este navegador (versiones 5 a 9), completando lo que les falte. null si no hay nada.
export function leerLocal(): Negocio[] | null {
  try {
    if (localStorage.getItem(CLAVE_SUBIDO)) return null
    const guardado = localStorage.getItem(CLAVE)
    if (!guardado) return null
    const p = JSON.parse(guardado) as Plataforma
    if (!(p.version >= 5) || !Array.isArray(p.negocios)) return null
    const barona = baronaInicial()
    return p.negocios.map((n) => {
      const esBarona = n.id === 1
      const fid = n.datos.fidelidad ?? (esBarona ? barona.datos.fidelidad : FIDELIDAD_INICIAL)
      return {
        ...n,
        slug: n.slug ?? (esBarona ? barona.slug : ''),
        sello: n.sello ?? (esBarona ? barona.sello : undefined),
        color: n.color ?? (esBarona ? barona.color : undefined),
        datos: {
          ...n.datos,
          clientes: n.datos.clientes ?? [],
          aperturas: n.datos.aperturas ?? [],
          cuentas: n.datos.cuentas ?? [],
          fidelidad: { ...fid, minimo: fid.minimo ?? (esBarona ? 13000 : 0) },
        },
      }
    })
  } catch {
    return null
  }
}

// Tras subirlos, los datos quedan en el navegador como respaldo pero ya no se ofrecen otra vez.
export function marcarSubido() {
  try {
    localStorage.setItem(CLAVE_SUBIDO, new Date().toISOString())
  } catch {
    // sin almacenamiento: el botón volverá a salir, y la nube rechaza los links repetidos
  }
}
