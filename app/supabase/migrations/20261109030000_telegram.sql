-- Bot de Telegram para el jefe (2026-11-09). Lo atiende la Edge Function `telegram` (supabase/functions/telegram).
--  · Conectar: en Configuración el jefe pide un código (crear_codigo_telegram) y abre t.me/<bot>?start=<código>;
--    el bot lo canjea (telegram_vincular) y guarda su chat para ese negocio.
--  · Cada solicitud nueva de un cajero llega a los chats del negocio con Aprobar / Rechazar (trigger → pg_net).
--  · Cada mañana (pg_cron, 8 a. m. Bogotá) avisa los insumos en su mínimo, con "Sí, crear pedido".
--  · Los botones llaman telegram_accion / telegram_crear_desde_aviso, que actúan COMO el usuario que conectó ese
--    chat (mismas reglas que en la app: si ya no es miembro o admin, no puede).
-- Las funciones telegram_* solo las puede ejecutar service_role (la Edge Function), nunca la app ni anónimos.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

create table private.telegram_chat (
  chat_id bigint not null,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  usuario_id uuid not null references auth.users (id) on delete cascade,
  nombre text not null default '',
  creado_en timestamptz not null default now(),
  primary key (chat_id, negocio_id)
);
create index telegram_chat_negocio_idx on private.telegram_chat (negocio_id);

create table private.telegram_codigo (
  codigo text primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  usuario_id uuid not null references auth.users (id) on delete cascade,
  vence timestamptz not null
);

-- Un aviso de poco stock por punto y por día
create table private.telegram_aviso (
  punto_id bigint not null references public.punto (id) on delete cascade,
  dia date not null,
  primary key (punto_id, dia)
);
revoke all on private.telegram_chat, private.telegram_codigo, private.telegram_aviso from public, anon, authenticated;

alter table public.solicitud add column avisada_en timestamptz;

-- ───────────── Desde la app (jefe con sesión) ─────────────

create function public.crear_codigo_telegram(p_negocio bigint)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c text := encode(extensions.gen_random_bytes(9), 'hex');
begin
  if p_negocio not in (select private.negocios_operables()) then
    raise exception 'Sin permiso';
  end if;
  delete from private.telegram_codigo where vence < now() or (negocio_id = p_negocio and usuario_id = (select auth.uid()));
  insert into private.telegram_codigo values (c, p_negocio, (select auth.uid()), now() + interval '15 minutes');
  return c;
end
$$;

