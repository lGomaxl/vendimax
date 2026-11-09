-- Ventas por audio en Telegram (2026-11-09, pedido del usuario: "se le olvidó cobrar en la app pero sí vendió").
--  · El cajero conecta su Telegram desde la caja del celular (menú ≡ → Conectar mi Telegram): caja_codigo_telegram
--    da un código "c…" y el bot lo canjea (telegram_vincular_cajero) → private.telegram_cajero (chat, cajero, punto).
--  · El cajero manda un audio o texto; la Edge Function le pide a Gemini los productos del menú (telegram_catalogo)
--    y guarda un borrador (telegram_borrador_guardar). Si falta el pago, el bot pregunta; con "Registrar venta"
--    (telegram_borrador_registrar) se hace una venta normal con private.venta, a nombre del cajero y en su punto.
--  · Solo vale mientras el cajero siga activo, sin bloqueo, el punto activo y el negocio sin suspender.
-- Todas las telegram_* son solo para service_role.

create table private.telegram_codigo_cajero (
  codigo text primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  punto_id bigint not null references public.punto (id) on delete cascade,
  cajero_id bigint not null references public.cajero (id) on delete cascade,
  vence timestamptz not null
);

create table private.telegram_cajero (
  chat_id bigint primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  punto_id bigint not null references public.punto (id) on delete cascade,
  cajero_id bigint not null references public.cajero (id) on delete cascade,
  nombre text not null default '',
  creado_en timestamptz not null default now()
);
create index telegram_cajero_negocio_idx on private.telegram_cajero (negocio_id);

-- Venta a medio armar en el chat: una por chat, vence a los 30 minutos
create table private.telegram_borrador (
  chat_id bigint primary key references private.telegram_cajero (chat_id) on delete cascade,
  items jsonb not null,
  metodo text,
  creado_en timestamptz not null default now()
);
revoke all on private.telegram_codigo_cajero, private.telegram_cajero, private.telegram_borrador
  from public, anon, authenticated;

-- ───────────── Desde la caja del celular ─────────────

create function public.caja_codigo_telegram()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja();
  k text := 'c' || left(encode(extensions.gen_random_bytes(9), 'hex'), 17);
begin
  delete from private.telegram_codigo_cajero where vence < now() or cajero_id = c.cajero_id;
  insert into private.telegram_codigo_cajero values (k, c.negocio_id, c.punto_id, c.cajero_id, now() + interval '15 minutes');
  return k;
end
$$;
revoke execute on function public.caja_codigo_telegram() from public, anon;
grant execute on function public.caja_codigo_telegram() to authenticated;

