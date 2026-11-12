-- Bot de Telegram propio por negocio y separación total entre negocios (2026-11-12):
--  1. Cada negocio puede guardar su propio bot de @BotFather (private.telegram_bot: username, nombre, token).
--     Si tiene bot propio, Configuración y la caja del celular abren t.me/<ese_bot>?start=<código>, su webhook es
--     /functions/v1/telegram?bot=<negocio_id> y todos los avisos de ese negocio salen desde su propio bot.
--     Si no tiene bot propio, usa el bot general por defecto.
--  2. Un mismo usuario de Telegram puede estar conectado en varios negocios (como cajero o como jefe) sin que se pisen:
--     telegram_cajero y telegram_borrador pasan a tener clave (chat_id, negocio_id), y telegram_activo recuerda con qué
--     negocio está hablando en el bot general (pudiendo cambiar con un botón o con /negocio).
--  3. Tanto el cajero como el jefe conectado pueden registrar ventas por audio/texto en su negocio, y el mensaje de
--     bienvenida usa ejemplos reales del menú de ese negocio.

create table private.telegram_bot (
  negocio_id bigint primary key references public.negocio (id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_]{4,64}$'),
  nombre text not null default '',
  token text not null check (token ~ '^[0-9]{6,16}:[A-Za-z0-9_-]{20,100}$'),
  creado_en timestamptz not null default now()
);

create table private.telegram_activo (
  chat_id bigint primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  actualizado_en timestamptz not null default now()
);

revoke all on private.telegram_bot, private.telegram_activo from public, anon, authenticated;

-- Pasar telegram_borrador y telegram_cajero a clave (chat_id, negocio_id) para que un chat sirva en varios negocios
alter table private.telegram_borrador drop constraint if exists telegram_borrador_chat_id_fkey;
alter table private.telegram_borrador add column negocio_id bigint references public.negocio (id) on delete cascade;
update private.telegram_borrador b
   set negocio_id = tc.negocio_id
  from private.telegram_cajero tc
 where tc.chat_id = b.chat_id;
delete from private.telegram_borrador where negocio_id is null;
alter table private.telegram_borrador alter column negocio_id set not null;
alter table private.telegram_borrador drop constraint telegram_borrador_pkey;
alter table private.telegram_borrador add primary key (chat_id, negocio_id);

alter table private.telegram_cajero drop constraint telegram_cajero_pkey;
alter table private.telegram_cajero add primary key (chat_id, negocio_id);

-- Inicializar telegram_activo con la conexión más reciente de cada chat
insert into private.telegram_activo (chat_id, negocio_id, actualizado_en)
select distinct on (chat_id) chat_id, negocio_id, creado_en
  from (
    select chat_id, negocio_id, creado_en from private.telegram_cajero
    union all
    select chat_id, negocio_id, creado_en from private.telegram_chat
  ) q
 order by chat_id, creado_en desc
on conflict (chat_id) do nothing;

-- Token propio del negocio (null si usa el bot general)
create function private.telegram_token(p_negocio bigint)
returns text language sql stable security definer set search_path = '' as $$
  select token from private.telegram_bot where negocio_id = p_negocio
$$;
revoke all on function private.telegram_token(bigint) from public, anon, authenticated;

create function public.telegram_token_negocio(p_negocio bigint)
returns text language sql stable security definer set search_path = '' as $$
  select private.telegram_token(p_negocio)
$$;
revoke all on function public.telegram_token_negocio(bigint) from public, anon, authenticated;
grant execute on function public.telegram_token_negocio(bigint) to service_role;

