-- Hallazgo F1 de Claude Security (2026-11-08): un dueño podía guardar `[null]` (o elementos
-- que no son objetos) en producto.receta o pedido.items por PostgREST. El CHECK anterior solo
-- pedía que fuera un arreglo, y la app del equipo de VendiMax se caía al cargar esa fila.
-- Ahora cada elemento debe ser un objeto con los campos numéricos que la app lee.

create or replace function private.receta_valida(r jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(r) = 'array'
     and jsonb_array_length(r) <= 200
     and not jsonb_path_exists(r,
       '$[*] ? (@.type() != "object" || @.insumoId.type() != "number" || @.cantidad.type() != "number")')
$$;

create or replace function private.items_validos(i jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(i) = 'array'
     and jsonb_array_length(i) <= 200
     and not jsonb_path_exists(i,
       '$[*] ? (@.type() != "object"
               || @.cantidad.type() != "number"
               || @.precioUnit.type() != "number"
               || (exists(@.productoId) && @.productoId.type() != "number" && @.productoId.type() != "null")
               || (exists(@.nombre) && @.nombre.type() != "string"))')
$$;

alter table public.producto
  add constraint producto_receta_valida check (private.receta_valida(receta));

alter table public.pedido
  add constraint pedido_items_validos check (private.items_validos(items));
