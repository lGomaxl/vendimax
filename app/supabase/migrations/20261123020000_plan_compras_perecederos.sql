-- Plan de compras, perecederos y hora caliente (pedido del usuario, 2026-11-23).
--  1. Por insumo: días que tarda el proveedor (dias_entrega) y días que aguanta en buen estado (vida_util_dias).
--     El mínimo (stock_minimo) sigue siendo el stock de seguridad, una cantidad fija por insumo.
--  2. Ritmo de gasto por punto (stock.consumo_dia): lo que gastaron las ventas reales de los últimos 28 días según
--     las recetas (private.consumo), dividido por los días con datos (mínimo 7). Lo recalcula un cron cada hora.
--  3. Punto de aviso = mínimo + consumo diario × días de entrega. El aviso inmediato por Telegram (trigger que ya
--     existía) ahora salta al cruzar ese punto y dice la fecha límite de compra: "llegas al mínimo el jueves 26,
--     compra antes del martes 24". Sin ritmo de gasto o sin días de entrega se comporta como antes (avisa en el mínimo).
--  4. Perecederos: stock.ultima_entrada (la pone un trigger cuando el stock SUBE, salvo que suba por una venta anulada)
--     + vida útil = vence. Si al ritmo de gasto no alcanza a usarse, sobraría algo que se daña.
--  5. public.plan_compras(p_punto): lo que ve la app (security invoker: respeta RLS, el encargado solo ve su punto).
--  6. public.telegram_plan_diario(): mensaje de la mañana (7 a. m. de cada negocio, después del resumen) con hora
--     caliente y floja de hoy (historial de ventas del mismo día de la semana), top productos, qué comprar y qué se
--     puede dañar. Es estadística de lo que ya se vendió, no un modelo predictivo.

alter table public.insumo
  add column dias_entrega integer check (dias_entrega between 0 and 60),
  add column vida_util_dias integer check (vida_util_dias between 1 and 365);

alter table public.stock
  add column consumo_dia numeric(14, 3) not null default 0,
  add column ultima_entrada timestamptz;

-- ───────────── Ritmo de gasto (cada hora) ─────────────
create function private.actualizar_consumo()
returns void
language sql
security definer
set search_path = ''
as $$
  with v as (
    select p.negocio_id, p.punto_id, p.items, p.fecha
      from public.pedido p
     where p.estado <> 'anulado'
       and coalesce(p.origen, '') <> 'estimado'
       and p.fecha >= now() - interval '28 days'
  ), dias as (
    -- Días con datos: desde la primera venta de la ventana (un punto nuevo no se divide entre 28), mínimo 7 para que
    -- pocas ventas no disparen un ritmo de gasto exagerado
    select v.punto_id, greatest(7, least(28, extract(epoch from now() - min(v.fecha)) / 86400)) as d
      from v group by v.punto_id
  ), gasto as (
    select v.punto_id, (c ->> 'insumo_id')::bigint as insumo_id, sum((c ->> 'delta')::numeric) as g
      from v cross join lateral jsonb_array_elements(private.consumo(v.negocio_id, v.items, 1)) c
     group by 1, 2
  ), nuevo as (
    select st.insumo_id, st.punto_id, coalesce(round(g.g / d.d, 3), 0) as dia
      from public.stock st
      left join gasto g on g.insumo_id = st.insumo_id and g.punto_id = st.punto_id
      left join dias d on d.punto_id = st.punto_id
  )
  update public.stock s
     set consumo_dia = n.dia
    from nuevo n
   where n.insumo_id = s.insumo_id and n.punto_id = s.punto_id
     and s.consumo_dia is distinct from n.dia;
$$;
revoke execute on function private.actualizar_consumo() from public, anon, authenticated;

select private.actualizar_consumo();
select cron.schedule('vendimax-consumo', '50 * * * *', $$select private.actualizar_consumo()$$);

