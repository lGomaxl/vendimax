-- Correcciones de la revisión de seguridad automática (2026-11-07):
--   1. La venta toma nombre y precio del producto en la base de datos (antes confiaba en el precio que mandaba la app:
--      un cajero que manipulara la app podía registrar una pizza de $13.000 en $1.000).
--   2. PIN del cajero: bloqueo que crece en el celular (5 min → 30 min → 2 h) y bloqueo del cajero tras 10 fallos
--      seguidos, hasta que el dueño le ponga un PIN nuevo.
--   3. Tarjeta pública (QR): con solo el celular ya no se ve el nombre completo, el celular ni el historial de compras;
--      solo el primer nombre y los conteos para pintar los sellos.

-- ───────────── 1. Venta con precios del servidor ─────────────

create or replace function private.venta(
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
  v_items jsonb;
  v_total numeric;
  v_pedidos integer;
  v_validos integer;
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
  select * into n from public.negocio where id = p_negocio for update;
  if not found then
    raise exception 'Negocio no encontrado';
  end if;

  -- Nombre y precio salen del catálogo, nunca de la app
  select jsonb_agg(jsonb_build_object('productoId', pr.id, 'nombre', pr.nombre,
                                      'cantidad', (it.v ->> 'cantidad')::integer, 'precioUnit', pr.precio)
                   order by it.i),
         sum((it.v ->> 'cantidad')::integer * pr.precio),
         count(*)
    into v_items, v_total, v_validos
    from jsonb_array_elements(p_items) with ordinality it(v, i)
    join public.producto pr on pr.id = (it.v ->> 'productoId')::bigint and pr.negocio_id = p_negocio and pr.activo;
  v_pedidos := jsonb_array_length(p_items);
  if v_validos is distinct from v_pedidos then
    raise exception 'Uno de los productos ya no está disponible. Actualiza la página e inténtalo otra vez.';
  end if;

  insert into public.pedido (negocio_id, punto_id, cajero_id, numero, fecha, estado, metodo, items, total, cliente_id, codigo)
  values (
    p_negocio,
    p_punto,
    p_cajero,
    n.prefijo || '-' || n.siguiente_numero,
    clock_timestamp(),
    'entregado',
    p_metodo,
    v_items,
    v_total,
    p_cliente,
    case when p_cliente is null and v_total >= coalesce((n.fidelidad ->> 'minimo')::numeric, 0)
      then private.nuevo_codigo(p_negocio) end
  )
  returning * into p;

  update public.negocio set siguiente_numero = siguiente_numero + 1 where id = p_negocio;
  perform private.mover_stock(p_negocio, p_punto, private.consumo(p_negocio, v_items, -1));
  return p;
end
$$;

-- ───────────── 2. PIN: bloqueos que crecen ─────────────

alter table public.caja add column bloqueos integer not null default 0;
alter table public.cajero add column bloqueado boolean not null default false;
alter table private.cajero_pin add column fallos integer not null default 0;

create or replace function public.iniciar_turno(p_cajero bigint, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja(false);
  j public.cajero;
  h text;
  v_fallos integer;
begin
  if c.bloqueada_hasta > now() then
    return jsonb_build_object('ok', false, 'error', 'Demasiados intentos. Espera unos minutos.',
                              'segundos', ceil(extract(epoch from c.bloqueada_hasta - now())));
  end if;

  select * into j from public.cajero where id = p_cajero and negocio_id = c.negocio_id and activo;
  if found and j.bloqueado then
    return jsonb_build_object('ok', false, 'error',
      'Este cajero quedó bloqueado por muchos intentos fallidos. El dueño debe ponerle un PIN nuevo en Configuración.');
  end if;
  if found then
    select p.hash into h from private.cajero_pin p where p.cajero_id = j.id;
  end if;

  if h is null or coalesce(p_pin, '') !~ '^[0-9]{4}$' or extensions.crypt(p_pin, h) <> h then
    -- Celular: cada 5 fallos se bloquea, y cada vez por más tiempo (5 min, 30 min, 2 h)
    update public.caja
       set intentos = case when intentos + 1 >= 5 then 0 else intentos + 1 end,
           bloqueos = case when intentos + 1 >= 5 then bloqueos + 1 else bloqueos end,
           bloqueada_hasta = case when intentos + 1 >= 5 then now() + case bloqueos
                                     when 0 then interval '5 minutes'
                                     when 1 then interval '30 minutes'
                                     else interval '2 hours' end end
     where id = c.id;
    -- Cajero: 10 fallos seguidos (en cualquier celular) y queda bloqueado hasta que el dueño le cambie el PIN
    if j.id is not null then
      update private.cajero_pin set fallos = fallos + 1 where cajero_id = j.id returning fallos into v_fallos;
      if v_fallos >= 10 then
        update public.cajero set bloqueado = true where id = j.id;
      end if;
    end if;
    return jsonb_build_object('ok', false, 'error', 'PIN incorrecto');
  end if;

  update private.cajero_pin set fallos = 0 where cajero_id = j.id;
  update public.caja
     set cajero_id = p_cajero, turno_desde = now(), intentos = 0, bloqueos = 0, bloqueada_hasta = null
   where id = c.id;
  return jsonb_build_object('ok', true);
end
$$;

-- Igual que antes, y un PIN nuevo desbloquea al cajero
create or replace function public.guardar_cajero(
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
    on conflict (cajero_id) do update set hash = excluded.hash, fallos = 0;
    update public.cajero set bloqueado = false where id = v_id;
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

-- ───────────── 3. Tarjeta pública sin datos personales ─────────────

-- Lo que ve quien abre la tarjeta con un celular: primer nombre y conteos (los sellos se calculan con ellos).
-- Sin celular, sin apellido, sin fechas ni valores de las compras.
create or replace function private.tarjeta(p_cliente bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'cliente', jsonb_build_object('id', c.id, 'nombre', split_part(trim(c.nombre), ' ', 1), 'canjes', c.canjes),
    'compras', (select count(*) from public.pedido p where p.cliente_id = c.id and p.estado <> 'anulado'),
    'comprasConSello', (
      select count(*) from public.pedido p
       where p.cliente_id = c.id and p.estado <> 'anulado'
         and p.total >= coalesce((n.fidelidad ->> 'minimo')::numeric, 0)
    )
  )
  from public.cliente c
  join public.negocio n on n.id = c.negocio_id
  where c.id = p_cliente;
$$;
