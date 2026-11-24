const mexico = new URLSearchParams(location.search).has('mx')

export const useNegocio = () => ({ id: mexico ? 12 : 1, zona: mexico ? 'America/Mexico_City' : 'America/Bogota' })
export const useNube = () => ({ estado: 'listo', anonima: false, correo: 'qa@example.invalid', puntosFijos: {} })
export const usePunto = () => null
export const usePuntos = () => mexico
  ? [{ id: 11, nombre: 'Principal', activo: true }]
  : [{ id: 1, nombre: 'Quintas', activo: true }, { id: 5, nombre: 'Restrepo', activo: true }]
export const useDatos = () => ({ pedidos: [], productos: [] })
