-- Cajeros, celulares vinculados como caja y cierres guardados (docs/roles-y-puntos.md, fases 2 y 3).
--
-- Cómo funciona:
-- · El dueño crea cajeros (nombre + PIN de 4 números). Un cajero puede trabajar en cualquier punto del negocio.
-- · El dueño pide un código de un solo uso para un punto; el celular del local entra con una sesión ANÓNIMA de
--   Supabase y lo canjea (vincular_caja). Desde ahí esa sesión es la caja de ese punto y solo ve ese punto.
-- · En la caja, cada cajero entra con su PIN (iniciar_turno). Lo que hace la caja queda a nombre del cajero en turno,
--   que guarda la base de datos (la caja no puede decir "soy otro cajero" sin su PIN).
-- · Ojo: las sesiones anónimas tienen el rol `authenticated`. Por eso todo permiso de la caja exige su fila en
--   public.caja; nada se abre solo con `to authenticated`. La caja solo LEE tablas; todo lo que escribe pasa por
--   las funciones caja_* (security definer, validan caja y turno).

-- ───────────── Utilidades ─────────────

-- Medianoche de hoy en Colombia (todos los negocios están ahí por ahora)
create function private.inicio_dia()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select date_trunc('day', now() at time zone 'America/Bogota') at time zone 'America/Bogota';
$$;
revoke execute on function private.inicio_dia() from public, anon;
grant execute on function private.inicio_dia() to authenticated;

-- ───────────── Tablas ─────────────

create table public.cajero (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  nombre text not null check (length(trim(nombre)) between 1 and 40),
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  unique (negocio_id, nombre),
  unique (id, negocio_id)
);

-- El PIN aparte, cifrado con bcrypt, en un esquema que la API no expone: ni el dueño ni la caja lo leen.
create table private.cajero_pin (
  cajero_id bigint primary key references public.cajero (id) on delete cascade,
  hash text not null
);

-- Celulares o tablets vinculados como caja de un punto. Desvincular = borrar la fila.
create table public.caja (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  punto_id bigint not null,
  usuario_id uuid not null unique references auth.users (id) on delete cascade,
  nombre text not null default 'Celular' check (length(trim(nombre)) between 1 and 40),
  -- Cajero en turno (null = pantalla de PIN)
  cajero_id bigint,
  turno_desde timestamptz,
  -- PIN mal puesto: a los 5 intentos se bloquea 5 minutos
  intentos integer not null default 0,
  bloqueada_hasta timestamptz,
  creado_en timestamptz not null default now(),
  foreign key (punto_id, negocio_id) references public.punto (id, negocio_id) on delete cascade,
  foreign key (cajero_id, negocio_id) references public.cajero (id, negocio_id) on delete set null (cajero_id)
);
create index caja_negocio_id_idx on public.caja (negocio_id);
create index caja_punto_id_idx on public.caja (punto_id);

-- Códigos para vincular un celular: 8 caracteres, un solo uso, 15 minutos.
create table private.codigo_caja (
  codigo text primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  punto_id bigint not null references public.punto (id) on delete cascade,
  nombre text not null,
  expira timestamptz not null
);

-- Quién vendió y quién anuló (null = el dueño desde su cuenta)
alter table public.pedido
  add column cajero_id bigint,
  add column anulado_en timestamptz,
  add column anulado_por bigint,
  add constraint pedido_cajero_fkey foreign key (cajero_id, negocio_id)
    references public.cajero (id, negocio_id) on delete set null (cajero_id),
  add constraint pedido_anulado_por_fkey foreign key (anulado_por, negocio_id)
    references public.cajero (id, negocio_id) on delete set null (anulado_por);
create index pedido_cajero_id_idx on public.pedido (cajero_id);
create index pedido_anulado_por_idx on public.pedido (anulado_por);
create index pedido_punto_anulado_idx on public.pedido (punto_id, anulado_en) where anulado_en is not null;