-- ───────────── Fecha de la última entrada (para la vida útil) ─────────────
-- Sube el stock = entró mercancía (compra, egreso con insumo, confirmación de solicitud, ajuste). Una venta anulada
-- también lo sube, pero private.anular pone anulado_en = now() en la misma transacción: eso se ignora.
create function private.stock_entrada()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.cantidad > coalesce(case when tg_op = 'UPDATE' then old.cantidad end, 0)
     and not exists (select 1 from public.pedido p where p.punto_id = new.punto_id and p.anulado_en = now()) then
    new.ultima_entrada := now();
  elsif tg_op = 'UPDATE' then
    new.ultima_entrada := old.ultima_entrada; -- nadie la cambia a mano
  end if;
  return new;
end
$$;
revoke execute on function private.stock_entrada() from public, anon, authenticated;

create trigger stock_entrada
  before insert or update on public.stock
  for each row execute function private.stock_entrada();

-- ───────────── Cálculos de compra ─────────────
-- Cantidad fácil de pedir: unidades enteras; de a 100 g/ml, de a 500 desde 1.000
create function private.redondear_pedido(p_q numeric, p_unidad public.unidad)
returns numeric
language sql immutable set search_path = '' as $$
  select case
    when p_q <= 0 then 0
    when p_unidad = 'unidad' then ceil(p_q)
    when p_q >= 1000 then ceil(p_q / 500) * 500
    else ceil(p_q / 100) * 100
  end
$$;
grant execute on function private.redondear_pedido(numeric, public.unidad) to authenticated, service_role;

-- Plan de cada insumo en cada punto (security invoker: la app solo ve lo que su RLS le deja ver)
create function private.plan_compras(p_negocio bigint, p_punto bigint default null)
returns table (
  punto_id bigint, punto text, insumo_id bigint, nombre text, unidad public.unidad,
  hay numeric, minimo numeric, consumo_dia numeric, dias_entrega integer,
  fecha_minimo date, comprar_antes date, pedir numeric,
  vida_util_dias integer, entrada date, vence date, sobraria numeric
)
language sql stable
set search_path = ''
as $$
  with base as (
    select pt.id as punto_id, pt.nombre as punto, i.id as insumo_id, i.nombre, i.unidad,
           st.cantidad as hay, i.stock_minimo as minimo, st.consumo_dia, i.dias_entrega, i.vida_util_dias,
           (now() at time zone private.zona_de(p_negocio))::date as hoy,
           (st.ultima_entrada at time zone private.zona_de(p_negocio))::date as entrada
      from public.stock st
      join public.punto pt on pt.id = st.punto_id and pt.activo
      join public.insumo i on i.id = st.insumo_id
     where st.negocio_id = p_negocio
       and (p_punto is null or st.punto_id = p_punto)
  ), calc as (
    select b.*,
           case when b.consumo_dia > 0 and b.minimo > 0
                then b.hoy + floor(greatest(0, b.hay - b.minimo) / b.consumo_dia)::integer end as fecha_minimo,
           case when b.vida_util_dias is not null and b.entrada is not null
                then b.entrada + b.vida_util_dias end as vence
      from base b
  )
  select c.punto_id, c.punto, c.insumo_id, c.nombre, c.unidad, c.hay, c.minimo, c.consumo_dia, c.dias_entrega,
         c.fecha_minimo,
         c.fecha_minimo - coalesce(c.dias_entrega, 0) as comprar_antes,
         -- Llegar al mínimo + lo que se gasta mientras llega el pedido + una semana
         case when c.minimo > 0 or c.consumo_dia > 0
              then private.redondear_pedido(coalesce(c.minimo, 0) + c.consumo_dia * (coalesce(c.dias_entrega, 0) + 7) - greatest(c.hay, 0), c.unidad)
              else 0 end as pedir,
         c.vida_util_dias, c.entrada, c.vence,
         case when c.vence is null or c.hay <= 0 then 0
              else greatest(0, round(c.hay - c.consumo_dia * greatest(0, c.vence - c.hoy), 3)) end as sobraria
    from calc c
$$;
grant execute on function private.plan_compras(bigint, bigint) to authenticated, service_role;