-- El dueño ve y desconecta los Telegram de sus cajeros (Configuración → Avisos por Telegram)
create function public.telegram_cajeros_conectados(p_negocio bigint)
returns table (chat_id bigint, cajero text, punto text, creado_en timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select t.chat_id, c.nombre, p.nombre, t.creado_en
    from private.telegram_cajero t
    join public.cajero c on c.id = t.cajero_id
    join public.punto p on p.id = t.punto_id
   where t.negocio_id = p_negocio and p_negocio in (select private.negocios_operables())
   order by c.nombre
$$;

create function public.desconectar_telegram_cajero(p_negocio bigint, p_chat bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.telegram_cajero
   where negocio_id = p_negocio and chat_id = p_chat and p_negocio in (select private.negocios_operables())
$$;
revoke execute on function public.telegram_cajeros_conectados(bigint), public.desconectar_telegram_cajero(bigint, bigint)
  from public, anon;
grant execute on function public.telegram_cajeros_conectados(bigint), public.desconectar_telegram_cajero(bigint, bigint)
  to authenticated;

-- ───────────── Solo la Edge Function ─────────────

-- El cajero de ese chat, si todavía puede vender
create function private.telegram_cajero_valido(p_chat bigint)
returns private.telegram_cajero
language sql
stable
set search_path = ''
as $$
  select t.* from private.telegram_cajero t
    join public.cajero c on c.id = t.cajero_id and c.activo and not c.bloqueado
    join public.punto p on p.id = t.punto_id and p.activo
    join public.negocio n on n.id = t.negocio_id and n.estado <> 'suspendido'
   where t.chat_id = p_chat
$$;
revoke execute on function private.telegram_cajero_valido(bigint) from public, anon, authenticated;

create function public.telegram_vincular_cajero(p_codigo text, p_chat bigint, p_nombre text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k private.telegram_codigo_cajero;
begin
  delete from private.telegram_codigo_cajero where codigo = p_codigo and vence > now() returning * into k;
  if not found then
    return null;
  end if;
  insert into private.telegram_cajero (chat_id, negocio_id, punto_id, cajero_id, nombre)
  values (p_chat, k.negocio_id, k.punto_id, k.cajero_id, left(coalesce(p_nombre, ''), 60))
  on conflict (chat_id) do update
    set negocio_id = excluded.negocio_id, punto_id = excluded.punto_id, cajero_id = excluded.cajero_id,
        nombre = excluded.nombre, creado_en = now();
  delete from private.telegram_borrador where chat_id = p_chat;
  return (select jsonb_build_object('negocio', n.nombre, 'punto', p.nombre, 'cajero', c.nombre)
            from public.negocio n, public.punto p, public.cajero c
           where n.id = k.negocio_id and p.id = k.punto_id and c.id = k.cajero_id);
end
$$;

-- Menú para que la IA entienda el audio. También cuenta el uso: 40 mensajes por hora por chat.
-- Devuelve null si el chat no es de un cajero que pueda vender.
create function public.telegram_catalogo(p_chat bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  t private.telegram_cajero := private.telegram_cajero_valido(p_chat);
begin
  if t.chat_id is null then
    return null;
  end if;
  begin
    perform private.pasar_limite('telegram-ia:' || p_chat, 40, interval '1 hour');
  exception when others then
    return jsonb_build_object('error', 'Llevas muchos mensajes en la última hora. Espera un rato o registra la venta en la app.');
  end;
  return jsonb_build_object(
    'cajero', (select nombre from public.cajero where id = t.cajero_id),
    'punto', (select nombre from public.punto where id = t.punto_id),
    'productos', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'categoria', categoria,
                                                               'precio', precio) order by categoria, nombre)
                             from public.producto where negocio_id = t.negocio_id and activo), '[]'));
end
$$;

-- Resumen del borrador con nombres y precios del catálogo
create function private.telegram_resumen(p_chat bigint)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'metodo', b.metodo,
    'items', (select jsonb_agg(jsonb_build_object('nombre', pr.nombre, 'cantidad', (it ->> 'cantidad')::integer,
                                                  'precio', pr.precio) order by it_i)
                from jsonb_array_elements(b.items) with ordinality x(it, it_i)
                join public.producto pr on pr.id = (it ->> 'productoId')::bigint),
    'total', (select sum((it ->> 'cantidad')::integer * pr.precio)
                from jsonb_array_elements(b.items) it
                join public.producto pr on pr.id = (it ->> 'productoId')::bigint))
  from private.telegram_borrador b where b.chat_id = p_chat
$$;
revoke execute on function private.telegram_resumen(bigint) from public, anon, authenticated;