-- Qué bot usa un negocio (para mostrarlo en Configuración y armar el link t.me/<bot>)
create function public.telegram_bot_info(p_negocio bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  b private.telegram_bot;
begin
  if p_negocio is null or p_negocio not in (select private.mis_negocios()) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  select * into b from private.telegram_bot where negocio_id = p_negocio;
  if not found then
    return jsonb_build_object('propio', false, 'username', null, 'nombre', null);
  end if;
  return jsonb_build_object('propio', true, 'username', b.username, 'nombre', b.nombre);
end
$$;
revoke all on function public.telegram_bot_info(bigint) from public, anon;
grant execute on function public.telegram_bot_info(bigint) to authenticated;

-- Revisión de permiso y guardado del bot propio (los llama la Edge Function tras validar el token con Telegram)
create function public.telegram_puede_configurar_bot(p_usuario uuid, p_negocio bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_usuario is not null and p_negocio is not null and (
    exists (select 1 from private.admin where usuario_id = p_usuario and rol in ('plataforma', 'completo'))
    or exists (select 1 from public.miembro where usuario_id = p_usuario and negocio_id = p_negocio and punto_id is null)
  )
$$;

create function public.telegram_guardar_bot(p_negocio bigint, p_username text default null,
                                            p_nombre text default null, p_token text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if nullif(trim(coalesce(p_token, '')), '') is null then
    delete from private.telegram_bot where negocio_id = p_negocio;
    return;
  end if;
  insert into private.telegram_bot (negocio_id, username, nombre, token, creado_en)
  values (p_negocio, trim(p_username), left(trim(coalesce(p_nombre, '')), 80), trim(p_token), now())
  on conflict (negocio_id) do update
    set username = excluded.username, nombre = excluded.nombre, token = excluded.token, creado_en = now();
end
$$;
revoke all on function public.telegram_puede_configurar_bot(uuid, bigint),
                       public.telegram_guardar_bot(bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.telegram_puede_configurar_bot(uuid, bigint),
                          public.telegram_guardar_bot(bigint, text, text, text) to service_role;

-- En la caja del celular, caja_codigo_telegram devuelve también el username del bot propio si el negocio lo tiene
create or replace function public.caja_codigo_telegram(p_pin text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja();
  h text;
  v_fallos integer;
  k text := 'c' || left(encode(extensions.gen_random_bytes(9), 'hex'), 17);
begin
  if c.bloqueada_hasta > now() then
    return jsonb_build_object('ok', false, 'error', 'Demasiados intentos. Espera unos minutos.');
  end if;
  if exists (select 1 from public.cajero where id = c.cajero_id and bloqueado) then
    return jsonb_build_object('ok', false, 'error',
      'Este cajero quedó bloqueado por muchos intentos fallidos. El dueño debe ponerle un PIN nuevo en Configuración.');
  end if;
  select hash into h from private.cajero_pin where cajero_id = c.cajero_id;
  if h is null or coalesce(p_pin, '') !~ '^[0-9]{4}$' or extensions.crypt(p_pin, h) <> h then
    update public.caja
       set intentos = case when intentos + 1 >= 5 then 0 else intentos + 1 end,
           bloqueos = case when intentos + 1 >= 5 then bloqueos + 1 else bloqueos end,
           bloqueada_hasta = case when intentos + 1 >= 5 then now() + case bloqueos
                                     when 0 then interval '5 minutes'
                                     when 1 then interval '30 minutes'
                                     else interval '2 hours' end end
     where id = c.id;
    update private.cajero_pin set fallos = fallos + 1 where cajero_id = c.cajero_id returning fallos into v_fallos;
    if v_fallos >= 10 then
      update public.cajero set bloqueado = true where id = c.cajero_id;
    end if;
    insert into private.intento_pin (negocio_id, cajero_id, caja_nombre, punto_id)
    values (c.negocio_id, c.cajero_id, c.nombre, c.punto_id);
    return jsonb_build_object('ok', false, 'error', 'PIN incorrecto');
  end if;
  update private.cajero_pin set fallos = 0 where cajero_id = c.cajero_id;
  delete from private.telegram_codigo_cajero where vence < now() or cajero_id = c.cajero_id;
  insert into private.telegram_codigo_cajero values (k, c.negocio_id, c.punto_id, c.cajero_id, now() + interval '15 minutes');
  return jsonb_build_object('ok', true, 'codigo', k,
                            'bot', (select username from private.telegram_bot where negocio_id = c.negocio_id));
end
$$;

-- ───────────── Negocio activo y operador válido por chat ─────────────

-- ¿Es un cajero válido en ese negocio?
create function private.telegram_cajero_en(p_chat bigint, p_negocio bigint)
returns private.telegram_cajero
language sql stable set search_path = '' as $$
  select t.* from private.telegram_cajero t
    join public.cajero c on c.id = t.cajero_id and c.activo and not c.bloqueado
    join private.cajero_pin k on k.cajero_id = t.cajero_id and k.hash = t.pin_hash
    join public.punto p on p.id = t.punto_id and p.activo
    join public.negocio n on n.id = t.negocio_id and n.estado <> 'suspendido'
   where t.chat_id = p_chat and t.negocio_id = p_negocio
     and exists (select 1 from public.caja cj where cj.punto_id = t.punto_id)
$$;
revoke all on function private.telegram_cajero_en(bigint, bigint) from public, anon, authenticated;

-- ¿Está conectado ese chat a ese negocio (como cajero válido o como jefe con permiso)?
create function private.telegram_conectado_en(p_chat bigint, p_negocio bigint)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.negocio n
     where n.id = p_negocio and n.estado <> 'suspendido'
       and ((select chat_id from private.telegram_cajero_en(p_chat, p_negocio)) is not null
            or (exists (select 1 from private.telegram_chat t
                         where t.chat_id = p_chat and t.negocio_id = p_negocio
                           and private.usuario_opera(t.usuario_id, p_negocio))
                and exists (select 1 from public.punto p where p.negocio_id = p_negocio and p.activo)))
  )
$$;
revoke all on function private.telegram_conectado_en(bigint, bigint) from public, anon, authenticated;

-- Resuelve con qué negocio está hablando p_chat:
--  · Si viene de un bot propio (p_negocio no es null), SIEMPRE es ese negocio.
--  · Si viene del bot general, usa telegram_activo (si sigue conectado ahí) o el último que conectó.
create function private.telegram_negocio_de(p_chat bigint, p_negocio bigint default null)
returns bigint language plpgsql stable set search_path = '' as $$
declare
  v_id bigint;
begin
  if p_negocio is not null then
    return case when private.telegram_conectado_en(p_chat, p_negocio) then p_negocio end;
  end if;
  select a.negocio_id into v_id from private.telegram_activo a
   where a.chat_id = p_chat and private.telegram_conectado_en(p_chat, a.negocio_id);
  if v_id is not null then
    return v_id;
  end if;
  select q.negocio_id into v_id
    from (
      select negocio_id, creado_en from private.telegram_cajero where chat_id = p_chat
      union all
      select negocio_id, creado_en from private.telegram_chat where chat_id = p_chat
    ) q
   where private.telegram_conectado_en(p_chat, q.negocio_id)
   order by q.creado_en desc
   limit 1;
  return v_id;
end
$$;
revoke all on function private.telegram_negocio_de(bigint, bigint) from public, anon, authenticated;

-- Operador que vende en ese chat y negocio: primero como cajero; si no es cajero pero sí jefe conectado,
-- usa el punto con caja abierta (o el primer punto activo) y el responsable de la apertura.
create or replace function private.telegram_cajero_valido(p_chat bigint)
returns private.telegram_cajero
language sql stable set search_path = '' as $$
  select * from private.telegram_cajero_en(p_chat, private.telegram_negocio_de(p_chat, null))
$$;

create function private.telegram_operador(p_chat bigint, p_negocio bigint default null)
returns table (negocio_id bigint, punto_id bigint, cajero_id bigint, nombre text, es_jefe boolean)
language plpgsql stable set search_path = '' as $$
declare
  v_negocio bigint := private.telegram_negocio_de(p_chat, p_negocio);
  tc private.telegram_cajero;
  v_punto bigint;
  v_cajero bigint;
  v_jefe text;
begin
  if v_negocio is null then
    return;
  end if;
  tc := private.telegram_cajero_en(p_chat, v_negocio);
  if tc.chat_id is not null then
    return query
      select tc.negocio_id, tc.punto_id, tc.cajero_id,
             (select c.nombre from public.cajero c where c.id = tc.cajero_id), false;
    return;
  end if;
  select coalesce(nullif(t.nombre, ''), 'Jefe') into v_jefe
    from private.telegram_chat t
   where t.chat_id = p_chat and t.negocio_id = v_negocio and private.usuario_opera(t.usuario_id, v_negocio);
  if not found then
    return;
  end if;
  select p.id, (select a.cajero_id from public.apertura a where a.punto_id = p.id and a.cerrada_en is null)
    into v_punto, v_cajero
    from public.punto p
   where p.negocio_id = v_negocio and p.activo
   order by exists (select 1 from public.apertura a where a.punto_id = p.id and a.cerrada_en is null) desc, p.id
   limit 1;
  if v_punto is not null then
    return query select v_negocio, v_punto, v_cajero, v_jefe, true;
  end if;
end
$$;
revoke all on function private.telegram_operador(bigint, bigint) from public, anon, authenticated;

-- Ejemplos reales del menú de ese negocio para el mensaje de bienvenida/ayuda (nunca mostrar productos de otro negocio)
create function private.telegram_ejemplo_menu(p_negocio bigint)
returns text language sql stable set search_path = '' as $$
  select case
    when count(*) >= 2 then '“un ' || lower(min(nombre)) || ' y un ' || lower(max(nombre)) || ', pagó en efectivo”'
    when count(*) = 1 then '“dos ' || lower(min(nombre)) || ', pagó en efectivo”'
    else '“dos productos del menú, pagó en efectivo”'
  end
  from (select nombre from public.producto where negocio_id = p_negocio and activo order by id limit 2) q
$$;
revoke all on function private.telegram_ejemplo_menu(bigint) from public, anon, authenticated;

-- ───────────── Vincular jefe y cajero (guardan el negocio activo y devuelven ejemplo del menú real) ─────────────

drop function public.telegram_vincular(text, bigint, text);
create function public.telegram_vincular(p_codigo text, p_chat bigint, p_nombre text, p_negocio_bot bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k private.telegram_codigo;
  v_punto text;
begin
  select * into k from private.telegram_codigo where codigo = p_codigo and vence > now();
  if not found then
    return null;
  end if;
  if p_negocio_bot is not null and k.negocio_id <> p_negocio_bot then
    return jsonb_build_object('error',
      'Ese código es de otro negocio. Abre el link de Telegram desde el negocio que corresponde a este bot.');
  end if;
  delete from private.telegram_codigo where codigo = p_codigo;
  if not private.usuario_opera(k.usuario_id, k.negocio_id)
     or (select count(*) from private.telegram_chat where negocio_id = k.negocio_id and chat_id <> p_chat) >= 10 then
    return null;
  end if;
  insert into private.telegram_chat (chat_id, negocio_id, usuario_id, nombre)
  values (p_chat, k.negocio_id, k.usuario_id, left(coalesce(p_nombre, ''), 60))
  on conflict (chat_id, negocio_id) do update set usuario_id = excluded.usuario_id, nombre = excluded.nombre, creado_en = now();

  insert into private.telegram_activo (chat_id, negocio_id, actualizado_en)
  values (p_chat, k.negocio_id, now())
  on conflict (chat_id) do update set negocio_id = excluded.negocio_id, actualizado_en = now();

  select p.nombre into v_punto from public.punto p where p.negocio_id = k.negocio_id and p.activo order by p.id limit 1;
  return (select jsonb_build_object('negocio', n.nombre, 'punto', v_punto, 'ejemplo', private.telegram_ejemplo_menu(n.id))
            from public.negocio n where n.id = k.negocio_id);
end
$$;

drop function public.telegram_vincular_cajero(text, bigint, text);
create function public.telegram_vincular_cajero(p_codigo text, p_chat bigint, p_nombre text, p_negocio_bot bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k private.telegram_codigo_cajero;
begin
  select * into k from private.telegram_codigo_cajero where codigo = p_codigo and vence > now();
  if not found then
    return null;
  end if;
  if p_negocio_bot is not null and k.negocio_id <> p_negocio_bot then
    return jsonb_build_object('error',
      'Ese código es de otro negocio. Abre el link de Telegram desde el negocio que corresponde a este bot.');
  end if;
  delete from private.telegram_codigo_cajero where codigo = p_codigo;
  insert into private.telegram_cajero (chat_id, negocio_id, punto_id, cajero_id, nombre, pin_hash)
  values (p_chat, k.negocio_id, k.punto_id, k.cajero_id, left(coalesce(p_nombre, ''), 60),
          (select hash from private.cajero_pin where cajero_id = k.cajero_id))
  on conflict (chat_id, negocio_id) do update
    set punto_id = excluded.punto_id, cajero_id = excluded.cajero_id,
        nombre = excluded.nombre, pin_hash = excluded.pin_hash, creado_en = now();

  insert into private.telegram_activo (chat_id, negocio_id, actualizado_en)
  values (p_chat, k.negocio_id, now())
  on conflict (chat_id) do update set negocio_id = excluded.negocio_id, actualizado_en = now();

  delete from private.telegram_borrador where chat_id = p_chat and negocio_id = k.negocio_id;
  return (select jsonb_build_object('negocio', n.nombre, 'punto', p.nombre, 'cajero', c.nombre,
                                    'ejemplo', private.telegram_ejemplo_menu(n.id),
                                    'bot_token', private.telegram_token(n.id),
                                    'jefes', coalesce((select jsonb_agg(t.chat_id) from private.telegram_chat t
                                                        where t.negocio_id = k.negocio_id
                                                          and private.usuario_opera(t.usuario_id, t.negocio_id)), '[]'))
            from public.negocio n, public.punto p, public.cajero c
           where n.id = k.negocio_id and p.id = k.punto_id and c.id = k.cajero_id);
end
$$;

revoke all on function public.telegram_vincular(text, bigint, text, bigint),
                       public.telegram_vincular_cajero(text, bigint, text, bigint) from public, anon, authenticated;
grant execute on function public.telegram_vincular(text, bigint, text, bigint),
                          public.telegram_vincular_cajero(text, bigint, text, bigint) to service_role;

-- ───────────── Estado del chat y cambio de negocio en el bot general ─────────────

create function public.telegram_estado_chat(p_chat bigint, p_negocio bigint default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  op record;
  v_negocios jsonb;
begin
  select * into op from private.telegram_operador(p_chat, p_negocio);
  if p_negocio is not null then
    v_negocios := case when op.negocio_id is not null then
      jsonb_build_array(jsonb_build_object('id', op.negocio_id, 'nombre', (select nombre from public.negocio where id = op.negocio_id)))
    else '[]'::jsonb end;
  else
    select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'nombre', n.nombre) order by n.id), '[]')
      into v_negocios
      from public.negocio n
     where private.telegram_conectado_en(p_chat, n.id);
  end if;
  if op.negocio_id is null then
    return jsonb_build_object('actual', null, 'negocios', v_negocios);
  end if;
  return jsonb_build_object(
    'actual', jsonb_build_object(
      'id', op.negocio_id,
      'nombre', (select nombre from public.negocio where id = op.negocio_id),
      'punto', (select nombre from public.punto where id = op.punto_id),
      'operador', op.nombre,
      'esJefe', op.es_jefe,
      'ejemplo', private.telegram_ejemplo_menu(op.negocio_id)
    ),
    'negocios', v_negocios
  );
end
$$;

create function public.telegram_elegir_negocio(p_chat bigint, p_negocio bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.telegram_conectado_en(p_chat, p_negocio) then
    return jsonb_build_object('error', 'No estás conectado a ese negocio.');
  end if;
  insert into private.telegram_activo (chat_id, negocio_id, actualizado_en)
  values (p_chat, p_negocio, now())
  on conflict (chat_id) do update set negocio_id = excluded.negocio_id, actualizado_en = now();
  return public.telegram_estado_chat(p_chat, null);
end
$$;

revoke all on function public.telegram_estado_chat(bigint, bigint),
                       public.telegram_elegir_negocio(bigint, bigint) from public, anon, authenticated;
grant execute on function public.telegram_estado_chat(bigint, bigint),
                          public.telegram_elegir_negocio(bigint, bigint) to service_role;

-- ───────────── Catálogo y borrador de ventas por audio/texto (por chat + negocio) ─────────────

drop function public.telegram_catalogo(bigint);
create function public.telegram_catalogo(p_chat bigint, p_negocio bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  op record;
begin
  select * into op from private.telegram_operador(p_chat, p_negocio);
  if op.negocio_id is null then
    return null;
  end if;
  begin
    perform private.pasar_limite('telegram-ia:' || p_chat, 40, interval '1 hour');
  exception when others then
    return jsonb_build_object('error', 'Llevas muchos mensajes en la última hora. Espera un rato o registra la venta en la app.');
  end;
  return jsonb_build_object(
    'negocioId', op.negocio_id,
    'negocio', (select nombre from public.negocio where id = op.negocio_id),
    'cajero', op.nombre,
    'punto', (select nombre from public.punto where id = op.punto_id),
    'pais', (select pais from public.negocio where id = op.negocio_id),
    'cuentas', (select cuentas from public.negocio where id = op.negocio_id),
    'ejemplo', private.telegram_ejemplo_menu(op.negocio_id),
    'negocios', case when p_negocio is null then
      coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'nombre', n.nombre) order by n.id)
                  from public.negocio n where private.telegram_conectado_en(p_chat, n.id)), '[]')
      else '[]'::jsonb end,
    'productos', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'categoria', categoria,
                                                               'precio', precio) order by categoria, nombre)
                             from public.producto where negocio_id = op.negocio_id and activo), '[]'));
