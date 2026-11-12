-- Responsable de caja con PIN (pedido del usuario, 2026-11-11): los empleados los crea el dueño (Configuración →
-- Cajeros, cada uno con su PIN de 4 números y, si se quiere, amarrado a un punto). En el computador, abrir la caja
-- pide el PIN de un empleado: él queda como responsable del turno, y las ventas, cuentas y anulaciones de ese turno
-- quedan a su nombre. Si la caja no cuadra, se sabe con quién hablar. Cerrar pide su PIN (o el de otro empleado
-- del punto); el dueño puede cerrar sin PIN si el empleado se fue sin cerrar.
-- El PIN se valida aparte (pin_responsable): los fallos quedan guardados aunque luego no se abra nada, y si es
-- correcto se entrega un pase de un solo uso (2 minutos) para abrir_caja / cerrar_caja.
-- Sin empleados activos para ese punto, el computador abre como antes (a nombre de quien entró).

-- ── Empleado de un punto (null = de todos los puntos del negocio) ──
alter table public.cajero add column punto_id bigint references public.punto(id) on delete set null;

drop function public.guardar_cajero(bigint, bigint, text, text, boolean);
create function public.guardar_cajero(p_negocio bigint, p_id bigint, p_nombre text, p_pin text,
                                      p_activo boolean default true, p_punto bigint default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
  v_nombre text := trim(coalesce(p_nombre, ''));
begin
  if p_negocio is null or p_negocio not in (select private.negocios_enteros()) then
    raise exception 'No puedes manejar los cajeros de ese negocio';
  end if;
  if length(v_nombre) not between 1 and 40 then
    raise exception 'El nombre del cajero debe tener entre 1 y 40 letras';
  end if;
  if p_pin is not null and p_pin !~ '^[0-9]{4}$' then
    raise exception 'El PIN debe ser de 4 números';
  end if;
  if p_punto is not null and not exists (select 1 from public.punto where id = p_punto and negocio_id = p_negocio) then
    raise exception 'Ese punto de venta no es de este negocio';
  end if;

  if p_id is null then
    if p_pin is null then
      raise exception 'Ponle un PIN de 4 números';
    end if;
    insert into public.cajero (negocio_id, nombre, activo, punto_id)
    values (p_negocio, v_nombre, coalesce(p_activo, true), p_punto)
    returning id into v_id;
  else
    update public.cajero
       set nombre = v_nombre, activo = coalesce(p_activo, activo), punto_id = p_punto
     where id = p_id and negocio_id = p_negocio
    returning id into v_id;
    if v_id is null then
      raise exception 'Ese cajero no existe';
    end if;
  end if;

  if p_pin is not null then
    insert into private.cajero_pin (cajero_id, hash, pin_cifrado)
    values (v_id, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)),
            extensions.pgp_sym_encrypt(p_pin, private.llave_pin()))
    on conflict (cajero_id) do update set hash = excluded.hash, pin_cifrado = excluded.pin_cifrado, fallos = 0;
    update public.cajero set bloqueado = false where id = v_id;
  end if;

  -- Inactivo, o amarrado a otro punto: sale del turno de los celulares donde estaba
  update public.caja set cajero_id = null, turno_desde = null
   where cajero_id = v_id
     and (not coalesce(p_activo, true) or (p_punto is not null and punto_id <> p_punto));
  return v_id;
exception
  when unique_violation then
    raise exception 'Ya hay un cajero con ese nombre';
end
$$;
revoke all on function public.guardar_cajero(bigint, bigint, text, text, boolean, bigint) from public, anon;
grant execute on function public.guardar_cajero(bigint, bigint, text, text, boolean, bigint) to authenticated;

-- En el celular, solo entran los empleados de ese punto (o de todos)
do $$
declare
  def text := pg_get_functiondef('public.iniciar_turno(bigint,text)'::regprocedure);
  ancla text := 'where id = p_cajero and negocio_id = c.negocio_id and activo;';
begin
  if position(ancla in def) = 0 then
    raise exception 'iniciar_turno cambió: revisar';
  end if;
  execute replace(def, ancla,
    'where id = p_cajero and negocio_id = c.negocio_id and activo and (punto_id is null or punto_id = c.punto_id);');
end
$$;

-- ── PIN del responsable en el computador → pase de un solo uso ──
-- Quién intentó el PIN desde el computador (tope por sesión, además del tope por empleado)
alter table private.intento_pin add column usuario_id uuid;
create index intento_pin_usuario on private.intento_pin (usuario_id, en) where usuario_id is not null;

create table private.pase_caja (
  token uuid primary key default gen_random_uuid(),
  usuario_id uuid not null,
  punto_id bigint not null,
  cajero_id bigint not null,
  expira timestamptz not null default now() + interval '2 minutes'
);

