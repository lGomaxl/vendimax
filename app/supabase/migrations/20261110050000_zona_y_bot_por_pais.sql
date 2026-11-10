-- Zona horaria del negocio y bot de Telegram por país (2026-11-10). Va después de 20261110040000_pais_y_cuentas.
-- 1. negocio.zona: el día de la caja, el resumen de las 7 a. m. y los avisos de las 8 a. m. salen a la hora local de
--    cada negocio (Bogotá, CDMX, Cancún…). Los cron pasan a correr cada hora y cada negocio se atiende a su hora.
-- 2. Ventas por audio: Efectivo / Tarjeta / Transferencia a una cuenta del negocio (igual que la caja), con la moneda
--    y las palabras de cada país. Nequi o DaviPlata dichos en el audio se vuelven "Transferencia · Nequi".

-- ───────────── Zona horaria ─────────────

create function private.zona_valida(z text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select z in ('America/Bogota', 'America/Mexico_City', 'America/Monterrey', 'America/Merida', 'America/Cancun',
               'America/Chihuahua', 'America/Mazatlan', 'America/Hermosillo', 'America/Tijuana')
$$;

alter table public.negocio
  add column zona text not null default 'America/Bogota' constraint negocio_zona_valida check (private.zona_valida(zona));
comment on column public.negocio.zona is 'Zona horaria del negocio: día de la caja, resumen y avisos del bot.';
update public.negocio set zona = 'America/Mexico_City' where pais = 'MX';
grant select (zona) on public.negocio to authenticated;

-- Al crear un negocio de México (o pasarlo a México) sin zona propia, queda en la hora del centro; a Colombia, Bogotá
create function private.zona_por_pais()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.pais is distinct from old.pais then
    if new.pais = 'MX' and new.zona = 'America/Bogota' then
      new.zona := 'America/Mexico_City';
    elsif new.pais = 'CO' then
      new.zona := 'America/Bogota';
    end if;
  end if;
  return new;
end
$$;
create trigger negocio_zona_por_pais before insert or update of pais on public.negocio
  for each row execute function private.zona_por_pais();

create function private.zona_de(p_negocio bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select zona from public.negocio where id = p_negocio), 'America/Bogota')
$$;
revoke all on function private.zona_de(bigint) from public, anon;

-- La caja del celular ve las ventas "de hoy" según la hora de su negocio
create or replace function private.inicio_dia()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select date_trunc('day', now() at time zone z) at time zone z
    from (select private.zona_de(private.caja_negocio()) as z) x;
$$;

-- ───────────── Avisos de poco inventario: 8 a. m. hora del negocio ─────────────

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

-- ───────────── Resumen del día: 7 a. m. hora del negocio ─────────────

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
    select n.id, n.nombre, n.pais, n.zona, private.telegram_chats(n.id) as chats
      from public.negocio n
     where n.estado <> 'suspendido'
       and extract(hour from now() at time zone n.zona) = 7
     order by n.id
  loop
    continue when m.chats = '[]'::jsonb;
    -- Día de operación de ayer: de 6 a. m. a 6 a. m., hora del negocio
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
        'negocio', m.nombre, 'chats', m.chats, 'dia', v_dia, 'pais', m.pais, 'zona', m.zona,
        'ventas', (select count(*) from v),
        'total', (select coalesce(sum(v.total), 0) from v),
        -- Mismo día de la semana anterior, para comparar
        'semana_pasada', (select sum(p.total) from public.pedido p
                           where p.negocio_id = m.id and p.estado <> 'anulado'
                             and p.fecha >= v_ini - interval '7 days' and p.fecha < v_fin - interval '7 days'),
        'puntos', (select coalesce(jsonb_agg(jsonb_build_object('punto', pt.nombre, 'ventas', q.n, 'total', q.t) order by q.t desc), '[]')
                     from (select v.punto_id, count(*) as n, sum(v.total) as t from v group by v.punto_id) q
                     join public.punto pt on pt.id = q.punto_id),
        -- Transferencias por cuenta: "transferencia:Nequi"; Nequi y DaviPlata viejos se juntan con su cuenta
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
        -- Puntos que vendieron y no cerraron caja en ese día de operación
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

-- Los cron pasan a cada hora; cada negocio recibe su resumen a las 7 y sus avisos a las 8 de su hora
select cron.alter_job((select jobid from cron.job where jobname = 'telegram-resumen'), schedule := '0 * * * *');
select cron.alter_job((select jobid from cron.job where jobname = 'telegram-avisos'), schedule := '0 * * * *');

-- ───────────── Cierre y venta anulada: con país y zona para la hora y la moneda ─────────────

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
    'pais', (select pais from public.negocio where id = c.negocio_id), 'zona', private.zona_de(c.negocio_id),
    'punto', (select nombre from public.punto where id = c.punto_id),
    -- Si lo cerró el dueño desde la web, hecho_por es su correo: no se manda por Telegram
    'hecho_por', case when c.cajero_id is null then 'El dueño (web)' else c.hecho_por end,
    'desde', c.desde, 'hasta', c.hasta,
    'ventas', c.ventas, 'total', c.total, 'por_metodo', c.por_metodo,
    'esperado', c.efectivo_esperado, 'contado', c.efectivo_contado, 'diferencia', c.diferencia,
    'anuladas', c.anuladas, 'anulado_total', c.anulado_total, 'nota', c.nota,
    'chats', v_chats);
end
$$;

-- ───────────── Ventas por audio: cuenta de la transferencia ─────────────

alter table private.telegram_borrador add column cuenta text;