end
$$;

drop function private.telegram_resumen(bigint);
create function private.telegram_resumen(p_chat bigint, p_negocio bigint)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'negocioId', n.id,
    'negocio', n.nombre,
    'punto', (select op.punto from (select (select nombre from public.punto where id = o.punto_id) as punto
                                     from private.telegram_operador(p_chat, n.id) o) op),
    'metodo', b.metodo,
    'cuenta', b.cuenta,
    'cuentas', n.cuentas,
    'pais', n.pais,
    'items', (select jsonb_agg(jsonb_build_object('nombre', pr.nombre, 'cantidad', (it ->> 'cantidad')::integer,
                                                  'precio', pr.precio) order by it_i)
                from jsonb_array_elements(b.items) with ordinality x(it, it_i)
                join public.producto pr on pr.id = (it ->> 'productoId')::bigint),
    'total', (select sum((it ->> 'cantidad')::integer * pr.precio)
                from jsonb_array_elements(b.items) it
                join public.producto pr on pr.id = (it ->> 'productoId')::bigint))
  from private.telegram_borrador b
  join public.negocio n on n.id = b.negocio_id
 where b.chat_id = p_chat and b.negocio_id = p_negocio
$$;
revoke all on function private.telegram_resumen(bigint, bigint) from public, anon, authenticated;