-- Cierres de caja guardados. Las cifras las calcula la base de datos al cerrar, no la app.
create table public.cierre (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  punto_id bigint not null,
  cajero_id bigint,
  -- Nombre del cajero o correo del dueño, tal como era al cerrar
  hecho_por text not null,
  desde timestamptz not null,
  hasta timestamptz not null,
  ventas integer not null,
  total numeric(12, 2) not null,
  por_metodo jsonb not null,
  efectivo_esperado numeric(12, 2) not null,
  efectivo_contado numeric(12, 2) not null check (efectivo_contado >= 0),
  diferencia numeric(12, 2) generated always as (efectivo_contado - efectivo_esperado) stored,
  anuladas integer not null,
  anulado_total numeric(12, 2) not null,
  nota text not null default '' check (length(nota) <= 500),
  foreign key (punto_id, negocio_id) references public.punto (id, negocio_id) on delete cascade,
  foreign key (cajero_id, negocio_id) references public.cajero (id, negocio_id) on delete set null (cajero_id)
);
create index cierre_punto_hasta_idx on public.cierre (punto_id, hasta desc);
create index cierre_negocio_id_idx on public.cierre (negocio_id);
create index cierre_cajero_id_idx on public.cierre (cajero_id);

-- ───────────── La caja del celular ─────────────

-- Negocio y punto de la caja de esta sesión (null si la sesión no es una caja).
-- security definer para leer public.caja sin pasar por sus propias políticas.
create function private.caja_negocio()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select negocio_id from public.caja where usuario_id = (select auth.uid());
$$;

create function private.caja_punto()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select punto_id from public.caja where usuario_id = (select auth.uid());
$$;
revoke execute on function private.caja_negocio(), private.caja_punto() from public, anon;
grant execute on function private.caja_negocio(), private.caja_punto() to authenticated;

-- La caja de esta sesión, validada. Solo la usan las funciones caja_* (security definer).
create function private.mi_caja(p_con_turno boolean default true)
returns public.caja
language plpgsql
stable
set search_path = ''
as $$
declare
  c public.caja;
begin
  select * into c from public.caja where usuario_id = (select auth.uid());
  if not found then
    raise exception 'Este celular ya no está vinculado como caja';
  end if;
  if not exists (select 1 from public.punto where id = c.punto_id and activo) then
    raise exception 'Este punto de venta está desactivado';
  end if;
  if p_con_turno and not exists (select 1 from public.cajero where id = c.cajero_id and activo) then
    raise exception 'Primero entra con tu PIN';
  end if;
  return c;
end
$$;
revoke execute on function private.mi_caja(boolean) from public, anon, authenticated;

-- Desde cuándo cuenta el próximo cierre de un punto: el último cierre de hoy o, si no hay, la medianoche.
create function private.desde_cierre(p_punto bigint)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select greatest(private.inicio_dia(), coalesce((select max(hasta) from public.cierre where punto_id = p_punto), '-infinity'));
$$;
revoke execute on function private.desde_cierre(bigint) from public, anon;
grant execute on function private.desde_cierre(bigint) to authenticated;

-- Una cuenta anónima (celular de caja) nunca puede ser dueña ni miembro de un negocio.
create function private.miembro_no_anonimo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from auth.users where id = new.usuario_id and is_anonymous) then
    raise exception 'Un celular de caja no puede ser dueño de un negocio';
  end if;
  return new;
end
$$;
create trigger miembro_no_anonimo
  before insert or update on public.miembro
  for each row execute function private.miembro_no_anonimo();

-- ───────────── Permisos y RLS ─────────────

revoke all on public.cajero, public.caja, public.cierre from anon;
grant select on public.cajero, public.caja, public.cierre to authenticated;
-- El dueño solo le cambia el nombre a una caja o la desvincula; lo demás lo manejan las funciones
grant update (nombre) on public.caja to authenticated;
grant delete on public.caja to authenticated;

alter table public.cajero enable row level security;
alter table public.caja enable row level security;
alter table public.cierre enable row level security;

-- Dueño y administradores: lo de sus negocios
create policy cajero_dueno on public.cajero
  for select to authenticated
  using (negocio_id in (select private.mis_negocios()));