-- Guarda lo que entendió la IA: solo productos activos del negocio, cantidades enteras 1–99, máx. 30 líneas.
-- p_metodo: efectivo | nequi | daviplata | transferencia | tarjeta_credito | tarjeta_debito | tarjeta | null
create function public.telegram_borrador_guardar(p_chat bigint, p_items jsonb, p_metodo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t private.telegram_cajero := private.telegram_cajero_valido(p_chat);
  v_items jsonb;
begin
  if t.chat_id is null then
    return jsonb_build_object('error', 'Tu Telegram ya no está conectado a una caja. Conéctalo otra vez desde la app.');
  end if;
  if jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('error', 'No entendí qué se vendió.');
  end if;
  -- Une repetidos y descarta lo que no sea del menú
  select jsonb_agg(jsonb_build_object('productoId', pr.id, 'cantidad', q.cantidad) order by q.primero)
    into v_items
    from (select (it ->> 'productoId')::bigint as id, sum((it ->> 'cantidad')::integer) as cantidad, min(i) as primero
            from jsonb_array_elements(p_items) with ordinality x(it, i)
           where jsonb_typeof(it) = 'object'
             and coalesce(it ->> 'productoId', '') ~ '^[0-9]{1,18}$'
             and coalesce(it ->> 'cantidad', '') ~ '^[0-9]{1,2}$'
           group by 1) q
    join public.producto pr on pr.id = q.id and pr.negocio_id = t.negocio_id and pr.activo
   where q.cantidad between 1 and 99;
  if v_items is null then
    return jsonb_build_object('error', 'No encontré esos productos en el menú. Dilo otra vez con el nombre como sale en la caja.');
  end if;
  if jsonb_array_length(v_items) > 30 then
    return jsonb_build_object('error', 'Son demasiados productos para una sola venta.');
  end if;
  insert into private.telegram_borrador (chat_id, items, metodo)
  values (p_chat, v_items, case when p_metodo in ('efectivo', 'nequi', 'daviplata', 'transferencia',
                                                  'tarjeta_credito', 'tarjeta_debito', 'tarjeta') then p_metodo end)
  on conflict (chat_id) do update set items = excluded.items, metodo = excluded.metodo, creado_en = now();
  return private.telegram_resumen(p_chat);
end
$$;

create function public.telegram_borrador_metodo(p_chat bigint, p_metodo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- 'ninguno' = volver a elegir
  if p_metodo not in ('efectivo', 'nequi', 'daviplata', 'transferencia', 'tarjeta_credito', 'tarjeta_debito', 'tarjeta', 'ninguno') then
    return jsonb_build_object('error', 'Ese medio de pago no existe.');
  end if;
  update private.telegram_borrador set metodo = nullif(p_metodo, 'ninguno')
   where chat_id = p_chat and creado_en > now() - interval '30 minutes';
  if not found then
    return jsonb_build_object('error', 'Esa venta ya venció o ya se registró. Manda el audio otra vez.');
  end if;
  return private.telegram_resumen(p_chat);
end
$$;

create function public.telegram_borrador_cancelar(p_chat bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.telegram_borrador where chat_id = p_chat
$$;

-- Registra la venta como si se hubiera hecho en la caja
create function public.telegram_borrador_registrar(p_chat bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t private.telegram_cajero := private.telegram_cajero_valido(p_chat);
  b private.telegram_borrador;
  p public.pedido;
begin
  if t.chat_id is null then
    return jsonb_build_object('error', 'Tu Telegram ya no está conectado a una caja. Conéctalo otra vez desde la app.');
  end if;
  select * into b from private.telegram_borrador
   where chat_id = p_chat and creado_en > now() - interval '30 minutes'
   for update;
  if not found then
    return jsonb_build_object('error', 'Esa venta ya venció o ya se registró. Manda el audio otra vez.');
  end if;
  if b.metodo is null or b.metodo = 'tarjeta' then
    return jsonb_build_object('error', 'Falta elegir cómo pagó.');
  end if;
  delete from private.telegram_borrador where chat_id = p_chat;
  begin
    p := private.venta(t.negocio_id, t.punto_id, b.items, b.metodo::public.metodo_pago, null, t.cajero_id);
  exception when others then
    return jsonb_build_object('error', sqlerrm);
  end;
  return jsonb_build_object('numero', p.numero, 'total', p.total, 'metodo', p.metodo, 'codigo', p.codigo);
end
$$;

revoke execute on function public.telegram_vincular_cajero(text, bigint, text), public.telegram_catalogo(bigint),
                         public.telegram_borrador_guardar(bigint, jsonb, text), public.telegram_borrador_metodo(bigint, text),
                         public.telegram_borrador_cancelar(bigint), public.telegram_borrador_registrar(bigint)
  from public, anon, authenticated;
grant execute on function public.telegram_vincular_cajero(text, bigint, text), public.telegram_catalogo(bigint),
                        public.telegram_borrador_guardar(bigint, jsonb, text), public.telegram_borrador_metodo(bigint, text),
                        public.telegram_borrador_cancelar(bigint), public.telegram_borrador_registrar(bigint)
  to service_role;