create function public.telegram_conectados(p_negocio bigint)
returns table (chat_id bigint, nombre text, creado_en timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select t.chat_id, t.nombre, t.creado_en from private.telegram_chat t
   where t.negocio_id = p_negocio and p_negocio in (select private.negocios_operables())
   order by t.creado_en
$$;

create function public.desconectar_telegram(p_negocio bigint, p_chat bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.telegram_chat
   where negocio_id = p_negocio and chat_id = p_chat and p_negocio in (select private.negocios_operables())
$$;

revoke execute on function public.crear_codigo_telegram(bigint), public.telegram_conectados(bigint),
                         public.desconectar_telegram(bigint, bigint) from public, anon;
grant execute on function public.crear_codigo_telegram(bigint), public.telegram_conectados(bigint),
                        public.desconectar_telegram(bigint, bigint) to authenticated;

-- ───────────── Solo la Edge Function (service_role) ─────────────

create function public.telegram_vincular(p_codigo text, p_chat bigint, p_nombre text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  k private.telegram_codigo;
begin
  delete from private.telegram_codigo where codigo = p_codigo and vence > now() returning * into k;
  if not found then
    return null;
  end if;
  if (select count(*) from private.telegram_chat where negocio_id = k.negocio_id) >= 10 then
    return null;
  end if;
  insert into private.telegram_chat (chat_id, negocio_id, usuario_id, nombre)
  values (p_chat, k.negocio_id, k.usuario_id, left(coalesce(p_nombre, ''), 60))
  on conflict (chat_id, negocio_id) do update set usuario_id = excluded.usuario_id, nombre = excluded.nombre;
  return (select nombre from public.negocio where id = k.negocio_id);
end
$$;

-- Todo lo que el bot necesita para escribir el mensaje de una solicitud.
-- p_avisar: solo la devuelve si está pendiente y no se ha avisado (y la marca), para no repetir el aviso.
create function public.telegram_solicitud(p_id bigint, p_avisar boolean default false)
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
    'cajero', (select c.nombre from public.cajero c where c.id = s.cajero_id),
    'chats', coalesce((select jsonb_agg(t.chat_id) from private.telegram_chat t where t.negocio_id = s.negocio_id), '[]'),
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

-- Actúa como el usuario que conectó ese chat: las funciones de siempre revisan que pueda (negocios_operables).
create function private.telegram_como(p_chat bigint, p_negocio bigint)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  u uuid;
begin
  select usuario_id into u from private.telegram_chat where chat_id = p_chat and negocio_id = p_negocio;
  if u is null then
    return false;
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true);
  return true;
end
$$;
revoke execute on function private.telegram_como(bigint, bigint) from public, anon, authenticated;

-- p_accion: aprobar | rechazar | llego (llegó todo lo pedido, sin valor). Devuelve {ok, error?, solicitud}
create function public.telegram_accion(p_chat bigint, p_id bigint, p_accion text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.solicitud;
begin
  select * into s from public.solicitud where id = p_id;
  if not found or not private.telegram_como(p_chat, s.negocio_id) then
    return jsonb_build_object('ok', false, 'error', 'No tienes permiso sobre esa solicitud.');
  end if;
  begin
    if p_accion in ('aprobar', 'rechazar') then
      perform public.responder_solicitud(p_id, p_accion = 'aprobar');
    elsif p_accion = 'llego' then
      perform public.confirmar_compra(p_id,
        (select jsonb_agg(jsonb_build_object('insumoId', (it ->> 'insumoId')::bigint,
                                             'cantidad', (it ->> 'cantidad')::numeric, 'valor', 0))
           from jsonb_array_elements(s.items) it));
    else
      return jsonb_build_object('ok', false, 'error', 'Acción desconocida.');
    end if;
  exception when others then
    return jsonb_build_object('ok', false, 'error', sqlerrm, 'solicitud', public.telegram_solicitud(p_id));
  end;
  return jsonb_build_object('ok', true, 'solicitud', public.telegram_solicitud(p_id));
end
$$;

-- Cuánto pedir: llegar al doble del mínimo, redondeado (unidades enteras; de a 100, o de a 500 desde 1.000)
create function private.cantidad_pedir(p_hay numeric, p_minimo numeric, p_unidad public.unidad)
returns numeric
language sql immutable set search_path = '' as $$
  select case
    when q <= 0 then 0
    when p_unidad = 'unidad' then ceil(q)
    when q >= 1000 then ceil(q / 500) * 500
    else ceil(q / 100) * 100
  end
  from (select 2 * p_minimo - greatest(p_hay, 0) as q) x
$$;

-- Insumos en su mínimo (o menos) de cada punto activo, solo negocios con Telegram conectado.
-- Marca el punto como avisado hoy: llamarla otra vez el mismo día no repite el aviso.
create function public.telegram_avisos()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hoy date := (now() at time zone 'America/Bogota')::date;
  r jsonb;
begin
  with bajos as (
    select p.negocio_id, p.id as punto_id, p.nombre as punto, i.nombre, i.unidad,
           coalesce(st.cantidad, 0) as hay, i.stock_minimo as minimo,
           private.cantidad_pedir(coalesce(st.cantidad, 0), i.stock_minimo, i.unidad) as pedir
      from public.punto p
      join public.insumo i on i.negocio_id = p.negocio_id
      left join public.stock st on st.insumo_id = i.id and st.punto_id = p.id
     where p.activo and i.stock_minimo > 0 and coalesce(st.cantidad, 0) <= i.stock_minimo
       and exists (select 1 from private.telegram_chat t where t.negocio_id = p.negocio_id)
       and not exists (select 1 from private.telegram_aviso a where a.punto_id = p.id and a.dia = hoy)
  ), marcados as (
    insert into private.telegram_aviso (punto_id, dia)
    select distinct punto_id, hoy from bajos
    returning punto_id
  )
  select jsonb_agg(jsonb_build_object(
           'negocio_id', b.negocio_id, 'punto_id', b.punto_id, 'punto', b.punto,
           'negocio', (select nombre from public.negocio where id = b.negocio_id),
           'chats', (select jsonb_agg(t.chat_id) from private.telegram_chat t where t.negocio_id = b.negocio_id),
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

-- "Sí, crear pedido" en el aviso: solicitud ya aprobada (la crea el jefe) con lo que está en el mínimo hoy
create function public.telegram_crear_desde_aviso(p_chat bigint, p_punto bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_negocio bigint;
  v_items jsonb;
  v_id bigint;
begin
  select negocio_id into v_negocio from public.punto where id = p_punto and activo;
  if v_negocio is null or not private.telegram_como(p_chat, v_negocio)
     or v_negocio not in (select private.negocios_operables()) then
    return jsonb_build_object('ok', false, 'error', 'No tienes permiso sobre ese punto.');
  end if;
  select jsonb_agg(jsonb_build_object('insumoId', i.id,
                                      'cantidad', private.cantidad_pedir(coalesce(st.cantidad, 0), i.stock_minimo, i.unidad)))
    into v_items
    from public.insumo i
    left join public.stock st on st.insumo_id = i.id and st.punto_id = p_punto
   where i.negocio_id = v_negocio and i.stock_minimo > 0 and coalesce(st.cantidad, 0) <= i.stock_minimo
     and private.cantidad_pedir(coalesce(st.cantidad, 0), i.stock_minimo, i.unidad) > 0;
  if v_items is null then
    return jsonb_build_object('ok', false, 'error', 'Ya no hay nada en el mínimo en ese punto.');
  end if;
  insert into public.solicitud (negocio_id, punto_id, origen, estado, items, respondida_en, respondida_por, avisada_en)
  values (v_negocio, p_punto, 'aviso', 'aprobada', v_items, now(), (select auth.uid())::text, now())
  returning id into v_id;
  return jsonb_build_object('ok', true, 'solicitud', public.telegram_solicitud(v_id));
end
$$;

revoke execute on function public.telegram_vincular(text, bigint, text), public.telegram_solicitud(bigint, boolean),
                         public.telegram_accion(bigint, bigint, text), public.telegram_avisos(),
                         public.telegram_crear_desde_aviso(bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.telegram_vincular(text, bigint, text), public.telegram_solicitud(bigint, boolean),
                        public.telegram_accion(bigint, bigint, text), public.telegram_avisos(),
                        public.telegram_crear_desde_aviso(bigint, bigint)
  to service_role;

-- ───────────── Disparadores: solicitud nueva y aviso de cada mañana ─────────────

create function private.telegram_llamar(p_cuerpo jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := 'https://gkrphmtkaavjyimfzvbd.supabase.co/functions/v1/telegram',
    body := p_cuerpo,
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 5000
  );
$$;
revoke execute on function private.telegram_llamar(jsonb) from public, anon, authenticated;

create function private.solicitud_avisar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.origen = 'caja' and exists (select 1 from private.telegram_chat where negocio_id = new.negocio_id) then
    perform private.telegram_llamar(jsonb_build_object('tipo', 'solicitud', 'id', new.id));
  end if;
  return null;
end
$$;
revoke execute on function private.solicitud_avisar() from public, anon, authenticated;

create trigger solicitud_avisar
  after insert on public.solicitud
  for each row execute function private.solicitud_avisar();

-- 13:00 UTC = 8:00 a. m. en Colombia
select cron.schedule('telegram-avisos', '0 13 * * *', $$select private.telegram_llamar('{"tipo": "avisos"}')$$);
