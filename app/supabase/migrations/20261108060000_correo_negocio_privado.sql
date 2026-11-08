-- Hallazgo F3 de Claude Security (2026-11-08): el rol soporte leía negocio.correo (el correo con el que
-- el dueño entra, copiado por crear_mi_negocio), aunque los correos de los dueños son solo para
-- plataforma/completo. Ahora nadie lee esa columna directo: la entrega correos_negocios() a los
-- administradores y a los miembros de cada negocio. Escribirla (insert/update) sigue igual.

revoke select on public.negocio from anon, authenticated;
grant select (id, nombre, tipo, dueno, telefono, ciudad, logo, color, sello, prefijo, slug, estado,
              siguiente_numero, fidelidad, creado_en, recibo)
  on public.negocio to authenticated;

create function public.correos_negocios()
returns table (negocio_id bigint, correo text)
language sql
stable
security definer
set search_path = ''
as $$
  select n.id, n.correo
    from public.negocio n
   where (select private.es_admin())
      or exists (select 1 from public.miembro m where m.negocio_id = n.id and m.usuario_id = (select auth.uid()))
$$;
revoke execute on function public.correos_negocios() from public, anon;
grant execute on function public.correos_negocios() to authenticated;

-- private.venta corre con los permisos del usuario y hacía select * sobre negocio
CREATE OR REPLACE FUNCTION private.venta(p_negocio bigint, p_punto bigint, p_items jsonb, p_metodo metodo_pago, p_cliente bigint, p_cajero bigint)
 RETURNS pedido
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n public.negocio;
  v_items jsonb;
  v_total numeric;
  v_pedidos integer;
  v_validos integer;
  p public.pedido;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos';
  end if;
  if jsonb_array_length(p_items) > 100 then
    raise exception 'La venta tiene demasiados productos';
  end if;
  -- Cada línea: productoId de este negocio y cantidad entera entre 1 y 999 (lo demás que mande la app se ignora)
  if exists (
    select 1 from jsonb_array_elements(p_items) it
     where jsonb_typeof(it) <> 'object'
        or coalesce(it ->> 'productoId', '') !~ '^[0-9]{1,18}$'
        or coalesce(it ->> 'cantidad', '') !~ '^[0-9]{1,3}$'
        or (it ->> 'cantidad')::integer not between 1 and 999
  ) then
    raise exception 'La venta tiene productos o cantidades no válidas';
  end if;

  -- Bloquea el negocio: numeración sin repetidos y los cierres no se cruzan con ventas a medio guardar
  -- Columnas una por una (correo en null): el usuario ya no puede leer negocio.correo
  select id, nombre, tipo, dueno, telefono, null::text, ciudad, logo, color, sello, prefijo, slug, estado,
         siguiente_numero, fidelidad, creado_en, recibo
    into n from public.negocio where id = p_negocio for update;
  if not found then
    raise exception 'Negocio no encontrado';
  end if;

  -- Nombre y precio salen del catálogo, nunca de la app
  select jsonb_agg(jsonb_build_object('productoId', pr.id, 'nombre', pr.nombre,
                                      'cantidad', (it.v ->> 'cantidad')::integer, 'precioUnit', pr.precio)
                   order by it.i),
         sum((it.v ->> 'cantidad')::integer * pr.precio),
         count(*)
    into v_items, v_total, v_validos
    from jsonb_array_elements(p_items) with ordinality it(v, i)
    join public.producto pr on pr.id = (it.v ->> 'productoId')::bigint and pr.negocio_id = p_negocio and pr.activo;
  v_pedidos := jsonb_array_length(p_items);
  if v_validos is distinct from v_pedidos then
    raise exception 'Uno de los productos ya no está disponible. Actualiza la página e inténtalo otra vez.';
  end if;

  insert into public.pedido (negocio_id, punto_id, cajero_id, numero, fecha, estado, metodo, items, total, cliente_id, codigo)
  values (
    p_negocio,
    p_punto,
    p_cajero,
    n.prefijo || '-' || n.siguiente_numero,
    clock_timestamp(),
    'entregado',
    p_metodo,
    v_items,
    v_total,
    p_cliente,
    case when p_cliente is null and v_total >= coalesce((n.fidelidad ->> 'minimo')::numeric, 0)
      then private.nuevo_codigo(p_negocio) end
  )
  returning * into p;

  update public.negocio set siguiente_numero = siguiente_numero + 1 where id = p_negocio;
  perform private.mover_stock(p_negocio, p_punto, private.consumo(p_negocio, v_items, -1));
  return p;
end
$function$;