create policy caja_dueno_ver on public.caja
  for select to authenticated
  using (negocio_id in (select private.mis_negocios()));
create policy caja_dueno_editar on public.caja
  for update to authenticated
  using (negocio_id in (select private.mis_negocios()))
  with check (negocio_id in (select private.mis_negocios()));
create policy caja_dueno_borrar on public.caja
  for delete to authenticated
  using (negocio_id in (select private.mis_negocios()));
create policy cierre_dueno on public.cierre
  for select to authenticated
  using (negocio_id in (select private.mis_negocios()));

-- La caja: solo LEE lo de su negocio y su punto, y de ventas y cierres solo lo de hoy
create policy caja_propia on public.caja
  for select to authenticated
  using (usuario_id = (select auth.uid()));
create policy cajero_caja on public.cajero
  for select to authenticated
  using (negocio_id = (select private.caja_negocio()) and activo);
create policy cierre_caja on public.cierre
  for select to authenticated
  using (punto_id = (select private.caja_punto()) and hasta >= (select private.inicio_dia()));
create policy negocio_caja on public.negocio
  for select to authenticated
  using (id = (select private.caja_negocio()));
create policy punto_caja on public.punto
  for select to authenticated
  using (id = (select private.caja_punto()));
create policy stock_caja on public.stock
  for select to authenticated
  using (punto_id = (select private.caja_punto()));
create policy producto_caja on public.producto
  for select to authenticated
  using (negocio_id = (select private.caja_negocio()));
create policy insumo_caja on public.insumo
  for select to authenticated
  using (negocio_id = (select private.caja_negocio()));
create policy pedido_caja on public.pedido
  for select to authenticated
  using (punto_id = (select private.caja_punto()) and fecha >= (select private.inicio_dia()));

alter publication supabase_realtime add table public.cajero, public.caja, public.cierre;

-- ───────────── Venta y anulación (compartidas por el dueño y la caja) ─────────────

-- security invoker: llamadas por el dueño respetan RLS; llamadas desde una función caja_* corren con sus permisos.
create function private.venta(
  p_negocio bigint,
  p_punto bigint,
  p_items jsonb,
  p_metodo public.metodo_pago,
  p_cliente bigint,
  p_cajero bigint
)
returns public.pedido
language plpgsql
set search_path = ''
as $$
declare
  n public.negocio;
  v_total numeric;
  p public.pedido;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos';
  end if;

  -- Bloquea el negocio: numeración sin repetidos y los cierres no se cruzan con ventas a medio guardar
  select * into n from public.negocio where id = p_negocio for update;
  if not found then
    raise exception 'Negocio no encontrado';
  end if;

  select coalesce(sum((it ->> 'cantidad')::numeric * (it ->> 'precioUnit')::numeric), 0)
    into v_total
    from jsonb_array_elements(p_items) it;

  insert into public.pedido (negocio_id, punto_id, cajero_id, numero, fecha, estado, metodo, items, total, cliente_id, codigo)
  values (
    p_negocio,
    p_punto,
    p_cajero,
    n.prefijo || '-' || n.siguiente_numero,
    clock_timestamp(),
    'entregado',
    p_metodo,
    p_items,
    v_total,
    p_cliente,
    case when p_cliente is null and v_total >= coalesce((n.fidelidad ->> 'minimo')::numeric, 0)
      then private.nuevo_codigo(p_negocio) end
  )
  returning * into p;

  update public.negocio set siguiente_numero = siguiente_numero + 1 where id = p_negocio;
  perform private.mover_stock(p_negocio, p_punto, private.consumo(p_negocio, p_items, -1));
  return p;
end
$$;
revoke execute on function private.venta(bigint, bigint, jsonb, public.metodo_pago, bigint, bigint) from public, anon;
grant execute on function private.venta(bigint, bigint, jsonb, public.metodo_pago, bigint, bigint) to authenticated;

