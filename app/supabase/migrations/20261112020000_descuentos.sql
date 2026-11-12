-- Descuentos al cobrar (pedido del usuario, 2026-11-11): por PORCENTAJE (1–100 %) o por VALOR (hasta el subtotal).
-- El descuento se calcula en la base, igual que los precios: la app solo dice tipo y número.
-- pedido.subtotal = suma del catálogo; pedido.descuento = lo que se rebajó; pedido.total = subtotal − descuento.
-- En Colombia se redondea a pesos enteros; en México, a centavos. Los sellos se miden con el total ya rebajado.

alter table public.pedido
  add column subtotal numeric(14,2),
  add column descuento numeric(14,2) not null default 0,
  add column descuento_tipo text,
  add column descuento_valor numeric(14,2),
  add constraint pedido_descuento_valido check (
    descuento >= 0
    and (descuento_tipo is null or descuento_tipo in ('porcentaje', 'valor'))
    and ((descuento_tipo is null) = (descuento_valor is null))
    and (subtotal is null or descuento <= subtotal)
  );

-- Lee y valida el descuento que manda la app: {"tipo": "porcentaje"|"valor", "valor": número}
create function private.descuento_de(p_descuento jsonb, p_subtotal numeric, p_pais text)
returns table (tipo text, valor numeric, monto numeric)
language plpgsql immutable set search_path = '' as $$
declare
  v_tipo text;
  v_valor numeric;
  v_decimales integer := case when p_pais = 'CO' then 0 else 2 end;
begin
  if p_descuento is null or p_descuento = 'null'::jsonb then
    return;
  end if;
  if jsonb_typeof(p_descuento) <> 'object' then
    raise exception 'El descuento no es válido';
  end if;
  v_tipo := p_descuento ->> 'tipo';
  if v_tipo not in ('porcentaje', 'valor') or jsonb_typeof(p_descuento -> 'valor') <> 'number' then
    raise exception 'Elige si el descuento es por porcentaje o por valor, y escribe cuánto';
  end if;
  v_valor := (p_descuento ->> 'valor')::numeric;
  if v_valor <= 0 then
    return;   -- 0 = sin descuento
  end if;
  if v_tipo = 'porcentaje' then
    if v_valor > 100 then
      raise exception 'El descuento no puede ser de más del 100 %%';
    end if;
    v_valor := round(v_valor, 2);
    return query select v_tipo, v_valor, least(p_subtotal, round(p_subtotal * v_valor / 100, v_decimales));
  else
    v_valor := round(v_valor, v_decimales);
    if v_valor > p_subtotal then
      raise exception 'El descuento (%) no puede ser mayor que la venta (%)', v_valor, p_subtotal;
    end if;
    return query select v_tipo, v_valor, v_valor;
  end if;
end
$$;
revoke all on function private.descuento_de(jsonb, numeric, text) from public, anon;
grant execute on function private.descuento_de(jsonb, numeric, text) to authenticated;

-- ── private.venta con descuento (8.º parámetro; los que llaman con 7 siguen igual, sin descuento) ──
drop function private.venta(bigint, bigint, jsonb, public.metodo_pago, bigint, bigint, text);
create function private.venta(p_negocio bigint, p_punto bigint, p_items jsonb, p_metodo public.metodo_pago,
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

  -- Nombre y precio salen del catálogo, nunca de la app
  select jsonb_agg(jsonb_build_object('productoId', pr.id, 'nombre', pr.nombre,
                                      'cantidad', (it.v ->> 'cantidad')::integer, 'precioUnit', pr.precio)
                   order by it.i),
         sum((it.v ->> 'cantidad')::integer * pr.precio),
         count(*)
    into v_items, v_subtotal, v_validos
    from jsonb_array_elements(p_items) with ordinality it(v, i)
    join public.producto pr on pr.id = (it.v ->> 'productoId')::bigint and pr.negocio_id = p_negocio and pr.activo;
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
revoke all on function private.venta(bigint, bigint, jsonb, public.metodo_pago, bigint, bigint, text, jsonb) from public, anon;
grant execute on function private.venta(bigint, bigint, jsonb, public.metodo_pago, bigint, bigint, text, jsonb) to authenticated;

-- ── Las tres formas de vender reciben el descuento (último parámetro, opcional) ──
drop function public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint, bigint, text);
create function public.registrar_venta(p_negocio bigint, p_items jsonb, p_metodo public.metodo_pago,
  p_cliente bigint default null, p_punto bigint default null, p_cuenta text default null, p_descuento jsonb default null)
returns public.pedido language plpgsql set search_path = '' as $$
declare
  v_punto bigint := private.punto_de(p_negocio, p_punto);
begin
  return private.venta(p_negocio, v_punto, p_items, p_metodo, p_cliente,
    (select a.cajero_id from public.apertura a where a.punto_id = v_punto and a.cerrada_en is null), p_cuenta, p_descuento);
end
$$;

drop function public.caja_vender(jsonb, public.metodo_pago, text);
create function public.caja_vender(p_items jsonb, p_metodo public.metodo_pago, p_cuenta text default null,
                                   p_descuento jsonb default null)
returns public.pedido language plpgsql security definer set search_path = '' as $$
declare
  c public.caja := private.mi_caja();
begin
  return private.venta(c.negocio_id, c.punto_id, p_items, p_metodo, null, c.cajero_id, p_cuenta, p_descuento);
end
$$;

drop function public.cuenta_cobrar(bigint, public.metodo_pago, bigint, text, bigint);
create function public.cuenta_cobrar(p_id bigint, p_metodo public.metodo_pago, p_cliente bigint default null,
                                     p_cuenta text default null, p_punto bigint default null, p_descuento jsonb default null)
returns public.pedido language plpgsql security definer set search_path = '' as $$
declare
  d record;
  k public.cuenta_abierta;
  p public.pedido;
begin
  select * into d from private.donde_opero(p_punto);
  select * into k from public.cuenta_abierta where id = p_id and punto_id = d.punto_id for update;
  if not found then
    raise exception 'Esa cuenta ya no está abierta (quizá ya la cobraron)';
  end if;
  if p_cliente is not null and (exists (select 1 from public.caja where usuario_id = (select auth.uid()))
      or not exists (select 1 from public.cliente where id = p_cliente and negocio_id = d.negocio_id)) then
    raise exception 'Ese cliente no es de este negocio';
  end if;
  p := private.venta(d.negocio_id, d.punto_id, k.items, p_metodo, p_cliente, d.cajero_id, p_cuenta, p_descuento);
  delete from public.cuenta_abierta where id = k.id;
  return p;
end
$$;

revoke all on function public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint, bigint, text, jsonb),
                       public.caja_vender(jsonb, public.metodo_pago, text, jsonb),
                       public.cuenta_cobrar(bigint, public.metodo_pago, bigint, text, bigint, jsonb) from public, anon;
grant execute on function public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint, bigint, text, jsonb),
                          public.caja_vender(jsonb, public.metodo_pago, text, jsonb),
                          public.cuenta_cobrar(bigint, public.metodo_pago, bigint, text, bigint, jsonb) to authenticated, service_role;
