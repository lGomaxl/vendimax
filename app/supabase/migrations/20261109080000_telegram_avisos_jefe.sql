-- Avisos al jefe por Telegram (2026-11-09):
--  · Cierre de caja: apenas se guarda un cierre, llega con lo vendido, el efectivo esperado vs. contado y si cuadró.
--  · Venta anulada: cada anulación, con quién la vendió, quién la anuló y cuánto después.
--  · Resumen del día: cada mañana (pg_cron, 7 a. m. Bogotá) el día de operación de ayer (6 a. m. a 6 a. m., para que
--    entren las noches que pasan de medianoche), por punto, pagos, producto estrella, anuladas y cierres.
-- Igual que los otros avisos: la base llama al bot (trigger/cron → pg_net con el secreto interno) y el bot le pide los
-- datos a una función que solo ejecuta service_role. Cada aviso se marca en private.telegram_enviado: nunca llega dos veces.
-- Solo se avisa a los chats cuyo usuario hoy opera el negocio (private.usuario_opera).

create table private.telegram_enviado (
  clave text primary key,
  en timestamptz not null default now()
);
revoke all on private.telegram_enviado from public, anon, authenticated;

-- Chats de los jefes que hoy pueden operar el negocio
create function private.telegram_chats(p_negocio bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(t.chat_id order by t.chat_id), '[]')
    from private.telegram_chat t
   where t.negocio_id = p_negocio and private.usuario_opera(t.usuario_id, t.negocio_id)
$$;
revoke execute on function private.telegram_chats(bigint) from public, anon, authenticated;

-- true la primera vez que se marca una clave; false si ese aviso ya salió
create function private.telegram_marcar(p_clave text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.telegram_enviado (clave) values (p_clave) on conflict do nothing;
  return found;
end
$$;
revoke execute on function private.telegram_marcar(text) from public, anon, authenticated;

-- ───────────── Cierre de caja ─────────────

create function public.telegram_cierre(p_id bigint)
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
revoke execute on function public.telegram_cierre(bigint) from public, anon, authenticated;
grant execute on function public.telegram_cierre(bigint) to service_role;

create function private.cierre_avisar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.telegram_chats(new.negocio_id) <> '[]'::jsonb then
    perform private.telegram_llamar(jsonb_build_object('tipo', 'cierre', 'id', new.id));
  end if;
  return null;
end
$$;
revoke execute on function private.cierre_avisar() from public, anon, authenticated;

create trigger cierre_avisar
  after insert on public.cierre
  for each row execute function private.cierre_avisar();

-- ───────────── Venta anulada ─────────────

create function public.telegram_anulada(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.pedido;
  v_chats jsonb;
  v_hoy timestamptz := ((now() at time zone 'America/Bogota')::date + time '00:00') at time zone 'America/Bogota';
begin
  select * into p from public.pedido where id = p_id and estado = 'anulado';
  if not found then
    return null;
  end if;
  v_chats := private.telegram_chats(p.negocio_id);
  if v_chats = '[]'::jsonb or not private.telegram_marcar('anulada:' || p_id) then
    return null;
  end if;
  return jsonb_build_object(
    'negocio', (select nombre from public.negocio where id = p.negocio_id),
    'punto', (select nombre from public.punto where id = p.punto_id),
    'numero', p.numero, 'total', p.total, 'metodo', p.metodo,
    'fecha', p.fecha, 'anulado_en', p.anulado_en,
    'vendio', (select nombre from public.cajero where id = p.cajero_id),
    'anulo', (select nombre from public.cajero where id = p.anulado_por),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('nombre', i ->> 'nombre', 'cantidad', (i ->> 'cantidad')::numeric)), '[]')
                from jsonb_array_elements(p.items) i),
    'anuladas_hoy', (select count(*) from public.pedido q where q.punto_id = p.punto_id and q.anulado_en >= v_hoy),
    'chats', v_chats);
end
$$;
revoke execute on function public.telegram_anulada(bigint) from public, anon, authenticated;
grant execute on function public.telegram_anulada(bigint) to service_role;

create function private.anulada_avisar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.telegram_chats(new.negocio_id) <> '[]'::jsonb then
    perform private.telegram_llamar(jsonb_build_object('tipo', 'anulada', 'id', new.id));
  end if;
  return null;
end
$$;
revoke execute on function private.anulada_avisar() from public, anon, authenticated;

create trigger pedido_anulada_avisar
  after update of estado on public.pedido
  for each row
  when (new.estado = 'anulado' and old.estado is distinct from 'anulado')
  execute function private.anulada_avisar();

