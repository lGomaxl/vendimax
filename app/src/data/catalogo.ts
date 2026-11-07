// Catálogo de ejemplo: el menú de Barona Pizza (barona-pizza.baronapizza.workers.dev), revisado el 2026-11-03.
// Precios, nombres e ingredientes son los de esa página. El stock inicial de los insumos viene de Tiendana;
// los insumos que Tiendana no tenía arrancan en 0. Los gramos por porción son estimados: ajustarlos en Productos.
import type { Insumo, LineaReceta, Producto } from './tipos'

const insumo = (id: number, nombre: string, unidad: Insumo['unidad'], stock = 0, costoUnit = 0): Insumo => ({
  id,
  nombre,
  unidad,
  stock,
  costoUnit,
})

export const insumosIniciales: Insumo[] = [
  insumo(1, 'Masa Pizza', 'g', 18),
  insumo(2, 'Salsa Pizza', 'g', 0),
  insumo(3, 'Queso', 'g', 40000),
  insumo(4, 'Jamón', 'g', 0),
  insumo(5, 'Piña', 'g', 12000),
  insumo(6, 'Pollo desmechado', 'g', 2500),
  insumo(7, 'Carne desmechada', 'g', 2000),
  insumo(8, 'Mazorca', 'g', 973),
  insumo(9, 'Arroz', 'g', 1500),
  insumo(10, 'Empanada papa carne', 'unidad', 0),
  insumo(11, 'Empanada Doritos', 'unidad', 12),
  insumo(12, 'Empanada mexicana', 'unidad', 17),
  insumo(13, 'Agua con gas 600 ml', 'unidad', 8, 2833),
  insumo(14, 'Agua 600 ml', 'unidad', 6, 2833),
  insumo(15, 'Coca-Cola 1.5 L', 'unidad', 5, 5400),
  insumo(16, 'Coca-Cola 400 ml', 'unidad', 17, 2500),
  insumo(17, 'Fresh Citrus 400 ml', 'unidad', 17, 1833),
  insumo(18, 'Té de durazno 400 ml', 'unidad', 0, 2916),
  insumo(19, 'Té de limón 400 ml', 'unidad', 7, 2916),
  insumo(20, 'Té de mango 400 ml', 'unidad', 1, 2916),
  insumo(21, 'Quatro 1.5 L', 'unidad', 5, 4166),
  insumo(22, 'Quatro 400 ml', 'unidad', 8, 2100),
  insumo(23, 'Sprite 400 ml', 'unidad', 13, 2091),
  // Ingredientes del menú de Barona que no estaban en Tiendana
  insumo(24, 'Coca-Cola Zero 400 ml', 'unidad'),
  insumo(25, 'Champiñón', 'g'),
  insumo(26, 'Cábano', 'g'),
  insumo(27, 'Chorizo', 'g'),
  insumo(28, 'Carne a la boloñesa', 'g'),
  insumo(29, 'Maduritos', 'g'),
  insumo(30, 'Chicharrones de maíz', 'g'),
  insumo(31, 'Pico de gallo', 'g'),
  insumo(32, 'Salsa de tomates asados', 'g'),
  insumo(33, 'Pepperoni', 'g'),
  insumo(34, 'Tocineta', 'g'),
  insumo(35, 'Salsa miel mostaza', 'g'),
  insumo(36, 'Tomate', 'g'),
  insumo(37, 'Pimentón', 'g'),
  insumo(38, 'Jalapeños', 'g'),
  insumo(39, 'Tostados', 'g'),
]

const r = (insumoId: number, cantidad: number): LineaReceta => ({ insumoId, cantidad })

const MASA = r(1, 250)
const SALSA = r(2, 80)
const QUESO = r(3, 120)

const producto = (
  id: number,
  nombre: string,
  categoria: string,
  precio: number,
  receta: LineaReceta[],
  imagen?: string,
): Producto => ({ id, nombre, categoria, precio, receta, activo: true, imagen })

const PORCION = 13000
const FOTO_PROMO = '/barona/promo-empanadas.jpg'

