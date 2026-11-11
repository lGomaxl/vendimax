-- Abrir y cerrar caja por punto + cuentas abiertas (2026-11-11). Decisiones del usuario:
-- * La caja se abre POR PUNTO (una sola para el computador, los celulares y el bot de ese local), con BASE de efectivo.
-- * Sin caja abierta no se registra ninguna venta (lo revisa private.venta: computador, celular, bot y cuentas).
-- * Al cerrar: efectivo esperado = base + ventas en efectivo − gastos en efectivo del punto durante el turno.
-- * Cuentas abiertas (mesa o nombre libre): se guardan sin ser venta; al cobrarlas pasan a venta normal (número,
--   sellos, inventario). Solo con la caja abierta, y la caja NO se cierra mientras haya cuentas abiertas.

-- ── Aperturas ──
create table public.apertura (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio(id) on delete cascade,
  punto_id bigint not null references public.punto(id) on delete cascade,
  base numeric(14, 2) not null check (base >= 0 and base < 1000000000000),
  abierta_en timestamptz not null default clock_timestamp(),
  abierta_por text not null,
  cajero_id bigint references public.cajero(id) on delete set null,
  cerrada_en timestamptz,
  cierre_id bigint references public.cierre(id) on delete set null
);
create unique index apertura_una_abierta on public.apertura (punto_id) where cerrada_en is null;
create index apertura_negocio_idx on public.apertura (negocio_id, abierta_en desc);
alter table public.apertura enable row level security;
revoke all on public.apertura from anon, authenticated;
grant select on public.apertura to authenticated;
create policy apertura_ver on public.apertura for select to authenticated using (
  (negocio_id in (select private.mis_negocios())
    and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())))
  or punto_id = (select private.caja_punto()));

alter table public.cierre add column base numeric(14, 2) not null default 0;
alter table public.cierre add column egresos_efectivo numeric(14, 2) not null default 0;

-- ── Cuentas abiertas ──
create table public.cuenta_abierta (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio(id) on delete cascade,
  punto_id bigint not null references public.punto(id) on delete cascade,
  nombre text not null check (length(trim(nombre)) between 1 and 40),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  creada_en timestamptz not null default clock_timestamp(),
  creada_por text not null,
  cajero_id bigint references public.cajero(id) on delete set null,
  actualizada_en timestamptz not null default clock_timestamp()
);
create index cuenta_abierta_punto_idx on public.cuenta_abierta (punto_id);
alter table public.cuenta_abierta enable row level security;
revoke all on public.cuenta_abierta from anon, authenticated;
grant select on public.cuenta_abierta to authenticated;
create policy cuenta_abierta_ver on public.cuenta_abierta for select to authenticated using (
  (negocio_id in (select private.mis_negocios())
    and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())))
  or punto_id = (select private.caja_punto()));

-- Avisos en tiempo real (las demás pantallas se enteran al abrir, cerrar o cambiar una cuenta)
alter publication supabase_realtime add table public.apertura, public.cuenta_abierta;

-- ── Ayudantes ──
create function private.caja_esta_abierta(p_punto bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.apertura where punto_id = p_punto and cerrada_en is null);
$$;
revoke all on function private.caja_esta_abierta(bigint) from public, anon;
grant execute on function private.caja_esta_abierta(bigint) to authenticated;

-- Dónde opera quien llama: el celular de caja en su punto (con cajero en turno); el dueño o encargado en p_punto
create function private.donde_opero(p_punto bigint)
returns table (negocio_id bigint, punto_id bigint, cajero_id bigint, quien text)
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.caja;
begin
  if exists (select 1 from public.caja where usuario_id = (select auth.uid())) then
    c := private.mi_caja();
    return query select c.negocio_id, c.punto_id, c.cajero_id, (select nombre from public.cajero where id = c.cajero_id);
    return;
  end if;
  if p_punto is null or p_punto not in (select private.puntos_operables())
     or not exists (select 1 from public.punto where id = p_punto and activo) then
    raise exception 'No puedes manejar la caja de ese punto' using errcode = '42501';
  end if;
  return query
    select p.negocio_id, p.id, null::bigint,
           coalesce((select email::text from auth.users where id = (select auth.uid())), 'Dueño')
      from public.punto p where p.id = p_punto;
end
$$;
revoke all on function private.donde_opero(bigint) from public, anon, authenticated;

