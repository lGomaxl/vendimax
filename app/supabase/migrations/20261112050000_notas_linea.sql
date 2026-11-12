-- Notas por producto en cada línea del pedido (ej. "sin cebolla", "borde de queso", "bien dorada").
-- Se validan y limpian en private.venta y private.items_cuenta (máximo 160 caracteres).

create or replace function private.items_validos(i jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(i) = 'array'
     and jsonb_array_length(i) <= 200
     and not jsonb_path_exists(i,
       '$[*] ? (@.type() != "object"
               || @.cantidad.type() != "number"
               || @.precioUnit.type() != "number"
               || (exists(@.productoId) && @.productoId.type() != "number" && @.productoId.type() != "null")
               || (exists(@.nombre) && @.nombre.type() != "string")
               || (exists(@.nota) && @.nota.type() != "string")
               || (exists(@.sabores) && @.sabores.type() != "array"))')
     and not jsonb_path_exists(i,
       '$[*].sabores[*] ? (@.type() != "object" || @.productoId.type() != "number" || @.porciones.type() != "number")')
$$;

create or replace function private.venta(p_negocio bigint, p_punto bigint, p_items jsonb, p_metodo public.metodo_pago,
                              p_cliente bigint, p_cajero bigint, p_cuenta text default null, p_descuento jsonb default null)
returns public.pedido language plpgsql set search_path = '' as $$
declare
  n public.negocio;
  v_items jsonb;
  v_subtotal numeric;
  v_total numeric;
  v_pedidos integer;
  v_validos integer;
  v_cuenta text := nullif(trim(coalesce(p_cuenta, '')), '');
  d record;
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
         siguiente_numero, fidelidad, creado_en, recibo, pais, cuentas
    into n from public.negocio where id = p_negocio for update;
  if not found then
    raise exception 'Negocio no encontrado';
  end if;

  if not private.caja_esta_abierta(p_punto) then
    raise exception 'La caja de % está cerrada: ábrela para vender', coalesce((select nombre from public.punto where id = p_punto), 'este punto');
  end if;

  -- La cuenta solo va en transferencias y tiene que ser una de las registradas por el negocio
  if v_cuenta is not null then
    if p_metodo <> 'transferencia' then
      raise exception 'La cuenta solo se elige en pagos por transferencia';
    end if;
    if not exists (select 1 from jsonb_array_elements_text(n.cuentas) c where c = v_cuenta) then
      raise exception 'Esa cuenta ya no está en la lista del negocio. Actualiza la página e inténtalo otra vez.';
    end if;
  end if;

  -- Nombre y precio salen del catálogo, nunca de la app; los sabores se validan contra el producto
  select jsonb_agg(jsonb_build_object('productoId', pr.id, 'nombre', pr.nombre,
                                      'cantidad', (it.v ->> 'cantidad')::integer, 'precioUnit', pr.precio)
                   || case when sl.s is null then '{}'::jsonb else jsonb_build_object('sabores', sl.s) end
                   || case when nt.nota is null then '{}'::jsonb else jsonb_build_object('nota', nt.nota) end
                   order by it.i),
         sum((it.v ->> 'cantidad')::integer * pr.precio),
         count(*)
    into v_items, v_subtotal, v_validos
    from jsonb_array_elements(p_items) with ordinality it(v, i)
    join public.producto pr on pr.id = (it.v ->> 'productoId')::bigint and pr.negocio_id = p_negocio and pr.activo
    cross join lateral (select private.sabores_linea(p_negocio, pr.id, it.v -> 'sabores') as s) sl
    cross join lateral (select nullif(left(trim(coalesce(it.v ->> 'nota', '')), 160), '') as nota) nt;
  v_pedidos := jsonb_array_length(p_items);
  if v_validos is distinct from v_pedidos then
    raise exception 'Uno de los productos ya no está disponible. Actualiza la página e inténtalo otra vez.';
  end if;

  -- Descuento: lo calcula la base sobre el subtotal del catálogo
  select * into d from private.descuento_de(p_descuento, v_subtotal, n.pais);
  v_total := v_subtotal - coalesce(d.monto, 0);

  insert into public.pedido (negocio_id, punto_id, cajero_id, numero, fecha, estado, metodo, cuenta, items, total, cliente_id, codigo,
                             subtotal, descuento, descuento_tipo, descuento_valor)
  values (
    p_negocio,
    p_punto,
    p_cajero,
    n.prefijo || '-' || n.siguiente_numero,
    clock_timestamp(),
    'entregado',
    p_metodo,
    v_cuenta,
    v_items,
    v_total,
    p_cliente,
    case when p_cliente is null and v_total >= coalesce((n.fidelidad ->> 'minimo')::numeric, 0)
      then private.nuevo_codigo(p_negocio) end,
    v_subtotal,
    coalesce(d.monto, 0),
    d.tipo,
    d.valor
  )
  returning * into p;

  update public.negocio set siguiente_numero = siguiente_numero + 1 where id = p_negocio;
  perform private.mover_stock(p_negocio, p_punto, private.consumo(p_negocio, v_items, -1));
  return p;
end
$$;

create or replace function private.items_cuenta(p_negocio bigint, p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
  v_ok integer;
  v_total integer;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La cuenta no tiene productos';
  end if;
  if jsonb_array_length(p_items) > 100 or exists (
    select 1 from jsonb_array_elements(p_items) it
     where jsonb_typeof(it) <> 'object'
        or coalesce(it ->> 'productoId', '') !~ '^[0-9]{1,18}$'
        or coalesce(it ->> 'cantidad', '') !~ '^[0-9]{1,3}$'
        or (it ->> 'cantidad')::integer not between 1 and 999) then
    raise exception 'La cuenta tiene productos o cantidades no válidas';
  end if;
  with l as (
    select (it ->> 'productoId')::bigint as id, (it ->> 'cantidad')::integer as cantidad, i,
           private.sabores_linea(p_negocio, (it ->> 'productoId')::bigint, it -> 'sabores') as s,
           nullif(left(trim(coalesce(it ->> 'nota', '')), 160), '') as nota
      from jsonb_array_elements(p_items) with ordinality x(it, i)
  ), g as (
    select id, s, nota, sum(cantidad) as cantidad, min(i) as primero from l group by id, s, nota
  )
  select jsonb_agg(jsonb_build_object('productoId', pr.id, 'cantidad', least(g.cantidad, 999))
                   || case when g.s is null then '{}'::jsonb
                           else jsonb_build_object('sabores', (select jsonb_agg(e -> 'productoId' order by k)
                                                                 from jsonb_array_elements(g.s) with ordinality y(e, k))) end
                   || case when g.nota is null then '{}'::jsonb
                           else jsonb_build_object('nota', g.nota) end
                   order by g.primero) filter (where pr.id is not null),
         count(pr.id),
         count(*)
    into v, v_ok, v_total
    from g left join public.producto pr on pr.id = g.id and pr.negocio_id = p_negocio and pr.activo;
  if v is null or v_ok <> v_total then
    raise exception 'Algún producto de la cuenta ya no está en el menú';
  end if;
  return v;
end
$$;
revoke all on function private.items_cuenta(bigint, jsonb) from public, anon, authenticated;
