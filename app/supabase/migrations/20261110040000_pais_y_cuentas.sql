-- País del negocio y cuentas para transferencias (2026-11-10).
-- VendiMax empieza a tener negocios en México además de Colombia. El país lo pone el negocio (no el cliente final)
-- y decide moneda, prefijo de WhatsApp, recibo (NIT/RFC) y qué términos y aviso de privacidad ve el cliente.
-- Pagos: la caja queda con 3 formas (efectivo, tarjeta débito/crédito, transferencia). En transferencia se elige a
-- qué cuenta del negocio llegó la plata (pedido.cuenta), de la lista que el dueño registra (negocio.cuentas).
-- Las ventas viejas con nequi/daviplata no se tocan: la app las muestra como "Transferencia · Nequi".

-- Lista de cuentas: arreglo de hasta 12 nombres distintos de 1 a 40 letras
create function private.cuentas_validas(c jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(c) = 'array'
     and jsonb_array_length(c) <= 12
     and not exists (
       select 1 from jsonb_array_elements(c) e
        where jsonb_typeof(e) <> 'string' or length(trim(e #>> '{}')) not between 1 and 40)
     and (select count(distinct lower(trim(e #>> '{}'))) from jsonb_array_elements(c) e) = jsonb_array_length(c)
$$;

alter table public.negocio
  add column pais text not null default 'CO' constraint negocio_pais_valido check (pais in ('CO', 'MX')),
  add column cuentas jsonb not null default '[]'::jsonb constraint negocio_cuentas_validas check (private.cuentas_validas(cuentas));
comment on column public.negocio.pais is 'CO o MX. Lo cambia solo un administrador de VendiMax.';
comment on column public.negocio.cuentas is 'Cuentas del negocio donde recibe transferencias (nombres), en el orden en que salen en la caja.';

-- Los negocios de Colombia arrancan con las tres que pidió el usuario
update public.negocio set cuentas = '["Llave Bre-B", "Nequi", "DaviPlata"]'::jsonb where pais = 'CO';

alter table public.pedido add column cuenta text constraint pedido_cuenta_valida check (cuenta is null or length(cuenta) between 1 and 40);
alter table public.egreso add column cuenta text constraint egreso_cuenta_valida check (cuenta is null or length(cuenta) between 1 and 40);
comment on column public.pedido.cuenta is 'Solo en transferencias: a qué cuenta del negocio llegó la plata.';
comment on column public.egreso.cuenta is 'Solo en transferencias: de qué cuenta del negocio salió la plata.';

-- negocio tiene SELECT por columnas (correo no se lee directo); insert/update son de tabla
grant select (pais, cuentas) on public.negocio to authenticated;

-- El país solo lo cambia un administrador (igual que el estado)
create or replace function private.proteger_estado()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.estado is distinct from old.estado and not (select private.es_admin()) then
    raise exception 'Solo un administrador de VendiMax puede cambiar el estado del negocio';
  end if;
  if new.pais is distinct from old.pais and not (select private.es_admin()) then
    raise exception 'Solo un administrador de VendiMax puede cambiar el país del negocio';
  end if;
  return new;
end
$$;
-- El trigger existente era "before update of estado": sin esto, cambiar solo el país no lo dispararía
drop trigger negocio_proteger_estado on public.negocio;
create trigger negocio_proteger_estado before update of estado, pais on public.negocio
  for each row execute function private.proteger_estado();

-- ───────────── Venta con cuenta ─────────────

drop function public.caja_vender(jsonb, public.metodo_pago);
drop function public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint, bigint);
drop function private.venta(bigint, bigint, jsonb, public.metodo_pago, bigint, bigint);

create function private.venta(p_negocio bigint, p_punto bigint, p_items jsonb, p_metodo public.metodo_pago,
                              p_cliente bigint, p_cajero bigint, p_cuenta text default null)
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
  v_cuenta text := nullif(trim(coalesce(p_cuenta, '')), '');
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
  -- Columnas una por una (correo en null): el usuario ya no puede leer negocio.correo
  select id, nombre, tipo, dueno, telefono, null::text, ciudad, logo, color, sello, prefijo, slug, estado,
         siguiente_numero, fidelidad, creado_en, recibo, pais, cuentas
    into n from public.negocio where id = p_negocio for update;
  if not found then
    raise exception 'Negocio no encontrado';
  end if;

  -- La cuenta solo va en transferencias y tiene que ser una de las registradas por el negocio
  if v_cuenta is not null then
    if p_metodo <> 'transferencia' then
      raise exception 'La cuenta solo se elige en pagos por transferencia';
    end if;
    if not exists (select 1 from jsonb_array_elements_text(n.cuentas) c where c = v_cuenta) then
      raise exception 'Esa cuenta ya no está en la lista del negocio. Actualiza la página e inténtalo otra vez.';
    end if;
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

  insert into public.pedido (negocio_id, punto_id, cajero_id, numero, fecha, estado, metodo, cuenta, items, total, cliente_id, codigo)
  values (
    p_negocio,
    p_punto,
    p_cajero,
    n.prefijo || '-' || n.siguiente_numero,
    clock_timestamp(),
    'entregado',
    p_metodo,
    v_cuenta,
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
revoke all on function private.venta(bigint, bigint, jsonb, public.metodo_pago, bigint, bigint, text) from public, anon;
grant execute on function private.venta(bigint, bigint, jsonb, public.metodo_pago, bigint, bigint, text) to authenticated;

create function public.caja_vender(p_items jsonb, p_metodo public.metodo_pago, p_cuenta text default null)
returns public.pedido
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja();
begin
  return private.venta(c.negocio_id, c.punto_id, p_items, p_metodo, null, c.cajero_id, p_cuenta);
end
$$;
revoke all on function public.caja_vender(jsonb, public.metodo_pago, text) from public, anon;
grant execute on function public.caja_vender(jsonb, public.metodo_pago, text) to authenticated;

create function public.registrar_venta(p_negocio bigint, p_items jsonb, p_metodo public.metodo_pago,
                                       p_cliente bigint default null, p_punto bigint default null,
                                       p_cuenta text default null)
returns public.pedido
language plpgsql
set search_path = ''
as $$
begin
  return private.venta(p_negocio, private.punto_de(p_negocio, p_punto), p_items, p_metodo, p_cliente, null, p_cuenta);
end
$$;
revoke all on function public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint, bigint, text) from public, anon;
grant execute on function public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint, bigint, text) to authenticated;

-- ───────────── Crear negocio propio con país ─────────────

drop function public.crear_mi_negocio(text, text, text, text);
create function public.crear_mi_negocio(p_nombre text, p_tipo text default '', p_ciudad text default '',
                                        p_telefono text default '', p_pais text default 'CO')
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  yo uuid := (select auth.uid());
  nombre text := trim(coalesce(p_nombre, ''));
  v_pais text := upper(coalesce(p_pais, 'CO'));
  base text;
  v_slug text;
  v_prefijo text;
  v_id bigint;
  i integer := 1;
begin
  if yo is null then
    raise exception 'Hay que iniciar sesión';
  end if;
  if exists (select 1 from public.miembro where usuario_id = yo) then
    raise exception 'Tu cuenta ya tiene un negocio';
  end if;
  if length(nombre) not between 2 and 60 then
    raise exception 'El nombre del negocio debe tener entre 2 y 60 letras';
  end if;
  if v_pais not in ('CO', 'MX') then
    raise exception 'País no válido';
  end if;

  -- Link propio: "Pizzería Don José" → pizzeria-don-jose (y -2, -3… si ya existe). Mismas rutas reservadas que la app.
  base := trim(both '-' from regexp_replace(lower(translate(nombre, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun')), '[^a-z0-9]+', '-', 'g'));
  base := left(coalesce(nullif(base, ''), 'negocio'), 40);
  v_slug := base;
  while v_slug in ('assets', 'barona', 'registro', 'api', 'admin') or exists (select 1 from public.negocio where slug = v_slug) loop
    i := i + 1;
    v_slug := base || '-' || i;
  end loop;

  -- Prefijo de los pedidos: 3 primeras letras del nombre (PIZ-1, PIZ-2…)
  v_prefijo := left(upper(regexp_replace(translate(nombre, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '[^A-Za-z]', '', 'g')), 3);
  if length(v_prefijo) < 2 then
    v_prefijo := 'VDM';
  end if;

  insert into public.negocio (nombre, tipo, ciudad, telefono, correo, prefijo, slug, estado, pais, cuentas)
  values (
    nombre,
    left(trim(coalesce(p_tipo, '')), 60),
    left(trim(coalesce(p_ciudad, '')), 60),
    left(trim(coalesce(p_telefono, '')), 30),
    coalesce((select email from auth.users where id = yo), ''),
    v_prefijo,
    v_slug,
    'prueba',
    v_pais,
    -- En Colombia arranca con las billeteras de siempre; en México el dueño registra sus bancos
    case when v_pais = 'CO' then '["Llave Bre-B", "Nequi", "DaviPlata"]'::jsonb else '[]'::jsonb end
  )
  returning id into v_id;

  insert into public.miembro (negocio_id, usuario_id, rol) values (v_id, yo, 'dueno');
  return v_id;
end
$$;
revoke all on function public.crear_mi_negocio(text, text, text, text, text) from public, anon;
grant execute on function public.crear_mi_negocio(text, text, text, text, text) to authenticated;

-- ───────────── Página pública: el país decide términos, aviso de privacidad y moneda ─────────────

create or replace function public.negocio_publico(p_slug text default null, p_id bigint default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', id, 'nombre', nombre, 'slug', slug, 'logo', logo, 'color', color, 'sello', sello,
    'fidelidad', fidelidad, 'pais', pais,
    'contacto', jsonb_build_object(
      'nit', nullif(trim(recibo ->> 'nit'), ''),
      'direccion', nullif(trim(recibo ->> 'direccion'), ''),
      'telefono', nullif(trim(recibo ->> 'telefono'), ''))
  )
  from public.negocio
  where estado <> 'suspendido'
    and ((p_slug is not null and slug = lower(p_slug)) or (p_slug is null and id = p_id));
$$;
