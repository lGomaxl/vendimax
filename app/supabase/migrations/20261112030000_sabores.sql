-- Sabores (pedido del usuario, 2026-11-11): la pizza familiar se arma con hasta 4 sabores del menú y equivale
-- a 8 porciones personales. Cada sabor gasta su parte de la receta por porción: 2 sabores = 4 porciones de cada uno,
-- 4 sabores = 2 de cada uno. La receta propia del producto (p. ej. la caja) se suma aparte.
-- Va DESPUÉS de 20261112020000_descuentos.sql (reescribe private.venta con el descuento).
--
-- producto.sabores = {"max": 1–8, "porciones": >0–64, "opciones": [ids de productos que sirven de sabor]}
-- En la venta cada línea guarda sus sabores: [{"productoId", "nombre", "porciones"}] (porciones = las de ESTE sabor),
-- así anular devuelve lo mismo aunque después cambie la configuración.
-- En la cuenta abierta la línea guarda solo los ids: {"productoId", "cantidad", "sabores": [ids]}.

create function private.sabores_validos(s jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select s is null
      or (jsonb_typeof(s) = 'object'
          and jsonb_typeof(s -> 'max') = 'number'
          and (s ->> 'max')::numeric in (1, 2, 3, 4, 5, 6, 7, 8)
          and jsonb_typeof(s -> 'porciones') = 'number'
          and (s ->> 'porciones')::numeric > 0 and (s ->> 'porciones')::numeric <= 64
          and jsonb_typeof(s -> 'opciones') = 'array'
          and jsonb_array_length(s -> 'opciones') between 1 and 100
          and not jsonb_path_exists(s -> 'opciones', '$[*] ? (@.type() != "number")'))
$$;

alter table public.producto
  add column sabores jsonb,
  add constraint producto_sabores_validos check (private.sabores_validos(sabores));

-- Las líneas de una venta pueden traer sabores (lista de objetos con productoId y porciones numéricos)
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
               || (exists(@.sabores) && @.sabores.type() != "array"))')
     and not jsonb_path_exists(i,
       '$[*].sabores[*] ? (@.type() != "object" || @.productoId.type() != "number" || @.porciones.type() != "number")')
$$;

-- Valida los sabores que manda la app para una línea y los devuelve listos para guardar (null = sin sabores).
-- Acepta ids sueltos o objetos con productoId; repetidos cuentan una vez.
create function private.sabores_linea(p_negocio bigint, p_producto bigint, p_sabores jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  cfg jsonb;
  v_nombre text;
  v_ids bigint[];
  n integer;
  v jsonb;
  v_ok integer;
begin
  if p_sabores is null or p_sabores = 'null'::jsonb
     or (jsonb_typeof(p_sabores) = 'array' and jsonb_array_length(p_sabores) = 0) then
    return null;
  end if;
  select pr.sabores, pr.nombre into cfg, v_nombre
    from public.producto pr where pr.id = p_producto and pr.negocio_id = p_negocio;
  if cfg is null then
    raise exception '% no lleva sabores', coalesce(v_nombre, 'Ese producto');
  end if;
  if jsonb_typeof(p_sabores) <> 'array' or exists (
    select 1 from jsonb_array_elements(p_sabores) e
     where coalesce(case jsonb_typeof(e) when 'number' then e #>> '{}' when 'object' then e ->> 'productoId' end, '')
           !~ '^[0-9]{1,18}$') then
    raise exception 'Los sabores de % no son válidos', v_nombre;
  end if;
  select array_agg(id order by primero) into v_ids
    from (select (case jsonb_typeof(e) when 'number' then e #>> '{}' else e ->> 'productoId' end)::bigint as id, min(i) as primero
            from jsonb_array_elements(p_sabores) with ordinality x(e, i) group by 1) q;
  n := cardinality(v_ids);
  if n > (cfg ->> 'max')::integer then
    raise exception '% lleva máximo % sabores', v_nombre, (cfg ->> 'max')::integer;
  end if;
  select jsonb_agg(jsonb_build_object('productoId', pr.id, 'nombre', pr.nombre,
                                      'porciones', round((cfg ->> 'porciones')::numeric / n, 4))
                   order by array_position(v_ids, pr.id)),
         count(*)
    into v, v_ok
    from public.producto pr
   where pr.id = any (v_ids) and pr.negocio_id = p_negocio and pr.activo
     and (cfg -> 'opciones') @> to_jsonb(pr.id);
  if v_ok <> n then
    raise exception 'Algún sabor de % ya no está disponible. Actualiza la página e inténtalo otra vez.', v_nombre;
  end if;
  return v;
end
$$;
revoke all on function private.sabores_linea(bigint, bigint, jsonb) from public, anon;
grant execute on function private.sabores_linea(bigint, bigint, jsonb) to authenticated, service_role;

-- Insumos que mueve una venta: receta propia × cantidad + receta de cada sabor × sus porciones × cantidad
create or replace function private.consumo(p_negocio bigint, p_items jsonb, p_signo integer)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('insumo_id', insumo_id, 'delta', p_signo * gasto)), '[]')
    from (
      select insumo_id, sum(gasto) as gasto
        from (
          select (r ->> 'insumoId')::bigint as insumo_id,
                 (r ->> 'cantidad')::numeric * (it ->> 'cantidad')::numeric as gasto
            from jsonb_array_elements(p_items) it
            join public.producto pr on pr.id = (it ->> 'productoId')::bigint and pr.negocio_id = p_negocio
            cross join jsonb_array_elements(coalesce(pr.receta, '[]')) r
          union all
          select (r ->> 'insumoId')::bigint,
                 (r ->> 'cantidad')::numeric * (it ->> 'cantidad')::numeric * (s ->> 'porciones')::numeric
            from jsonb_array_elements(p_items) it
            cross join jsonb_array_elements(case when jsonb_typeof(it -> 'sabores') = 'array' then it -> 'sabores' else '[]' end) s
            join public.producto ps on ps.id = (s ->> 'productoId')::bigint and ps.negocio_id = p_negocio
            cross join jsonb_array_elements(coalesce(ps.receta, '[]')) r
        ) g
       group by 1
    ) c;
$$;

-- ── private.venta: igual que en descuentos, pero cada línea guarda sus sabores validados ──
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
                   order by it.i),
         sum((it.v ->> 'cantidad')::integer * pr.precio),
         count(*)
    into v_items, v_subtotal, v_validos
    from jsonb_array_elements(p_items) with ordinality it(v, i)
    join public.producto pr on pr.id = (it.v ->> 'productoId')::bigint and pr.negocio_id = p_negocio and pr.activo
    cross join lateral (select private.sabores_linea(p_negocio, pr.id, it.v -> 'sabores') as s) sl;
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

-- ── Cuentas abiertas: una línea por producto Y combinación de sabores ──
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
           private.sabores_linea(p_negocio, (it ->> 'productoId')::bigint, it -> 'sabores') as s
      from jsonb_array_elements(p_items) with ordinality x(it, i)
  ), g as (
    select id, s, sum(cantidad) as cantidad, min(i) as primero from l group by id, s
  )
  select jsonb_agg(jsonb_build_object('productoId', pr.id, 'cantidad', least(g.cantidad, 999))
                   || case when g.s is null then '{}'::jsonb
                           else jsonb_build_object('sabores', (select jsonb_agg(e -> 'productoId' order by k)
                                                                 from jsonb_array_elements(g.s) with ordinality y(e, k))) end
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
