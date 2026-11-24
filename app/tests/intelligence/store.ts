const mexico = new URLSearchParams(location.search).has('mx')
export const useNegocio = () => ({
  id: mexico ? 12 : 1,
  zona: mexico ? 'America/Mexico_City' : 'America/Bogota',
  pais: mexico ? 'MX' : 'CO',
})
export const useNube = () => ({ estado: 'listo', anonima: false, correo: 'qa@example.invalid', puntosFijos: {} })
export const usePunto = () => null
export const usePuntos = () => mexico
  ? [{ id: 11, nombre: 'Principal', activo: true }]
  : [{ id: 1, nombre: 'Quintas', activo: true }, { id: 5, nombre: 'Restrepo', activo: true }]
const pedido = (id, puntoId, fecha, origen) => ({
  id, puntoId, fecha, origen, total: 35000, estado: 'entregado', items: [],
})
export const useDatos = () => ({
  pedidos: mexico
    ? [pedido(11, 11, '2026-11-21T17:00:00Z', 'vendimax')]
    : [
        pedido(1, 1, '2026-10-15T18:00:00Z', 'tiendana'),
        pedido(2, 1, '2026-10-16T18:00:00Z', 'tiendana'),
        pedido(3, 1, '2026-10-16T20:00:00Z', 'tiendana'),
        pedido(4, 5, '2026-11-20T19:00:00Z', 'vendimax'),
        pedido(5, 5, '2026-10-20T19:00:00Z', 'cargada'),
      ],
  productos: [],
})