-- ───────────── Resumen del día ─────────────

create function public.telegram_resumen_diario()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Corre a las 7 a. m.: resume el día de operación de ayer
  v_dia date := (now() at time zone 'America/Bogota')::date - 1;
  v_ini timestamptz := (v_dia + time '06:00') at time zone 'America/Bogota';
  v_fin timestamptz := v_ini + interval '1 day';
  r jsonb;
begin
  delete from private.telegram_enviado where en < now() - interval '60 days';

  with activos as (
    select n.id, n.nombre, private.telegram_chats(n.id) as chats
      from public.negocio n
     where n.estado <> 'suspendido'
  ), con_chat as (
    select * from activos where chats <> '[]'::jsonb
  ), v as (
    select p.negocio_id, p.punto_id, p.metodo, p.total, p.items
      from public.pedido p
     where p.negocio_id in (select id from con_chat)
       and p.fecha >= v_ini and p.fecha < v_fin and p.estado <> 'anulado'
  ), a as (
    select p.negocio_id, p.total
      from public.pedido p
     where p.negocio_id in (select id from con_chat)
       and p.anulado_en >= v_ini and p.anulado_en < v_fin
  ), con_movimiento as (
    select c.* from con_chat c
     where exists (select 1 from v where v.negocio_id = c.id) or exists (select 1 from a where a.negocio_id = c.id)
  ), marcados as (
    select c.* from con_movimiento c where private.telegram_marcar('resumen:' || c.id || ':' || v_dia)
  )
  select jsonb_agg(jsonb_build_object(
      'negocio', m.nombre, 'chats', m.chats, 'dia', v_dia,
      'ventas', (select count(*) from v where v.negocio_id = m.id),
      'total', (select coalesce(sum(v.total), 0) from v where v.negocio_id = m.id),
      -- Mismo día de la semana anterior, para comparar
      'semana_pasada', (select sum(p.total) from public.pedido p
                         where p.negocio_id = m.id and p.estado <> 'anulado'
                           and p.fecha >= v_ini - interval '7 days' and p.fecha < v_fin - interval '7 days'),
      'puntos', (select coalesce(jsonb_agg(jsonb_build_object('punto', pt.nombre, 'ventas', q.n, 'total', q.t) order by q.t desc), '[]')
                   from (select v.punto_id, count(*) as n, sum(v.total) as t from v where v.negocio_id = m.id group by v.punto_id) q
                   join public.punto pt on pt.id = q.punto_id),
      'metodos', (select coalesce(jsonb_object_agg(x.metodo, x.t), '{}')
                    from (select v.metodo, sum(v.total) as t from v where v.negocio_id = m.id group by v.metodo) x),
      'estrella', (select jsonb_build_object('nombre', i ->> 'nombre', 'cantidad', sum((i ->> 'cantidad')::numeric))
                     from v, jsonb_array_elements(v.items) i
                    where v.negocio_id = m.id
                    group by i ->> 'nombre'
                    order by sum((i ->> 'cantidad')::numeric) desc, i ->> 'nombre'
                    limit 1),
      'anuladas', (select count(*) from a where a.negocio_id = m.id),
      'anulado_total', (select coalesce(sum(a.total), 0) from a where a.negocio_id = m.id),
      'cierres', (select coalesce(jsonb_agg(jsonb_build_object('punto', pt.nombre, 'diferencia', c.diferencia) order by c.hasta), '[]')
                    from public.cierre c join public.punto pt on pt.id = c.punto_id
                   where c.negocio_id = m.id and c.hasta >= v_ini and c.hasta < v_fin),
      -- Puntos que vendieron y no cerraron caja en ese día de operación
      'sin_cierre', (select coalesce(jsonb_agg(distinct pt.nombre), '[]')
                       from v join public.punto pt on pt.id = v.punto_id
                      where v.negocio_id = m.id
                        and not exists (select 1 from public.cierre c
                                         where c.punto_id = v.punto_id and c.hasta >= v_ini and c.hasta < v_fin))
    ) order by m.id)
    into r
    from marcados m;
  return coalesce(r, '[]');
end
$$;
revoke execute on function public.telegram_resumen_diario() from public, anon, authenticated;
grant execute on function public.telegram_resumen_diario() to service_role;

-- 12:00 UTC = 7 a. m. en Bogotá (el aviso de poco inventario sigue a las 8 a. m.)
select cron.schedule('telegram-resumen', '0 12 * * *', $$select private.telegram_llamar('{"tipo": "resumen"}')$$);
