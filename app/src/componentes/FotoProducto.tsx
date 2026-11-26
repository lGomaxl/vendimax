import type { Producto } from '../data/tipos'

const COLORES: Record<string, string> = {
  Pizzas: '#dc2626',
  'Pizzas clásicas': '#dc2626',
  'Pizzas especiales': '#9f1239',
  Empanadas: '#d97706',
  Promos: '#16a34a',
  Bebidas: '#2563eb',
}

// Foto del producto o, si no tiene, un recuadro de color con la inicial.
export default function FotoProducto({ producto }: { producto: Pick<Producto, 'nombre' | 'categoria' | 'imagen'> }) {
  if (producto.imagen) return <img className="foto-producto" src={producto.imagen} alt="" />
  return (
    <div className="foto-producto vacia" style={{ background: COLORES[producto.categoria] ?? '#6b7280' }}>
      {producto.nombre.trim().charAt(0).toUpperCase()}
    </div>
  )
}