-- Para la app: plan del punto elegido (o de todos los puntos del negocio)
create function public.plan_compras(p_negocio bigint, p_punto bigint default null)
returns setof jsonb
language sql stable
security invoker
set search_path = ''
as $$
  select to_jsonb(x) from private.plan_compras(p_negocio, p_punto) x
   order by x.comprar_antes nulls last, x.nombre
$$;
revoke execute on function public.plan_compras(bigint, bigint) from public, anon;
grant execute on function public.plan_compras(bigint, bigint) to authenticated;

-- ───────────── Aviso inmediato: ahora con punto de aviso y fecha límite ─────────────
create or replace function private.stock_bajo_avisar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  i record;
  v_aviso numeric;
begin
  select stock_minimo, dias_entrega into i from public.insumo where id = new.insumo_id;
  if i.stock_minimo is null or i.stock_minimo <= 0 then
    return null;
  end if;
  v_aviso := i.stock_minimo + new.consumo_dia * coalesce(i.dias_entrega, 0);
  if new.cantidad > v_aviso then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.cantidad <= v_aviso then
    return null; -- solo al CRUZAR el punto de aviso
  end if;
  if private.telegram_chats(new.negocio_id) <> '[]'::jsonb
     and not exists (select 1 from private.telegram_enviado
                      where clave = 'bajo:' || new.punto_id || ':' || new.insumo_id || ':'
                                    || (now() at time zone private.zona_de(new.negocio_id))::date) then
    perform private.telegram_llamar(jsonb_build_object('tipo', 'bajo', 'punto', new.punto_id, 'insumo', new.insumo_id));
  end if;
  return null;
end
$$;