create function private.anular(p_pedido bigint, p_cajero bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  p public.pedido;
begin
  select * into p from public.pedido where id = p_pedido;
  if not found then
    return;
  end if;
  perform 1 from public.negocio where id = p.negocio_id for update;
  select * into p from public.pedido where id = p_pedido for update;
  if p.estado = 'anulado' then
    return;
  end if;

  update public.pedido
     set estado = 'anulado', anulado_en = clock_timestamp(), anulado_por = p_cajero
   where id = p_pedido;

  -- Devuelve los insumos al punto donde se vendió (solo ventas hechas en VendiMax)
  if p.origen is null then
    perform private.mover_stock(p.negocio_id, p.punto_id, private.consumo(p.negocio_id, p.items, 1));
  end if;
end
$$;
revoke execute on function private.anular(bigint, bigint) from public, anon;
grant execute on function private.anular(bigint, bigint) to authenticated;

-- Las del dueño quedan igual por fuera
create or replace function public.registrar_venta(
  p_negocio bigint,
  p_items jsonb,
  p_metodo public.metodo_pago,
  p_cliente bigint default null,
  p_punto bigint default null
)
returns public.pedido
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return private.venta(p_negocio, private.punto_de(p_negocio, p_punto), p_items, p_metodo, p_cliente, null);
end
$$;

create or replace function public.anular_pedido(p_pedido bigint)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.anular(p_pedido, null);
end
$$;

-- ───────────── Funciones del dueño ─────────────

-- Crea o edita un cajero. El PIN se pide al crearlo; al editar, null = no cambiarlo.
-- Al desactivar un cajero se le cierra el turno en las cajas donde esté.
create function public.guardar_cajero(
  p_negocio bigint,
  p_id bigint,
  p_nombre text,
  p_pin text,
  p_activo boolean default true
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_nombre text := trim(coalesce(p_nombre, ''));
begin
  if p_negocio is null or p_negocio not in (select private.mis_negocios()) then
    raise exception 'No puedes manejar los cajeros de ese negocio';
  end if;
  if length(v_nombre) not between 1 and 40 then
    raise exception 'El nombre del cajero debe tener entre 1 y 40 letras';
  end if;
  if p_pin is not null and p_pin !~ '^[0-9]{4}$' then
    raise exception 'El PIN debe ser de 4 números';
  end if;

  if p_id is null then
    if p_pin is null then
      raise exception 'Ponle un PIN de 4 números';
    end if;
    insert into public.cajero (negocio_id, nombre, activo)
    values (p_negocio, v_nombre, coalesce(p_activo, true))
    returning id into v_id;
  else
    update public.cajero
       set nombre = v_nombre, activo = coalesce(p_activo, activo)
     where id = p_id and negocio_id = p_negocio
    returning id into v_id;
    if v_id is null then
      raise exception 'Ese cajero no existe';
    end if;
  end if;

  if p_pin is not null then
    insert into private.cajero_pin (cajero_id, hash)
    values (v_id, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)))
    on conflict (cajero_id) do update set hash = excluded.hash;
  end if;

  if not coalesce(p_activo, true) then
    update public.caja set cajero_id = null, turno_desde = null where cajero_id = v_id;
  end if;
  return v_id;
exception
  when unique_violation then
    raise exception 'Ya hay un cajero con ese nombre';
end
$$;

-- Código de 8 caracteres para vincular un celular como caja de un punto (sirve 15 minutos, una sola vez).
create function public.crear_codigo_caja(p_punto bigint, p_nombre text default 'Celular')
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  alfabeto constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_negocio bigint;
  azar bytea;
  c text;
begin
  select negocio_id into v_negocio from public.punto where id = p_punto and activo;
  if v_negocio is null or v_negocio not in (select private.mis_negocios()) then
    raise exception 'No puedes vincular cajas en ese punto';
  end if;
  delete from private.codigo_caja where expira < now();
  loop
    azar := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    c := '';
    for i in 0..7 loop
      c := c || substr(alfabeto, get_byte(azar, i) % length(alfabeto) + 1, 1);
    end loop;
    exit when not exists (select 1 from private.codigo_caja where codigo = c);
  end loop;
  insert into private.codigo_caja (codigo, negocio_id, punto_id, nombre, expira)
  values (c, v_negocio, p_punto, left(coalesce(nullif(trim(p_nombre), ''), 'Celular'), 40), now() + interval '15 minutes');
  return c;