export const productosIniciales: Producto[] = [
  // Clásicas
  producto(1, 'Hawaiana', 'Pizzas clásicas', PORCION, [MASA, SALSA, r(4, 80), r(5, 60), QUESO]),
  producto(2, 'Pollo Champiñón', 'Pizzas clásicas', PORCION, [MASA, SALSA, r(6, 80), r(25, 50), QUESO]),
  producto(3, 'Carnes', 'Pizzas clásicas', PORCION, [MASA, SALSA, r(6, 50), r(4, 40), r(26, 40), QUESO]),
  producto(4, 'Criolla', 'Pizzas clásicas', PORCION, [MASA, SALSA, r(7, 60), r(8, 40), r(4, 40), QUESO]),
  producto(5, 'Boloñesa', 'Pizzas clásicas', PORCION, [MASA, SALSA, r(6, 50), r(28, 60), r(27, 40), QUESO]),
  // Especiales
  producto(6, 'Maduro', 'Pizzas especiales', PORCION, [MASA, SALSA, r(7, 60), r(29, 50), r(30, 20), r(31, 30)]),
  producto(7, 'Pepperoni', 'Pizzas especiales', PORCION, [MASA, r(32, 80), r(33, 50), QUESO]),
  producto(8, 'Miel Mostaza', 'Pizzas especiales', PORCION, [MASA, SALSA, r(6, 80), r(34, 40), r(35, 30), QUESO]),
  producto(9, 'Mexicana', 'Pizzas especiales', PORCION, [MASA, SALSA, r(7, 60), r(36, 30), r(37, 20), r(38, 15), r(39, 20), QUESO]),
  producto(10, 'Vegetariana', 'Pizzas especiales', PORCION, [MASA, SALSA, r(25, 50), r(36, 30), r(37, 20), r(8, 40), QUESO]),
  producto(11, 'Pizza familiar', 'Pizzas clásicas', 99900, [r(1, 1500), r(2, 480), r(3, 720), r(4, 200), r(6, 200)]),
  // Empanadas
  producto(12, 'Papa Carne', 'Empanadas', 2800, [r(10, 1)]),
  producto(13, 'Mexicana', 'Empanadas', 3500, [r(12, 1)]),
  producto(14, 'Pollo', 'Empanadas', 3500, [r(6, 50), r(9, 30)]),
  producto(15, 'Doritos', 'Empanadas', 3500, [r(11, 1)]),
  // Promo de la página: 10 empanadas de papa carne, martes a domingo
  producto(16, '10 empanadas de papa carne', 'Promos', 25000, [r(10, 10)], FOTO_PROMO),
  producto(17, '10 empanadas + Coca-Cola 1.5 L', 'Promos', 30000, [r(10, 10), r(15, 1)], FOTO_PROMO),
  // Bebidas
  producto(18, 'Coca-Cola 400 ml', 'Bebidas', 3500, [r(16, 1)]),
  producto(19, 'Coca-Cola Zero 400 ml', 'Bebidas', 3500, [r(24, 1)]),
  producto(20, 'Quatro 400 ml', 'Bebidas', 3500, [r(22, 1)]),
  producto(21, 'Sprite 400 ml', 'Bebidas', 3500, [r(23, 1)]),
  producto(22, 'Té de limón 400 ml', 'Bebidas', 3500, [r(19, 1)]),
  producto(23, 'Té de durazno 400 ml', 'Bebidas', 3500, [r(18, 1)]),
  producto(24, 'Té de mango 400 ml', 'Bebidas', 3500, [r(20, 1)]),
  producto(25, 'Agua 600 ml', 'Bebidas', 3500, [r(14, 1)]),
  producto(26, 'Agua con gas 600 ml', 'Bebidas', 3500, [r(13, 1)]),
  producto(27, 'Coca-Cola 1.5 L', 'Bebidas', 7500, [r(15, 1)]),
  producto(28, 'Quatro 1.5 L', 'Bebidas', 7500, [r(21, 1)]),
  // No está en el menú de Barona pero se vendió en octubre: queda inactivo (no sale al vender)
  { ...producto(29, 'Fresh Citrus 400 ml', 'Bebidas', 3500, [r(17, 1)]), activo: false },
]

// Nombre que usaba Tiendana → producto de este catálogo, para enlazar las ventas importadas.
export const aliasTiendana: Record<string, number> = {
  HAWAIANA: 1,
  'Pizza Hawaiana': 1,
  'POLLO CHAMPIÑÓN': 2,
  CARNES: 3,
  CRIOLLA: 4,
  BOLOÑESA: 5,
  MADURO: 6,
  PEPERONI: 7,
  'MIEL MOSTAZA': 8,
  MEXICAN: 9,
  VEGETARIANA: 10,
  'pizza familiar': 11,
  'PAPA CARNE': 12,
  MEXICANA: 13,
  POLLO: 14,
  DORITOS: 15,
  'promo papa carne': 16,
  'Coca Cola personal': 18,
  'quatro 400 ml': 20,
  'sprite personal': 21,
  'fuze tea limon': 22,
  'fuze tea durazno': 23,
  'fuze tea mango': 24,
  'Agua Brisa Pura': 25,
  'Agua Brisa Gas 600 ml': 26,
  'Coca cola 1.5 L': 27,
  'Quatro 1.5 lt': 28,
  'fresh citrus personal': 29,
}
