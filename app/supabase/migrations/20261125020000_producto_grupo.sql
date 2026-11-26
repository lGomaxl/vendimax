-- Grupo de un producto (pedido del usuario el 2026-11-25): en la caja los productos del mismo grupo salen
-- como un solo botón ("Baguette clásica", "Taco") y al tocarlo se elige el sabor. Cada sabor sigue siendo
-- su propio producto, con precio y receta. Vacío = sin grupo.
alter table public.producto
  add column grupo text not null default '' check (length(grupo) <= 60);