end
$$;

-- ───────────── Funciones de la caja ─────────────

-- El celular (con sesión anónima) canjea el código y queda como caja del punto.
create function public.vincular_caja(p_codigo text)
returns public.caja
language plpgsql
security definer
set search_path = ''
as $$
declare
  yo uuid := (select auth.uid());
  k private.codigo_caja;
  c public.caja;
begin
  if yo is null or not exists (select 1 from auth.users where id = yo and is_anonymous) then
    raise exception 'Para vincular este celular como caja, primero cierra la sesión que tiene abierta';
  end if;
  if exists (select 1 from public.caja where usuario_id = yo) then
    raise exception 'Este celular ya está vinculado como caja';
  end if;
  delete from private.codigo_caja
   where codigo = upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g')) and expira > now()
  returning * into k;
  if k.codigo is null then
    raise exception 'Ese código no sirve o ya venció. Pide uno nuevo en la web.';
  end if;
  insert into public.caja (negocio_id, punto_id, usuario_id, nombre)
  values (k.negocio_id, k.punto_id, yo, k.nombre)
  returning * into c;
  return c;
end
$$;

-- Entrar con el PIN. No lanza error al fallar (se perdería la cuenta de intentos): responde {ok, error}.
create function public.iniciar_turno(p_cajero bigint, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja(false);
  h text;
begin
  if c.bloqueada_hasta > now() then
    return jsonb_build_object('ok', false, 'error', 'Demasiados intentos. Espera unos minutos.',
                              'segundos', ceil(extract(epoch from c.bloqueada_hasta - now())));
  end if;

  select p.hash into h
    from public.cajero j
    join private.cajero_pin p on p.cajero_id = j.id
   where j.id = p_cajero and j.negocio_id = c.negocio_id and j.activo;

  if h is null or coalesce(p_pin, '') !~ '^[0-9]{4}$' or extensions.crypt(p_pin, h) <> h then
    update public.caja
       set intentos = case when intentos + 1 >= 5 then 0 else intentos + 1 end,
           bloqueada_hasta = case when intentos + 1 >= 5 then now() + interval '5 minutes' end
     where id = c.id;
    return jsonb_build_object('ok', false, 'error', 'PIN incorrecto');
  end if;

  update public.caja
     set cajero_id = p_cajero, turno_desde = now(), intentos = 0, bloqueada_hasta = null
   where id = c.id;
  return jsonb_build_object('ok', true);
end
$$;

create function public.terminar_turno()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.caja set cajero_id = null, turno_desde = null where usuario_id = (select auth.uid());
$$;

create function public.caja_vender(p_items jsonb, p_metodo public.metodo_pago)
returns public.pedido
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja();
begin
  return private.venta(c.negocio_id, c.punto_id, p_items, p_metodo, null, c.cajero_id);
end
$$;

-- El cajero anula solo ventas de su punto que todavía no entraron en un cierre.
create function public.caja_anular(p_pedido bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja();
  v_fecha timestamptz;
begin
  select fecha into v_fecha from public.pedido where id = p_pedido and punto_id = c.punto_id;
  if v_fecha is null then
    raise exception 'Esa venta no es de este punto';
  end if;
  if v_fecha < private.desde_cierre(c.punto_id) then
    raise exception 'Esa venta ya entró en un cierre de caja. Pídele al dueño que la anule.';
  end if;
  perform private.anular(p_pedido, c.cajero_id);
end
$$;

-- Entrada de inventario en el punto de la caja (llegó el proveedor). Solo suma.
create function public.caja_entrada(p_insumo bigint, p_cantidad numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja();
begin
  if p_cantidad is null or p_cantidad <= 0 or p_cantidad > 1000000 then
    raise exception 'Escribe una cantidad mayor que 0';
  end if;
  if not exists (select 1 from public.insumo where id = p_insumo and negocio_id = c.negocio_id) then
    raise exception 'Ese insumo no existe';
  end if;
  perform private.mover_stock(c.negocio_id, c.punto_id,
    jsonb_build_array(jsonb_build_object('insumo_id', p_insumo, 'delta', p_cantidad)));
end
$$;

-- Cierre de caja: lo puede hacer la caja (cajero en turno, su punto) o el dueño (cualquier punto suyo).
-- Cubre desde el último cierre de hoy en ese punto (o la medianoche) hasta ahora.
create function public.cerrar_caja(p_contado numeric, p_nota text default '', p_punto bigint default null)
returns public.cierre
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.caja;
  v_negocio bigint;
  v_punto bigint;
  v_cajero bigint;
  v_quien text;
  v_desde timestamptz;
  v_hasta timestamptz;
  r public.cierre;
begin
  if p_contado is null or p_contado < 0 then
    raise exception 'Escribe cuánto efectivo contaste';
  end if;

  if exists (select 1 from public.caja where usuario_id = (select auth.uid())) then
    c := private.mi_caja();
    v_negocio := c.negocio_id;
    v_punto := c.punto_id;
    v_cajero := c.cajero_id;
    select nombre into v_quien from public.cajero where id = v_cajero;
  else
    select negocio_id into v_negocio from public.punto where id = p_punto;
    if v_negocio is null or v_negocio not in (select private.mis_negocios()) then
      raise exception 'No puedes cerrar la caja de ese punto';
    end if;
    v_punto := p_punto;
    v_quien := coalesce((select email from auth.users where id = (select auth.uid())), 'Dueño');
  end if;

  -- Mismo bloqueo que las ventas: ninguna queda a medias entre este cierre y el siguiente
  perform 1 from public.negocio where id = v_negocio for update;
  v_desde := private.desde_cierre(v_punto);
  v_hasta := clock_timestamp();

  with ventas as (
    select metodo, total from public.pedido
     where punto_id = v_punto and fecha >= v_desde and fecha < v_hasta and estado <> 'anulado'
  ), anuladas as (
    select total from public.pedido
     where punto_id = v_punto and anulado_en >= v_desde and anulado_en < v_hasta
  )
  insert into public.cierre (negocio_id, punto_id, cajero_id, hecho_por, desde, hasta, ventas, total, por_metodo,
                             efectivo_esperado, efectivo_contado, anuladas, anulado_total, nota)
  select v_negocio, v_punto, v_cajero, v_quien, v_desde, v_hasta,
         (select count(*) from ventas),
         (select coalesce(sum(total), 0) from ventas),
         (select coalesce(jsonb_object_agg(metodo, s), '{}') from (select metodo, sum(total) s from ventas group by metodo) m),
         (select coalesce(sum(total), 0) from ventas where metodo = 'efectivo'),
         p_contado,
         (select count(*) from anuladas),
         (select coalesce(sum(total), 0) from anuladas),
         left(trim(coalesce(p_nota, '')), 500)
  returning * into r;
  return r;
end
$$;

revoke execute on function
  public.guardar_cajero(bigint, bigint, text, text, boolean),
  public.crear_codigo_caja(bigint, text),
  public.vincular_caja(text),
  public.iniciar_turno(bigint, text),
  public.terminar_turno(),
  public.caja_vender(jsonb, public.metodo_pago),
  public.caja_anular(bigint),
  public.caja_entrada(bigint, numeric),
  public.cerrar_caja(numeric, text, bigint)
  from public, anon;
grant execute on function
  public.guardar_cajero(bigint, bigint, text, text, boolean),
  public.crear_codigo_caja(bigint, text),
  public.vincular_caja(text),
  public.iniciar_turno(bigint, text),
  public.terminar_turno(),
  public.caja_vender(jsonb, public.metodo_pago),
  public.caja_anular(bigint),
  public.caja_entrada(bigint, numeric),
  public.cerrar_caja(numeric, text, bigint)
  to authenticated;