drop function public.telegram_borrador_guardar(bigint, jsonb, text, text);
create function public.telegram_borrador_guardar(p_chat bigint, p_items jsonb, p_metodo text,
                                                 p_cuenta text default null, p_negocio bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  op record;
  v_items jsonb;
  v_pago record;
begin
  select * into op from private.telegram_operador(p_chat, p_negocio);
  if op.negocio_id is null then
    return jsonb_build_object('error', 'Tu Telegram ya no está conectado a este negocio. Conéctalo otra vez desde la app.');
  end if;
  if jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('error', 'No entendí qué se vendió.');
  end if;
  select jsonb_agg(jsonb_build_object('productoId', pr.id, 'cantidad', q.cantidad) order by q.primero)
    into v_items
    from (select (it ->> 'productoId')::bigint as id, sum((it ->> 'cantidad')::integer) as cantidad, min(i) as primero
            from jsonb_array_elements(p_items) with ordinality x(it, i)
           where jsonb_typeof(it) = 'object'
             and coalesce(it ->> 'productoId', '') ~ '^[0-9]{1,18}$'
             and coalesce(it ->> 'cantidad', '') ~ '^[0-9]{1,2}$'
           group by 1) q
    join public.producto pr on pr.id = q.id and pr.negocio_id = op.negocio_id and pr.activo
   where q.cantidad between 1 and 99;
  if v_items is null then
    return jsonb_build_object(
      'error',
      'No encontré esos productos en el menú de ' || (select nombre from public.negocio where id = op.negocio_id)
        || '. Dilo otra vez con el nombre como sale en la caja (por ejemplo: ' || private.telegram_ejemplo_menu(op.negocio_id) || ').'
    );
  end if;
  if jsonb_array_length(v_items) > 30 then
    return jsonb_build_object('error', 'Son demasiados productos para una sola venta.');
  end if;
  select * into v_pago from private.telegram_pago(op.negocio_id, p_metodo, p_cuenta);
  insert into private.telegram_borrador (chat_id, negocio_id, items, metodo, cuenta)
  values (p_chat, op.negocio_id, v_items, v_pago.metodo, v_pago.cuenta)
  on conflict (chat_id, negocio_id) do update
    set items = excluded.items, metodo = excluded.metodo, cuenta = excluded.cuenta, creado_en = now();
  return private.telegram_resumen(p_chat, op.negocio_id);
end
$$;

drop function public.telegram_borrador_metodo(bigint, text, text);
create function public.telegram_borrador_metodo(p_chat bigint, p_metodo text, p_cuenta text default null,
                                                p_negocio bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  op record;
  v_pago record;
begin
  select * into op from private.telegram_operador(p_chat, p_negocio);
  if op.negocio_id is null then
    return jsonb_build_object('error', 'Tu Telegram ya no está conectado a este negocio. Conéctalo otra vez desde la app.');
  end if;
  if p_metodo not in ('efectivo', 'nequi', 'daviplata', 'transferencia', 'tarjeta_credito', 'tarjeta_debito', 'tarjeta', 'ninguno') then
    return jsonb_build_object('error', 'Ese medio de pago no existe.');
  end if;
  select * into v_pago from private.telegram_pago(op.negocio_id, nullif(p_metodo, 'ninguno'), p_cuenta);
  update private.telegram_borrador set metodo = v_pago.metodo, cuenta = v_pago.cuenta
   where chat_id = p_chat and negocio_id = op.negocio_id and creado_en > now() - interval '30 minutes';
  if not found then
    return jsonb_build_object('error', 'Esa venta ya venció o ya se registró. Manda el audio otra vez.');
  end if;
  return private.telegram_resumen(p_chat, op.negocio_id);
end
$$;

drop function public.telegram_borrador_cancelar(bigint);
create function public.telegram_borrador_cancelar(p_chat bigint, p_negocio bigint default null)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.telegram_borrador
   where chat_id = p_chat and negocio_id = coalesce(p_negocio, private.telegram_negocio_de(p_chat, null))
$$;

drop function public.telegram_borrador_registrar(bigint);
create function public.telegram_borrador_registrar(p_chat bigint, p_negocio bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  op record;
  b private.telegram_borrador;
  p public.pedido;
  v_cuentas jsonb;
begin
  select * into op from private.telegram_operador(p_chat, p_negocio);
  if op.negocio_id is null then
    return jsonb_build_object('error', 'Tu Telegram ya no está conectado a este negocio. Conéctalo otra vez desde la app.');
  end if;
  select * into b from private.telegram_borrador
   where chat_id = p_chat and negocio_id = op.negocio_id and creado_en > now() - interval '30 minutes'
   for update;
  if not found then
    return jsonb_build_object('error', 'Esa venta ya venció o ya se registró. Manda el audio otra vez.');
  end if;
  if b.metodo is null or b.metodo = 'tarjeta' then
    return jsonb_build_object('error', 'Falta elegir cómo pagó.');
  end if;
  v_cuentas := (select cuentas from public.negocio where id = op.negocio_id);
  if b.metodo = 'transferencia' and b.cuenta is null and jsonb_array_length(v_cuentas) > 0 then
    return jsonb_build_object('error', 'Falta elegir a qué cuenta llegó la transferencia.');
  end if;
  delete from private.telegram_borrador where chat_id = p_chat and negocio_id = op.negocio_id;
  begin
    p := private.venta(op.negocio_id, op.punto_id, b.items, b.metodo::public.metodo_pago, null, op.cajero_id, b.cuenta);
  exception when others then
    return jsonb_build_object('error', sqlerrm);
  end;
  return jsonb_build_object(
    'negocio', (select nombre from public.negocio where id = op.negocio_id),
    'punto', (select nombre from public.punto where id = op.punto_id),
    'numero', p.numero, 'total', p.total, 'metodo', p.metodo, 'cuenta', p.cuenta,
    'codigo', p.codigo, 'pais', (select pais from public.negocio where id = op.negocio_id)
  );
end
$$;

revoke all on function public.telegram_catalogo(bigint, bigint),
                       public.telegram_borrador_guardar(bigint, jsonb, text, text, bigint),
                       public.telegram_borrador_metodo(bigint, text, text, bigint),
                       public.telegram_borrador_cancelar(bigint, bigint),
                       public.telegram_borrador_registrar(bigint, bigint) from public, anon, authenticated;
grant execute on function public.telegram_catalogo(bigint, bigint),
                          public.telegram_borrador_guardar(bigint, jsonb, text, text, bigint),
                          public.telegram_borrador_metodo(bigint, text, text, bigint),
                          public.telegram_borrador_cancelar(bigint, bigint),
                          public.telegram_borrador_registrar(bigint, bigint) to service_role;

-- ───────────── Avisos salientes: incluyen bot_token propio del negocio (si tiene) ─────────────

create or replace function public.telegram_solicitud(p_id bigint, p_avisar boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.solicitud;
begin
  if p_avisar then
    update public.solicitud set avisada_en = now()
     where id = p_id and estado = 'pendiente' and avisada_en is null
    returning * into s;
  else
    select * into s from public.solicitud where id = p_id;
  end if;
  if not found then
    return null;
  end if;
  return (select jsonb_build_object(
    'id', s.id,
    'estado', s.estado,
    'origen', s.origen,
    'nota', s.nota,
    'negocio', n.nombre,
    'slug', n.slug,
    'punto', p.nombre,
    'bot_token', private.telegram_token(s.negocio_id),
    'cajero', (select c.nombre from public.cajero c where c.id = s.cajero_id),
    'chats', coalesce((select jsonb_agg(t.chat_id) from private.telegram_chat t where t.negocio_id = s.negocio_id and private.usuario_opera(t.usuario_id, t.negocio_id)), '[]'),
    'items', (select jsonb_agg(jsonb_build_object(
                'nombre', i.nombre, 'unidad', i.unidad, 'cantidad', (it ->> 'cantidad')::numeric,
                'hay', coalesce(st.cantidad, 0)) order by i.nombre)
                from jsonb_array_elements(s.items) it
                join public.insumo i on i.id = (it ->> 'insumoId')::bigint
                left join public.stock st on st.insumo_id = i.id and st.punto_id = s.punto_id))
  from public.negocio n, public.punto p
  where n.id = s.negocio_id and p.id = s.punto_id);
end
$$;

create or replace function public.telegram_avisos()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
begin
  with negocios_hora as (
    select n.id, (now() at time zone n.zona)::date as hoy
      from public.negocio n
     where n.estado <> 'suspendido' and extract(hour from now() at time zone n.zona) = 8
  ), bajos as (
    select p.negocio_id, p.id as punto_id, p.nombre as punto, i.nombre, i.unidad, nh.hoy,
           coalesce(st.cantidad, 0) as hay, i.stock_minimo as minimo,
           private.cantidad_pedir(coalesce(st.cantidad, 0), i.stock_minimo, i.unidad) as pedir
      from public.punto p
      join negocios_hora nh on nh.id = p.negocio_id
      join public.insumo i on i.negocio_id = p.negocio_id
      left join public.stock st on st.insumo_id = i.id and st.punto_id = p.id
     where p.activo and i.stock_minimo > 0 and coalesce(st.cantidad, 0) <= i.stock_minimo
       and exists (select 1 from private.telegram_chat t where t.negocio_id = p.negocio_id and private.usuario_opera(t.usuario_id, t.negocio_id))
       and not exists (select 1 from private.telegram_aviso a where a.punto_id = p.id and a.dia = nh.hoy)
  ), marcados as (
    insert into private.telegram_aviso (punto_id, dia)
    select distinct punto_id, hoy from bajos
    returning punto_id
  )
  select jsonb_agg(jsonb_build_object(
           'negocio_id', b.negocio_id, 'punto_id', b.punto_id, 'punto', b.punto,
           'negocio', (select nombre from public.negocio where id = b.negocio_id),
           'bot_token', private.telegram_token(b.negocio_id),
           'chats', (select jsonb_agg(t.chat_id) from private.telegram_chat t where t.negocio_id = b.negocio_id and private.usuario_opera(t.usuario_id, t.negocio_id)),
           'items', b.items))
    into r
    from (select negocio_id, punto_id, punto,
                 jsonb_agg(jsonb_build_object('nombre', nombre, 'unidad', unidad, 'hay', hay, 'minimo', minimo,
                                              'cantidad', pedir) order by nombre) as items
            from bajos
           where punto_id in (select punto_id from marcados)
           group by negocio_id, punto_id, punto) b;
  return coalesce(r, '[]');
end
$$;

create or replace function public.telegram_anulada(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.pedido;
  v_chats jsonb;
  v_zona text;
  v_hoy timestamptz;
begin
  select * into p from public.pedido where id = p_id and estado = 'anulado';
  if not found then
    return null;
  end if;
  v_chats := private.telegram_chats(p.negocio_id);
  if v_chats = '[]'::jsonb or not private.telegram_marcar('anulada:' || p_id) then
    return null;
  end if;
  v_zona := private.zona_de(p.negocio_id);
  v_hoy := ((now() at time zone v_zona)::date + time '00:00') at time zone v_zona;
  return jsonb_build_object(
    'negocio', (select nombre from public.negocio where id = p.negocio_id),
    'bot_token', private.telegram_token(p.negocio_id),
    'pais', (select pais from public.negocio where id = p.negocio_id), 'zona', v_zona,
    'punto', (select nombre from public.punto where id = p.punto_id),
    'numero', p.numero, 'total', p.total, 'metodo', p.metodo, 'cuenta', p.cuenta,
    'fecha', p.fecha, 'anulado_en', p.anulado_en,
    'vendio', (select nombre from public.cajero where id = p.cajero_id),
    'anulo', (select nombre from public.cajero where id = p.anulado_por),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('nombre', i ->> 'nombre', 'cantidad', (i ->> 'cantidad')::numeric)), '[]')
                from jsonb_array_elements(p.items) i),
    'anuladas_hoy', (select count(*) from public.pedido q where q.punto_id = p.punto_id and q.anulado_en >= v_hoy),
    'chats', v_chats);
end
$$;

create or replace function public.telegram_cierre(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.cierre;
  v_chats jsonb;
begin
  select * into c from public.cierre where id = p_id;
  if not found then
    return null;
  end if;
  v_chats := private.telegram_chats(c.negocio_id);
  if v_chats = '[]'::jsonb or not private.telegram_marcar('cierre:' || p_id) then
    return null;
  end if;
  return jsonb_build_object(
    'negocio', (select nombre from public.negocio where id = c.negocio_id),
    'bot_token', private.telegram_token(c.negocio_id),
    'pais', (select pais from public.negocio where id = c.negocio_id), 'zona', private.zona_de(c.negocio_id),
    'punto', (select nombre from public.punto where id = c.punto_id),
    'hecho_por', case when c.cajero_id is null then 'El dueño (web)' else c.hecho_por end,
    'desde', c.desde, 'hasta', c.hasta,
    'ventas', c.ventas, 'total', c.total, 'por_metodo', c.por_metodo,
    'esperado', c.efectivo_esperado, 'contado', c.efectivo_contado, 'diferencia', c.diferencia,
    'anuladas', c.anuladas, 'anulado_total', c.anulado_total, 'nota', c.nota,
    'chats', v_chats);
end
$$;

create or replace function public.telegram_resumen_diario()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m record;
  v_dia date;
  v_ini timestamptz;
  v_fin timestamptz;
  r jsonb := '[]';
begin
  delete from private.telegram_enviado where en < now() - interval '60 days';

  for m in
    select n.id, n.nombre, n.pais, n.zona, private.telegram_chats(n.id) as chats, private.telegram_token(n.id) as bot_token
      from public.negocio n
     where n.estado <> 'suspendido'
       and extract(hour from now() at time zone n.zona) = 7
     order by n.id
  loop
    continue when m.chats = '[]'::jsonb;
    v_dia := (now() at time zone m.zona)::date - 1;
    v_ini := (v_dia + time '06:00') at time zone m.zona;
    v_fin := v_ini + interval '1 day';
    continue when not exists (select 1 from public.pedido p where p.negocio_id = m.id
                                and ((p.fecha >= v_ini and p.fecha < v_fin and p.estado <> 'anulado')
                                     or (p.anulado_en >= v_ini and p.anulado_en < v_fin)));
    continue when not private.telegram_marcar('resumen:' || m.id || ':' || v_dia);

    r := r || jsonb_build_array((
      with v as (
        select p.punto_id, p.metodo, p.cuenta, p.total, p.items
          from public.pedido p
         where p.negocio_id = m.id and p.fecha >= v_ini and p.fecha < v_fin and p.estado <> 'anulado'
      ), a as (
        select p.total from public.pedido p
         where p.negocio_id = m.id and p.anulado_en >= v_ini and p.anulado_en < v_fin
      )
      select jsonb_build_object(
        'negocio', m.nombre, 'bot_token', m.bot_token, 'chats', m.chats, 'dia', v_dia, 'pais', m.pais, 'zona', m.zona,
        'ventas', (select count(*) from v),
        'total', (select coalesce(sum(v.total), 0) from v),
        'semana_pasada', (select sum(p.total) from public.pedido p
                           where p.negocio_id = m.id and p.estado <> 'anulado'
                             and p.fecha >= v_ini - interval '7 days' and p.fecha < v_fin - interval '7 days'),
        'puntos', (select coalesce(jsonb_agg(jsonb_build_object('punto', pt.nombre, 'ventas', q.n, 'total', q.t) order by q.t desc), '[]')
                     from (select v.punto_id, count(*) as n, sum(v.total) as t from v group by v.punto_id) q
                     join public.punto pt on pt.id = q.punto_id),
        'metodos', (select coalesce(jsonb_object_agg(x.k, x.t), '{}')
                      from (select case
                                     when v.metodo in ('nequi', 'daviplata') then 'transferencia:' || initcap(v.metodo::text)
                                     when v.metodo = 'transferencia' and v.cuenta is not null then 'transferencia:' || v.cuenta
                                     else v.metodo::text end as k,
                                   sum(v.total) as t
                              from v group by 1) x),
        'estrella', (select jsonb_build_object('nombre', i ->> 'nombre', 'cantidad', sum((i ->> 'cantidad')::numeric))
                       from v, jsonb_array_elements(v.items) i
                      group by i ->> 'nombre'
                      order by sum((i ->> 'cantidad')::numeric) desc, i ->> 'nombre'
                      limit 1),
        'anuladas', (select count(*) from a),
        'anulado_total', (select coalesce(sum(a.total), 0) from a),
        'cierres', (select coalesce(jsonb_agg(jsonb_build_object('punto', pt.nombre, 'diferencia', c.diferencia) order by c.hasta), '[]')
                      from public.cierre c join public.punto pt on pt.id = c.punto_id
                     where c.negocio_id = m.id and c.hasta >= v_ini and c.hasta < v_fin),
        'sin_cierre', (select coalesce(jsonb_agg(distinct pt.nombre), '[]')
                         from v join public.punto pt on pt.id = v.punto_id
                        where not exists (select 1 from public.cierre c
                                           where c.punto_id = v.punto_id and c.hasta >= v_ini and c.hasta < v_fin))
      )
    ));
  end loop;
  return r;
end
$$;