-- Menú + país y cuentas del negocio (para hablarle a Gemini en el idioma del país y ofrecer las cuentas)
create or replace function public.telegram_catalogo(p_chat bigint)
returns jsonb
language plpgsql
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
    'pais', (select pais from public.negocio where id = t.negocio_id),
    'cuentas', (select cuentas from public.negocio where id = t.negocio_id),
    'productos', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'categoria', categoria,
                                                               'precio', precio) order by categoria, nombre)
                             from public.producto where negocio_id = t.negocio_id and activo), '[]'));
end
$$;

-- Lo que muestra el bot: también la cuenta elegida, las cuentas para escoger y el país (moneda)
create or replace function private.telegram_resumen(p_chat bigint)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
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
  join private.telegram_cajero tc on tc.chat_id = b.chat_id
  join public.negocio n on n.id = tc.negocio_id
  where b.chat_id = p_chat
$$;

-- Nequi o DaviPlata (dichos en el audio o de una versión vieja del bot) = transferencia a esa cuenta, si existe
create function private.telegram_pago(p_negocio bigint, p_metodo text, p_cuenta text)
returns table (metodo text, cuenta text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_cuentas jsonb := (select cuentas from public.negocio where id = p_negocio);
  v_cuenta text := nullif(trim(coalesce(p_cuenta, '')), '');
begin
  if p_metodo in ('nequi', 'daviplata') then
    select c into v_cuenta from jsonb_array_elements_text(v_cuentas) c where lower(c) = p_metodo limit 1;
    if v_cuenta is null then
      -- Sin esa cuenta registrada se guarda como antes (Nequi / DaviPlata)
      return query select p_metodo, null::text;
      return;
    end if;
    return query select 'transferencia'::text, v_cuenta;
    return;
  end if;
  if p_metodo is distinct from 'transferencia' then
    v_cuenta := null;
  elsif v_cuenta is not null and not exists (select 1 from jsonb_array_elements_text(v_cuentas) c where c = v_cuenta) then
    v_cuenta := null;
  end if;
  return query select case when p_metodo in ('efectivo', 'transferencia', 'tarjeta_credito', 'tarjeta_debito', 'tarjeta')
                           then p_metodo end, v_cuenta;
end
$$;
revoke all on function private.telegram_pago(bigint, text, text) from public, anon, authenticated;

drop function public.telegram_borrador_guardar(bigint, jsonb, text);
create function public.telegram_borrador_guardar(p_chat bigint, p_items jsonb, p_metodo text, p_cuenta text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t private.telegram_cajero := private.telegram_cajero_valido(p_chat);
  v_items jsonb;
  v_pago record;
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
  select * into v_pago from private.telegram_pago(t.negocio_id, p_metodo, p_cuenta);
  insert into private.telegram_borrador (chat_id, items, metodo, cuenta)
  values (p_chat, v_items, v_pago.metodo, v_pago.cuenta)
  on conflict (chat_id) do update set items = excluded.items, metodo = excluded.metodo, cuenta = excluded.cuenta, creado_en = now();
  return private.telegram_resumen(p_chat);
end
$$;
revoke all on function public.telegram_borrador_guardar(bigint, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.telegram_borrador_guardar(bigint, jsonb, text, text) to service_role;

drop function public.telegram_borrador_metodo(bigint, text);
create function public.telegram_borrador_metodo(p_chat bigint, p_metodo text, p_cuenta text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t private.telegram_cajero := private.telegram_cajero_valido(p_chat);
  v_pago record;
begin
  if t.chat_id is null then
    return jsonb_build_object('error', 'Tu Telegram ya no está conectado a una caja. Conéctalo otra vez desde la app.');
  end if;
  -- 'ninguno' = volver a elegir
  if p_metodo not in ('efectivo', 'nequi', 'daviplata', 'transferencia', 'tarjeta_credito', 'tarjeta_debito', 'tarjeta', 'ninguno') then
    return jsonb_build_object('error', 'Ese medio de pago no existe.');
  end if;
  select * into v_pago from private.telegram_pago(t.negocio_id, nullif(p_metodo, 'ninguno'), p_cuenta);
  update private.telegram_borrador set metodo = v_pago.metodo, cuenta = v_pago.cuenta
   where chat_id = p_chat and creado_en > now() - interval '30 minutes';
  if not found then
    return jsonb_build_object('error', 'Esa venta ya venció o ya se registró. Manda el audio otra vez.');
  end if;
  return private.telegram_resumen(p_chat);
end
$$;
revoke all on function public.telegram_borrador_metodo(bigint, text, text) from public, anon, authenticated;
grant execute on function public.telegram_borrador_metodo(bigint, text, text) to service_role;

create or replace function public.telegram_borrador_registrar(p_chat bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t private.telegram_cajero := private.telegram_cajero_valido(p_chat);
  b private.telegram_borrador;
  p public.pedido;
  v_cuentas jsonb;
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
  v_cuentas := (select cuentas from public.negocio where id = t.negocio_id);
  if b.metodo = 'transferencia' and b.cuenta is null and jsonb_array_length(v_cuentas) > 0 then
    return jsonb_build_object('error', 'Falta elegir a qué cuenta llegó la transferencia.');
  end if;
  delete from private.telegram_borrador where chat_id = p_chat;
  begin
    p := private.venta(t.negocio_id, t.punto_id, b.items, b.metodo::public.metodo_pago, null, t.cajero_id, b.cuenta);
  exception when others then
    return jsonb_build_object('error', sqlerrm);
  end;
  return jsonb_build_object('numero', p.numero, 'total', p.total, 'metodo', p.metodo, 'cuenta', p.cuenta,
                            'codigo', p.codigo, 'pais', (select pais from public.negocio where id = t.negocio_id));
end
$$;