create or replace function public.telegram_stock_bajo(p_punto bigint, p_insumo bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_negocio bigint;
  v_chats jsonb;
  v_dia date;
  r record;
begin
  select pt.negocio_id into v_negocio from public.punto pt where pt.id = p_punto and pt.activo;
  if v_negocio is null then
    return null;
  end if;
  select * into r from private.plan_compras(v_negocio, p_punto) x where x.insumo_id = p_insumo;
  if not found or r.minimo is null or r.minimo <= 0
     or r.hay > r.minimo + r.consumo_dia * coalesce(r.dias_entrega, 0) then
    return null;
  end if;
  v_chats := private.telegram_chats(v_negocio);
  v_dia := (now() at time zone private.zona_de(v_negocio))::date;
  if v_chats = '[]'::jsonb or not private.telegram_marcar('bajo:' || p_punto || ':' || p_insumo || ':' || v_dia) then
    return null;
  end if;
  return jsonb_build_object(
    'negocio', (select nombre from public.negocio where id = v_negocio),
    'bot_token', private.telegram_token(v_negocio),
    'punto_id', p_punto,
    'punto', r.punto,
    'hoy', v_dia,
    'item', jsonb_build_object('nombre', r.nombre, 'unidad', r.unidad, 'hay', r.hay, 'minimo', r.minimo,
                               'cantidad', greatest(r.pedir, private.cantidad_pedir(r.hay, r.minimo, r.unidad)),
                               'consumo_dia', r.consumo_dia, 'dias_entrega', r.dias_entrega,
                               'fecha_minimo', r.fecha_minimo, 'comprar_antes', r.comprar_antes),
    'chats', v_chats);
end
$$;

-- ───────────── Mensaje de la mañana: hora caliente, top, compras y perecederos ─────────────
create function public.telegram_plan_diario()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m record;
  v_hoy date;
  v_dow integer;
  r jsonb := '[]';
  v_horas jsonb;
  v_top jsonb;
  v_compras jsonb;
  v_danos jsonb;
begin
  for m in
    select n.id, n.nombre, n.pais, n.zona, private.telegram_chats(n.id) as chats
      from public.negocio n
     where n.estado <> 'suspendido'
       and extract(hour from now() at time zone n.zona) = 7
     order by n.id
  loop
    continue when m.chats = '[]'::jsonb;
    v_hoy := (now() at time zone m.zona)::date;
    v_dow := extract(dow from v_hoy);

    -- Promedio por hora del mismo día de la semana (últimas 8 semanas); si hay menos de 3 de esos días con
    -- ventas, se usan todos los días de las últimas 4 semanas
    with v as (
      select p.fecha at time zone m.zona as f, p.total
        from public.pedido p
       where p.negocio_id = m.id and p.estado <> 'anulado' and coalesce(p.origen, '') <> 'estimado'
         and p.fecha >= now() - interval '56 days'
    ), mismo as (
      select * from v where extract(dow from v.f) = v_dow
    ), uso as (
      select * from mismo where (select count(distinct v2.f::date) from mismo v2) >= 3
      union all
      select * from v where v.f >= (now() at time zone m.zona) - interval '28 days'
                        and (select count(distinct v2.f::date) from mismo v2) < 3
    ), por_hora as (
      select extract(hour from u.f)::integer as hora, sum(u.total) / count(distinct u.f::date) as promedio,
             count(*) as ventas
        from uso u group by 1
    )
    select jsonb_build_object(
             'mismo_dia', (select count(distinct v2.f::date) from mismo v2) >= 3,
             'calientes', (select coalesce(jsonb_agg(jsonb_build_object('hora', h.hora, 'promedio', round(h.promedio))
                                                     order by h.promedio desc), '[]')
                             from (select * from por_hora order by promedio desc limit 2) h),
             'flojas', (select coalesce(jsonb_agg(jsonb_build_object('hora', h.hora, 'promedio', round(h.promedio))
                                                  order by h.promedio), '[]')
                          from (select * from por_hora where (select count(*) from por_hora) >= 4
                                 order by promedio limit 2) h))
      into v_horas;

    select coalesce(jsonb_agg(jsonb_build_object('nombre', t.nombre, 'cantidad', t.cantidad) order by t.cantidad desc), '[]')
      into v_top
      from (select i ->> 'nombre' as nombre, sum((i ->> 'cantidad')::numeric) as cantidad
              from public.pedido p, jsonb_array_elements(p.items) i
             where p.negocio_id = m.id and p.estado <> 'anulado' and coalesce(p.origen, '') <> 'estimado'
               and p.fecha >= now() - interval '7 days'
             group by 1 order by 2 desc, 1 limit 3) t;

    select coalesce(jsonb_agg(jsonb_build_object('punto', x.punto, 'nombre', x.nombre, 'unidad', x.unidad, 'hay', x.hay,
                                                 'pedir', x.pedir, 'comprar_antes', x.comprar_antes)
                              order by x.comprar_antes, x.nombre), '[]')
      into v_compras
      from private.plan_compras(m.id) x
     where x.comprar_antes is not null and x.comprar_antes <= v_hoy + 2;

    select coalesce(jsonb_agg(jsonb_build_object('punto', x.punto, 'nombre', x.nombre, 'unidad', x.unidad,
                                                 'sobraria', x.sobraria, 'vence', x.vence)
                              order by x.vence, x.nombre), '[]')
      into v_danos
      from private.plan_compras(m.id) x
     where x.sobraria > 0 and x.vence <= v_hoy + 5;

    continue when v_horas -> 'calientes' = '[]'::jsonb and v_top = '[]'::jsonb
                  and v_compras = '[]'::jsonb and v_danos = '[]'::jsonb;
    continue when not private.telegram_marcar('plan:' || m.id || ':' || v_hoy);

    r := r || jsonb_build_array(jsonb_build_object(
      'negocio', m.nombre, 'bot_token', private.telegram_token(m.id), 'chats', m.chats, 'pais', m.pais,
      'hoy', v_hoy, 'horas', v_horas, 'top', v_top, 'compras', v_compras, 'danos', v_danos));
  end loop;
  return r;
end
$$;
revoke execute on function public.telegram_plan_diario() from public, anon, authenticated;
grant execute on function public.telegram_plan_diario() to service_role;

-- 7:05 de cada negocio (después del resumen de las 7:00)
select cron.schedule('telegram-plan', '5 * * * *', $$select private.telegram_llamar('{"tipo": "plan"}')$$);