-- Empleados que pueden ser responsables de la caja de un punto
create function private.empleados_de_punto(p_punto bigint)
returns setof public.cajero language sql stable security definer set search_path = '' as $$
  select c.* from public.cajero c join public.punto p on p.id = p_punto
   where c.negocio_id = p.negocio_id and c.activo and (c.punto_id is null or c.punto_id = p_punto);
$$;
revoke all on function private.empleados_de_punto(bigint) from public, anon, authenticated;

create function public.pin_responsable(p_punto bigint, p_cajero bigint, p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.cajero;
  h text;
  v_fallos integer;
  v_token uuid;
begin
  if exists (select 1 from public.caja where usuario_id = (select auth.uid())) then
    raise exception 'En el celular de caja se entra con "Cambiar de cajero"' using errcode = '42501';
  end if;
  if p_punto is null or p_punto not in (select private.puntos_operables()) then
    raise exception 'No puedes manejar la caja de ese punto' using errcode = '42501';
  end if;
  select * into j from private.empleados_de_punto(p_punto) where id = p_cajero;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Ese empleado no está activo en este punto');
  end if;
  -- Un intento a la vez por empleado (los fallos no se saltan con intentos simultáneos)
  select p.hash into h from private.cajero_pin p where p.cajero_id = j.id for update;
  select bloqueado into j.bloqueado from public.cajero where id = j.id;
  if j.bloqueado then
    return jsonb_build_object('ok', false, 'error',
      'Este empleado quedó bloqueado por muchos intentos fallidos. El dueño debe ponerle un PIN nuevo en Configuración.');
  end if;
  -- Computador: máximo 5 PIN mal puestos cada 10 minutos por EMPLEADO (los fallos de uno no frenan a los demás)
  if (select count(*) from private.intento_pin
       where cajero_id = j.id and caja_nombre = 'Computador' and en > now() - interval '10 minutes') >= 5 then
    return jsonb_build_object('ok', false, 'error', 'Demasiados intentos con este empleado. Espera unos minutos.');
  end if;
  -- Y máximo 15 malos por hora desde la misma sesión, sumando todos los empleados (no se barren los PIN de todo el equipo)
  if (select count(*) from private.intento_pin
       where usuario_id = (select auth.uid()) and en > now() - interval '1 hour') >= 15 then
    return jsonb_build_object('ok', false, 'error', 'Demasiados PIN equivocados desde esta sesión. Espera un rato o avisa al dueño.');
  end if;

  if h is null or coalesce(p_pin, '') !~ '^[0-9]{4}$' or extensions.crypt(p_pin, h) <> h then
    update private.cajero_pin set fallos = fallos + 1 where cajero_id = j.id returning fallos into v_fallos;
    if v_fallos >= 10 then
      update public.cajero set bloqueado = true where id = j.id;
    end if;
    insert into private.intento_pin (negocio_id, cajero_id, caja_nombre, punto_id, usuario_id)
    values (j.negocio_id, j.id, 'Computador', p_punto, (select auth.uid()));
    return jsonb_build_object('ok', false, 'error', 'PIN incorrecto');
  end if;

  update private.cajero_pin set fallos = 0 where cajero_id = j.id;
  delete from private.pase_caja where expira < now() or usuario_id = (select auth.uid());
  insert into private.pase_caja (usuario_id, punto_id, cajero_id)
  values ((select auth.uid()), p_punto, j.id)
  returning token into v_token;
  return jsonb_build_object('ok', true, 'pase', v_token, 'nombre', j.nombre);
end
$$;
revoke all on function public.pin_responsable(bigint, bigint, text) from public, anon;
grant execute on function public.pin_responsable(bigint, bigint, text) to authenticated;

-- Usa (y borra) el pase de quien llama para ese punto; devuelve el empleado
create function private.usar_pase(p_pase uuid, p_punto bigint)
returns public.cajero language plpgsql security definer set search_path = '' as $$
declare
  v_cajero bigint;
  j public.cajero;
begin
  delete from private.pase_caja
   where token = p_pase and usuario_id = (select auth.uid()) and punto_id = p_punto and expira > now()
  returning cajero_id into v_cajero;
  if v_cajero is null then
    raise exception 'El PIN ya venció: ponlo otra vez';
  end if;
  select * into j from private.empleados_de_punto(p_punto) where id = v_cajero and not bloqueado;
  if not found then
    raise exception 'Ese empleado ya no está activo en este punto';
  end if;
  return j;
end
$$;
revoke all on function private.usar_pase(uuid, bigint) from public, anon, authenticated;

-- ── En el computador, lo que se hace con la caja abierta queda a nombre del responsable ──
create or replace function private.donde_opero(p_punto bigint)
returns table (negocio_id bigint, punto_id bigint, cajero_id bigint, quien text)
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.caja;
  v_cajero bigint;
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
  select a.cajero_id into v_cajero from public.apertura a where a.punto_id = p_punto and a.cerrada_en is null;
  return query
    select p.negocio_id, p.id, v_cajero,
           coalesce((select nombre from public.cajero where id = v_cajero),
                    (select email::text from auth.users where id = (select auth.uid())), 'Dueño')
      from public.punto p where p.id = p_punto;
end
$$;

-- Venta desde el computador: a nombre del responsable de la caja abierta del punto
create or replace function public.registrar_venta(p_negocio bigint, p_items jsonb, p_metodo public.metodo_pago,
  p_cliente bigint default null, p_punto bigint default null, p_cuenta text default null)
returns public.pedido language plpgsql set search_path = '' as $$
declare
  v_punto bigint := private.punto_de(p_negocio, p_punto);
begin
  return private.venta(p_negocio, v_punto, p_items, p_metodo, p_cliente,
    (select a.cajero_id from public.apertura a where a.punto_id = v_punto and a.cerrada_en is null), p_cuenta);
end
$$;

-- Anular desde el computador: queda a nombre del responsable de la caja abierta de ese punto
create or replace function public.anular_pedido(p_pedido bigint)
returns void language plpgsql set search_path = '' as $$
begin
  perform private.anular(p_pedido,
    (select a.cajero_id from public.apertura a join public.pedido p on p.punto_id = a.punto_id
      where p.id = p_pedido and a.cerrada_en is null));
end
$$;

-- El cliente de la tarjeta solo se pone desde el computador (ahora el computador también tiene responsable)
create or replace function public.cuenta_cobrar(p_id bigint, p_metodo public.metodo_pago, p_cliente bigint default null,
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
  if p_cliente is not null and (exists (select 1 from public.caja where usuario_id = (select auth.uid()))
      or not exists (select 1 from public.cliente where id = p_cliente and negocio_id = d.negocio_id)) then
    raise exception 'Ese cliente no es de este negocio';
  end if;
  p := private.venta(d.negocio_id, d.punto_id, k.items, p_metodo, p_cliente, d.cajero_id, p_cuenta);
  delete from public.cuenta_abierta where id = k.id;
  return p;
end
$$;

-- ── Abrir caja: en el computador pide el pase del PIN si el punto tiene empleados ──
drop function public.abrir_caja(numeric, bigint);
create function public.abrir_caja(p_base numeric, p_punto bigint default null, p_pase uuid default null)
returns public.apertura language plpgsql security definer set search_path = '' as $$
declare
  d record;
  a public.apertura;
  j public.cajero;
  v_es_caja boolean := exists (select 1 from public.caja where usuario_id = (select auth.uid()));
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
  if not v_es_caja then
    if p_pase is not null then
      j := private.usar_pase(p_pase, d.punto_id);
      d.cajero_id := j.id;
      d.quien := j.nombre;
    elsif exists (select 1 from private.empleados_de_punto(d.punto_id)) then
      raise exception 'Pide el PIN del responsable de caja para abrirla';
    end if;
  end if;
  insert into public.apertura (negocio_id, punto_id, base, abierta_por, cajero_id)
  values (d.negocio_id, d.punto_id, round(p_base, 2), coalesce(d.quien, 'Cajero'), d.cajero_id)
  returning * into a;
  return a;
end
$$;

-- ── Cerrar caja: en el computador, con el PIN de un empleado del punto; el dueño puede cerrar sin PIN ──
drop function public.cerrar_caja(numeric, text, bigint);
create function public.cerrar_caja(p_contado numeric, p_nota text default '', p_punto bigint default null,
                                   p_pase uuid default null)
returns public.cierre language plpgsql security definer set search_path = '' as $$
declare
  d record;
  a public.apertura;
  j public.cajero;
  n integer;
  v_hasta timestamptz;
  v_efectivo numeric;
  v_egresos numeric;
  v_es_caja boolean := exists (select 1 from public.caja where usuario_id = (select auth.uid()));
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

  -- Quién cierra: el celular con su cajero en turno; en el computador, el empleado del PIN o el dueño
  if not v_es_caja then
    if p_pase is not null then
      j := private.usar_pase(p_pase, d.punto_id);
      d.cajero_id := j.id;
      d.quien := j.nombre;
    elsif a.cajero_id is not null then
      if d.negocio_id not in (select private.negocios_enteros()) then
        raise exception 'Pide el PIN del responsable de caja para cerrarla';
      end if;
      d.cajero_id := a.cajero_id;   -- el turno sigue siendo de su responsable
      d.quien := 'El dueño (web)';
    end if;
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

revoke all on function public.abrir_caja(numeric, bigint, uuid), public.cerrar_caja(numeric, text, bigint, uuid) from public, anon;
grant execute on function public.abrir_caja(numeric, bigint, uuid), public.cerrar_caja(numeric, text, bigint, uuid) to authenticated;