-- Líneas de una cuenta: productos activos del negocio, cantidades enteras de 1 a 999, sin repetidos (máx. 100)
create function private.items_cuenta(p_negocio bigint, p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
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
  select jsonb_agg(jsonb_build_object('productoId', pr.id, 'cantidad', least(q.cantidad, 999)) order by q.primero)
    into v
    from (select (it ->> 'productoId')::bigint as id, sum((it ->> 'cantidad')::integer) as cantidad, min(i) as primero
            from jsonb_array_elements(p_items) with ordinality x(it, i) group by 1) q
    join public.producto pr on pr.id = q.id and pr.negocio_id = p_negocio and pr.activo;
  if v is null or jsonb_array_length(v) <> (select count(distinct (it ->> 'productoId')) from jsonb_array_elements(p_items) it) then
    raise exception 'Algún producto de la cuenta ya no está en el menú';
  end if;
  return v;
end
$$;
revoke all on function private.items_cuenta(bigint, jsonb) from public, anon, authenticated;

-- ── Sin caja abierta no hay venta (computador, celular, bot y cobro de cuentas pasan por aquí) ──
do $$
declare
  def text := pg_get_functiondef('private.venta'::regproc);
  -- Después de bloquear el negocio (FOR UPDATE): así un cierre no se cruza con una venta a medio guardar
  ancla text := '  -- La cuenta solo va en transferencias y tiene que ser una de las registradas por el negocio';
begin
  if position(ancla in def) = 0 then
    raise exception 'private.venta cambió: revisar';
  end if;
  execute replace(def, ancla,
    E'  if not private.caja_esta_abierta(p_punto) then\n'
    || E'    raise exception ''La caja de % está cerrada: ábrela para vender'', coalesce((select nombre from public.punto where id = p_punto), ''este punto'');\n'
    || E'  end if;\n\n' || ancla);
end
$$;

-- ── Abrir caja ──
create function public.abrir_caja(p_base numeric, p_punto bigint default null)
returns public.apertura language plpgsql security definer set search_path = '' as $$
declare
  d record;
  a public.apertura;
begin
  if p_base is null or p_base < 0 or p_base >= 1000000000000 then
    raise exception 'Escribe la base de efectivo con la que arranca la caja (0 si no hay)';
  end if;
  select * into d from private.donde_opero(p_punto);
  perform 1 from public.negocio where id = d.negocio_id for update;
  select * into a from public.apertura where punto_id = d.punto_id and cerrada_en is null;
  if found then
    raise exception 'La caja de este punto ya está abierta (desde %)',
      to_char(a.abierta_en at time zone private.zona_de(d.negocio_id), 'HH12:MI a.m.');
  end if;
  insert into public.apertura (negocio_id, punto_id, base, abierta_por, cajero_id)
  values (d.negocio_id, d.punto_id, round(p_base, 2), coalesce(d.quien, 'Cajero'), d.cajero_id)
  returning * into a;
  return a;
end
$$;

-- ── Cerrar caja: cierra la apertura, con base y gastos en efectivo ──
create or replace function public.cerrar_caja(p_contado numeric, p_nota text default '', p_punto bigint default null)
returns public.cierre language plpgsql security definer set search_path = '' as $$
declare
  d record;
  a public.apertura;
  n integer;
  v_hasta timestamptz;
  v_efectivo numeric;
  v_egresos numeric;
  r public.cierre;
begin
  if p_contado is null or p_contado < 0 then
    raise exception 'Escribe cuánto efectivo contaste';
  end if;
  select * into d from private.donde_opero(p_punto);

  -- Mismo bloqueo que las ventas: ninguna queda a medias entre la apertura y este cierre
  perform 1 from public.negocio where id = d.negocio_id for update;
  select * into a from public.apertura where punto_id = d.punto_id and cerrada_en is null for update;
  if not found then
    raise exception 'La caja de este punto no está abierta';
  end if;
  select count(*) into n from public.cuenta_abierta where punto_id = d.punto_id;
  if n > 0 then
    raise exception 'Hay % % sin pagar: cóbralas o cancélalas antes de cerrar la caja',
      n, case when n = 1 then 'cuenta abierta' else 'cuentas abiertas' end;
  end if;
  v_hasta := clock_timestamp();

  select coalesce(sum(total), 0) into v_efectivo from public.pedido
   where punto_id = d.punto_id and fecha >= a.abierta_en and fecha < v_hasta and estado <> 'anulado' and metodo = 'efectivo';
  select coalesce(sum(valor), 0) into v_egresos from public.egreso
   where punto_id = d.punto_id and creado_en >= a.abierta_en and creado_en < v_hasta and metodo = 'efectivo';

  with ventas as (
    select metodo, total from public.pedido
     where punto_id = d.punto_id and fecha >= a.abierta_en and fecha < v_hasta and estado <> 'anulado'
  ), anuladas as (
    select total from public.pedido
     where punto_id = d.punto_id and anulado_en >= a.abierta_en and anulado_en < v_hasta
  )
  insert into public.cierre (negocio_id, punto_id, cajero_id, hecho_por, desde, hasta, ventas, total, por_metodo,
                             efectivo_esperado, efectivo_contado, anuladas, anulado_total, nota, base, egresos_efectivo)
  select d.negocio_id, d.punto_id, d.cajero_id, coalesce(d.quien, 'Cajero'), a.abierta_en, v_hasta,
         (select count(*) from ventas),
         (select coalesce(sum(total), 0) from ventas),
         (select coalesce(jsonb_object_agg(metodo, s), '{}') from (select metodo, sum(total) s from ventas group by metodo) m),
         a.base + v_efectivo - v_egresos,
         p_contado,
         (select count(*) from anuladas),
         (select coalesce(sum(total), 0) from anuladas),
         left(trim(coalesce(p_nota, '')), 500),
         a.base, v_egresos
  returning * into r;

  update public.apertura set cerrada_en = v_hasta, cierre_id = r.id where id = a.id;
  return r;
end
$$;

-- ── Cuentas abiertas ──
-- Crear (p_id null) o cambiar una cuenta del punto. Devuelve la cuenta guardada.
create function public.cuenta_guardar(p_id bigint, p_nombre text, p_items jsonb, p_punto bigint default null)
returns public.cuenta_abierta language plpgsql security definer set search_path = '' as $$
declare
  d record;
  v_items jsonb;
  v_nombre text := left(trim(coalesce(p_nombre, '')), 40);
  k public.cuenta_abierta;
begin
  select * into d from private.donde_opero(p_punto);
  if not private.caja_esta_abierta(d.punto_id) then
    raise exception 'La caja está cerrada: ábrela para tomar pedidos';
  end if;
  if v_nombre = '' then
    raise exception 'Ponle un nombre a la cuenta (ej. Mesa 3 o el nombre del cliente)';
  end if;
  v_items := private.items_cuenta(d.negocio_id, p_items);
  if p_id is null then
    if (select count(*) from public.cuenta_abierta where punto_id = d.punto_id) >= 60 then
      raise exception 'Hay demasiadas cuentas abiertas en este punto';
    end if;
    insert into public.cuenta_abierta (negocio_id, punto_id, nombre, items, creada_por, cajero_id)
    values (d.negocio_id, d.punto_id, v_nombre, v_items, coalesce(d.quien, 'Cajero'), d.cajero_id)
    returning * into k;
  else
    update public.cuenta_abierta set nombre = v_nombre, items = v_items, actualizada_en = clock_timestamp()
     where id = p_id and punto_id = d.punto_id
    returning * into k;
    if not found then
      raise exception 'Esa cuenta ya no está abierta';
    end if;
  end if;
  return k;
end
$$;

-- Cobrar: la cuenta se vuelve venta (número, inventario, sellos) y desaparece
create function public.cuenta_cobrar(p_id bigint, p_metodo public.metodo_pago, p_cliente bigint default null,
                                     p_cuenta text default null, p_punto bigint default null)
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
  -- El cliente de la tarjeta solo se pone desde el computador (como en registrar_venta), y debe ser del negocio
  if p_cliente is not null and (d.cajero_id is not null
      or not exists (select 1 from public.cliente where id = p_cliente and negocio_id = d.negocio_id)) then
    raise exception 'Ese cliente no es de este negocio';
  end if;
  p := private.venta(d.negocio_id, d.punto_id, k.items, p_metodo, p_cliente, d.cajero_id, p_cuenta);
  delete from public.cuenta_abierta where id = k.id;
  return p;
end
$$;

-- Cancelar: se borra sin quedar como venta ni como anulada
create function public.cuenta_cancelar(p_id bigint, p_punto bigint default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d record;
begin
  select * into d from private.donde_opero(p_punto);
  delete from public.cuenta_abierta where id = p_id and punto_id = d.punto_id;
  if not found then
    raise exception 'Esa cuenta ya no está abierta';
  end if;
end
$$;

revoke all on function public.abrir_caja(numeric, bigint), public.cuenta_guardar(bigint, text, jsonb, bigint),
  public.cuenta_cobrar(bigint, public.metodo_pago, bigint, text, bigint), public.cuenta_cancelar(bigint, bigint)
  from public, anon;
grant execute on function public.abrir_caja(numeric, bigint), public.cuenta_guardar(bigint, text, jsonb, bigint),
  public.cuenta_cobrar(bigint, public.metodo_pago, bigint, text, bigint), public.cuenta_cancelar(bigint, bigint)
  to authenticated;
