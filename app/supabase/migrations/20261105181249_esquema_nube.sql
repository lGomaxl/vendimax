-- VendiMax en la nube: el mismo modelo que la app (src/data/tipos.ts).
-- Multi-negocio: cada fila cuelga de un negocio. Los administradores de la plataforma (private.admin) ven todos;
-- los demás usuarios solo los negocios donde son miembros. Los visitantes sin sesión (página del QR) solo
-- pueden usar las funciones *_publico de abajo, nunca leer tablas.

create schema if not exists private;

-- ───────────── Tipos ─────────────

create type public.estado_negocio as enum ('activo', 'prueba', 'suspendido');
create type public.unidad as enum ('g', 'ml', 'unidad');
create type public.metodo_pago as enum ('efectivo', 'nequi', 'daviplata', 'transferencia', 'tarjeta_credito', 'tarjeta_debito');
create type public.estado_pedido as enum ('pendiente', 'confirmado', 'entregado', 'anulado', 'fiado');
create type public.origen_cliente as enum ('qr', 'manual');

-- ───────────── Negocios y acceso ─────────────

-- Administradores de VendiMax (el usuario y su socio). Fuera del esquema público: no se lee por la API.
create table private.admin (
  usuario_id uuid primary key references auth.users (id) on delete cascade
);

create table public.negocio (
  id bigint generated always as identity primary key,
  nombre text not null check (length(trim(nombre)) > 0),
  tipo text not null default '',
  dueno text not null default '',
  telefono text not null default '',
  correo text not null default '',
  ciudad text not null default '',
  logo text,
  color text,
  sello text,
  prefijo text not null check (length(trim(prefijo)) > 0),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  estado public.estado_negocio not null default 'activo',
  siguiente_numero integer not null default 1 check (siguiente_numero > 0),
  fidelidad jsonb not null default '{"minimo": 0, "meta": 10, "bonoPrimera": 2, "premio": "Un producto gratis"}',
  creado_en timestamptz not null default now()
);

-- Dueños y empleados de cada negocio (para cuando cada negocio tenga su propio acceso).
create table public.miembro (
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  usuario_id uuid not null references auth.users (id) on delete cascade,
  rol text not null default 'dueno',
  creado_en timestamptz not null default now(),
  primary key (negocio_id, usuario_id)
);
create index miembro_usuario_id_idx on public.miembro (usuario_id);

create function private.es_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.admin where usuario_id = (select auth.uid()));
$$;

-- Negocios que puede ver el usuario actual. security definer para no recursar en las políticas de miembro.
create function private.mis_negocios()
returns setof bigint
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.negocio where (select private.es_admin())
  union
  select negocio_id from public.miembro where usuario_id = (select auth.uid());
$$;

revoke execute on function private.es_admin(), private.mis_negocios() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.es_admin(), private.mis_negocios() to authenticated;

-- La app pregunta si quien entró es administrador (para mostrar "Agregar cliente").
create function public.soy_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select private.es_admin();
$$;
revoke execute on function public.soy_admin() from public, anon;
grant execute on function public.soy_admin() to authenticated;

-- ───────────── Catálogo e inventario ─────────────

-- receta: [{"insumoId": 1, "cantidad": 120}, …] (cantidad del insumo que gasta una unidad del producto)
create table public.producto (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  categoria text not null default '',
  imagen text,
  precio numeric(12, 2) not null check (precio >= 0),
  receta jsonb not null default '[]' check (jsonb_typeof(receta) = 'array'),
  activo boolean not null default true,
  creado_en timestamptz not null default now()
);
create index producto_negocio_id_idx on public.producto (negocio_id);

-- stock puede quedar negativo: se vendió más de lo registrado y hay que ajustar.
create table public.insumo (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  unidad public.unidad not null,
  stock numeric(14, 3) not null default 0,
  stock_minimo numeric(14, 3),
  costo_unit numeric(14, 4) not null default 0 check (costo_unit >= 0)
);
create index insumo_negocio_id_idx on public.insumo (negocio_id);

-- ───────────── Clientes (fidelidad) ─────────────

create table public.cliente (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  nombre text not null check (length(trim(nombre)) between 2 and 80),
  telefono text not null,
  telefono_digitos text generated always as (regexp_replace(telefono, '\D', '', 'g')) stored,
  cumple text check (cumple ~ '^\d{2}-\d{2}$'),
  origen public.origen_cliente not null default 'manual',
  canjes integer not null default 0 check (canjes >= 0),
  creado_en timestamptz not null default now(),
  unique (negocio_id, telefono_digitos)
);

-- ───────────── Ventas ─────────────

-- items: [{"productoId": 3, "nombre": "Carnes", "cantidad": 2, "precioUnit": 13000}, …]
-- nombre y precio se copian al vender para que los reportes no cambien al editar el producto.
create table public.pedido (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  numero text not null,
  fecha timestamptz not null default now(),
  estado public.estado_pedido not null default 'entregado',
  metodo public.metodo_pago not null,
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  total numeric(12, 2) not null check (total >= 0),
  origen text,
  cliente_id bigint references public.cliente (id) on delete set null,
  -- Código de un solo uso para que el cliente sume los sellos de esta compra
  codigo text,
  unique (negocio_id, numero),
  unique (negocio_id, codigo)
);
create index pedido_negocio_fecha_idx on public.pedido (negocio_id, fecha desc);
create index pedido_cliente_id_idx on public.pedido (cliente_id);

-- ───────────── Permisos y RLS ─────────────

-- Los visitantes sin sesión no tocan tablas; los usuarios con sesión, solo a través de RLS.
revoke all on public.negocio, public.miembro, public.producto, public.insumo, public.cliente, public.pedido from anon;
grant select, insert, update, delete on public.negocio, public.producto, public.insumo, public.cliente, public.pedido to authenticated;
grant select on public.miembro to authenticated;

alter table public.negocio enable row level security;
alter table public.miembro enable row level security;

-- El "or es_admin" deja ver el negocio recién creado (insert … returning) en la misma instrucción.
create policy negocio_ver on public.negocio
  for select to authenticated
  using ((select private.es_admin()) or id in (select private.mis_negocios()));
create policy negocio_editar on public.negocio
  for update to authenticated
  using (id in (select private.mis_negocios()))
  with check (id in (select private.mis_negocios()));
create policy negocio_crear on public.negocio
  for insert to authenticated
  with check ((select private.es_admin()));
create policy negocio_borrar on public.negocio
  for delete to authenticated
  using ((select private.es_admin()));

create policy miembro_ver on public.miembro
  for select to authenticated
  using (usuario_id = (select auth.uid()) or (select private.es_admin()));

-- Las tablas de adentro: cada quien ve y cambia solo las filas de sus negocios.
do $$
declare
  t text;
begin
  foreach t in array array['producto', 'insumo', 'cliente', 'pedido'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated
         using (negocio_id in (select private.mis_negocios()))
         with check (negocio_id in (select private.mis_negocios()))',
      t || '_mismo_negocio', t
    );
  end loop;
end
$$;

-- ───────────── Códigos de sellos ─────────────

-- 6 caracteres sin letras que se confunden (0/O, 1/I/L), únicos por negocio.
create function private.nuevo_codigo(p_negocio bigint)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alfabeto constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  azar bytea;
  c text;
begin
  loop
    azar := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    c := '';
    for i in 0..5 loop
      c := c || substr(alfabeto, get_byte(azar, i) % length(alfabeto) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.pedido where negocio_id = p_negocio and codigo = c);
  end loop;
  return c;
end
$$;
revoke execute on function private.nuevo_codigo(bigint) from public, anon;
grant execute on function private.nuevo_codigo(bigint) to authenticated;

-- ───────────── Operaciones de la caja (con sesión; RLS aplica) ─────────────

-- Venta completa en un solo paso: número consecutivo, código de sellos y descuento de insumos según la receta.
-- Bloquea el negocio para que dos cajas a la vez no saquen el mismo número.
create function public.registrar_venta(
  p_negocio bigint,
  p_items jsonb,
  p_metodo public.metodo_pago,
  p_cliente bigint default null
)
returns public.pedido
language plpgsql
security invoker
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

  select * into n from public.negocio where id = p_negocio for update;
  if not found then
    raise exception 'Negocio no encontrado';
  end if;

  select coalesce(sum((it ->> 'cantidad')::numeric * (it ->> 'precioUnit')::numeric), 0)
    into v_total
    from jsonb_array_elements(p_items) it;

  insert into public.pedido (negocio_id, numero, estado, metodo, items, total, cliente_id, codigo)
  values (
    p_negocio,
    n.prefijo || '-' || n.siguiente_numero,
    'entregado',
    p_metodo,
    p_items,
    v_total,
    p_cliente,
    -- Sin cliente elegido, la venta que llega al mínimo deja un código para que el cliente sume sus sellos
    case when p_cliente is null and v_total >= coalesce((n.fidelidad ->> 'minimo')::numeric, 0)
      then private.nuevo_codigo(p_negocio) end
  )
  returning * into p;

  update public.negocio set siguiente_numero = siguiente_numero + 1 where id = p_negocio;

  update public.insumo i
     set stock = i.stock - c.gasto
    from (
      select (r ->> 'insumoId')::bigint as insumo_id,
             sum((r ->> 'cantidad')::numeric * (it ->> 'cantidad')::numeric) as gasto
        from jsonb_array_elements(p_items) it
        join public.producto pr on pr.id = (it ->> 'productoId')::bigint and pr.negocio_id = p_negocio
        cross join jsonb_array_elements(pr.receta) r
       group by 1
    ) c
   where i.id = c.insumo_id and i.negocio_id = p_negocio;

  return p;
end
$$;

-- Anular devuelve los insumos solo en ventas hechas en VendiMax: las importadas nunca los descontaron.
create function public.anular_pedido(p_pedido bigint)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  p public.pedido;
begin
  select * into p from public.pedido where id = p_pedido for update;
  if not found or p.estado = 'anulado' then
    return;
  end if;

  update public.pedido set estado = 'anulado' where id = p_pedido;

  if p.origen is null then
    update public.insumo i
       set stock = i.stock + c.gasto
      from (
        select (r ->> 'insumoId')::bigint as insumo_id,
               sum((r ->> 'cantidad')::numeric * (it ->> 'cantidad')::numeric) as gasto
          from jsonb_array_elements(p.items) it
          join public.producto pr on pr.id = (it ->> 'productoId')::bigint and pr.negocio_id = p.negocio_id
          cross join jsonb_array_elements(pr.receta) r
         group by 1
      ) c
     where i.id = c.insumo_id and i.negocio_id = p.negocio_id;
  end if;
end
$$;

-- Suma o resta al stock sin pisar lo que otra caja haya vendido mientras tanto.
create function public.ajustar_stock(p_insumo bigint, p_delta numeric)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.insumo set stock = stock + p_delta where id = p_insumo;
$$;

-- Premio entregado: suma un canje sin pisar otro canje simultáneo.
create function public.canjear_premio(p_cliente bigint)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.cliente set canjes = canjes + 1 where id = p_cliente;
$$;

revoke execute on function
  public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint),
  public.anular_pedido(bigint),
  public.ajustar_stock(bigint, numeric),
  public.canjear_premio(bigint)
  from public, anon;
grant execute on function
  public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint),
  public.anular_pedido(bigint),
  public.ajustar_stock(bigint, numeric),
  public.canjear_premio(bigint)
  to authenticated;

-- ───────────── Subir los datos que estaban en el navegador ─────────────

-- Recibe un negocio con el formato de la app (tipos.ts → Negocio) y lo crea con todo lo de adentro.
-- Los ids del navegador se cambian por los nuevos (recetas, ventas y clientes se re-enlazan).
-- Solo administradores (la política negocio_crear lo exige). Si el link (slug) ya existe, falla y no sube nada.
create function public.importar_negocio(p jsonb)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  d jsonb := p -> 'datos';
  v_negocio bigint;
  mapa_insumo jsonb := '{}';
  mapa_producto jsonb := '{}';
  mapa_cliente jsonb := '{}';
  x jsonb;
  nuevo bigint;
begin
  insert into public.negocio (nombre, tipo, dueno, telefono, correo, ciudad, logo, color, sello, prefijo, slug, estado,
                              siguiente_numero, fidelidad, creado_en)
  values (
    p ->> 'nombre', coalesce(p ->> 'tipo', ''), coalesce(p ->> 'dueno', ''), coalesce(p ->> 'telefono', ''),
    coalesce(p ->> 'correo', ''), coalesce(p ->> 'ciudad', ''), p ->> 'logo', p ->> 'color', p ->> 'sello',
    p ->> 'prefijo', p ->> 'slug', coalesce((p ->> 'estado')::public.estado_negocio, 'activo'),
    greatest(coalesce((d ->> 'siguienteNumero')::integer, 1), 1),
    coalesce(d -> 'fidelidad', '{"minimo": 0, "meta": 10, "bonoPrimera": 2, "premio": "Un producto gratis"}'),
    coalesce((p ->> 'creadoEn')::timestamptz, now())
  )
  returning id into v_negocio;

  for x in select * from jsonb_array_elements(coalesce(d -> 'insumos', '[]')) loop
    insert into public.insumo (negocio_id, nombre, unidad, stock, stock_minimo, costo_unit)
    values (v_negocio, x ->> 'nombre', (x ->> 'unidad')::public.unidad, coalesce((x ->> 'stock')::numeric, 0),
            (x ->> 'stockMinimo')::numeric, coalesce((x ->> 'costoUnit')::numeric, 0))
    returning id into nuevo;
    mapa_insumo := mapa_insumo || jsonb_build_object(x ->> 'id', nuevo);
  end loop;

  for x in select * from jsonb_array_elements(coalesce(d -> 'productos', '[]')) loop
    insert into public.producto (negocio_id, nombre, categoria, imagen, precio, receta, activo)
    values (
      v_negocio, x ->> 'nombre', coalesce(x ->> 'categoria', ''), x ->> 'imagen', (x ->> 'precio')::numeric,
      coalesce((
        select jsonb_agg(jsonb_build_object('insumoId', (mapa_insumo ->> (r ->> 'insumoId'))::bigint, 'cantidad', r -> 'cantidad'))
          from jsonb_array_elements(coalesce(x -> 'receta', '[]')) r
         where mapa_insumo ? (r ->> 'insumoId')
      ), '[]'),
      coalesce((x ->> 'activo')::boolean, true)
    )
    returning id into nuevo;
    mapa_producto := mapa_producto || jsonb_build_object(x ->> 'id', nuevo);
  end loop;

  -- Un celular repetido en el navegador se une al primero
  for x in select * from jsonb_array_elements(coalesce(d -> 'clientes', '[]')) loop
    insert into public.cliente (negocio_id, nombre, telefono, cumple, origen, canjes, creado_en)
    values (v_negocio, x ->> 'nombre', x ->> 'telefono', x ->> 'cumple',
            coalesce((x ->> 'origen')::public.origen_cliente, 'manual'), coalesce((x ->> 'canjes')::integer, 0),
            coalesce((x ->> 'creadoEn')::timestamptz, now()))
    on conflict (negocio_id, telefono_digitos) do nothing
    returning id into nuevo;
    if nuevo is null then
      select id into nuevo from public.cliente
       where negocio_id = v_negocio and telefono_digitos = regexp_replace(x ->> 'telefono', '\D', '', 'g');
    end if;
    mapa_cliente := mapa_cliente || jsonb_build_object(x ->> 'id', nuevo);
    nuevo := null;
  end loop;

  insert into public.pedido (negocio_id, numero, fecha, estado, metodo, items, total, origen, cliente_id, codigo)
  select
    v_negocio, pe ->> 'numero', (pe ->> 'fecha')::timestamptz, (pe ->> 'estado')::public.estado_pedido,
    (pe ->> 'metodo')::public.metodo_pago,
    coalesce((
      select jsonb_agg(it || jsonb_build_object('productoId', (mapa_producto ->> (it ->> 'productoId'))::bigint))
        from jsonb_array_elements(pe -> 'items') it
    ), '[]'),
    (pe ->> 'total')::numeric, pe ->> 'origen', (mapa_cliente ->> (pe ->> 'clienteId'))::bigint, pe ->> 'codigo'
  from jsonb_array_elements(coalesce(d -> 'pedidos', '[]')) pe;

  return v_negocio;
end
$$;
revoke execute on function public.importar_negocio(jsonb) from public, anon;
grant execute on function public.importar_negocio(jsonb) to authenticated;

-- ───────────── Página pública del QR (sin sesión) ─────────────
-- security definer: leen y escriben saltándose RLS, así que cada una valida todo y devuelve solo lo necesario.

-- Lo que ve el cliente final del negocio: nombre, logo, colores y reglas de la tarjeta. Nunca ventas ni contactos.
create function public.negocio_publico(p_slug text default null, p_id bigint default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', id, 'nombre', nombre, 'slug', slug, 'logo', logo, 'color', color, 'sello', sello,
    'fidelidad', fidelidad
  )
  from public.negocio
  where estado <> 'suspendido'
    and ((p_slug is not null and slug = lower(p_slug)) or (p_slug is null and id = p_id));
$$;

-- La tarjeta de un cliente: su nombre y sus propias compras (monto, estado y fecha) para contar los sellos.
create function private.tarjeta(p_cliente bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'cliente', jsonb_build_object('id', c.id, 'nombre', c.nombre, 'telefono', c.telefono, 'canjes', c.canjes,
                                  'creadoEn', c.creado_en, 'origen', c.origen),
    'pedidos', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'total', p.total, 'estado', p.estado, 'fecha', p.fecha,
                                          'clienteId', p.cliente_id))
        from public.pedido p where p.cliente_id = c.id
    ), '[]')
  )
  from public.cliente c where c.id = p_cliente;
$$;
revoke execute on function private.tarjeta(bigint) from public, anon, authenticated;

create function public.tarjeta_publica(p_negocio bigint, p_telefono text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.tarjeta(c.id)
    from public.cliente c
    join public.negocio n on n.id = c.negocio_id and n.estado <> 'suspendido'
   where c.negocio_id = p_negocio
     and c.telefono_digitos = regexp_replace(p_telefono, '\D', '', 'g')
     and length(regexp_replace(p_telefono, '\D', '', 'g')) >= 7;
$$;

-- Registro desde el QR. Si el celular ya existe devuelve esa tarjeta (no crea otra).
create function public.registrar_cliente_publico(p_negocio bigint, p_nombre text, p_telefono text, p_cumple text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  digitos text := regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g');
  v_id bigint;
begin
  if not exists (select 1 from public.negocio where id = p_negocio and estado <> 'suspendido') then
    raise exception 'Negocio no disponible';
  end if;
  if length(digitos) not between 7 and 15 then
    raise exception 'Celular inválido';
  end if;
  if length(trim(coalesce(p_nombre, ''))) not between 2 and 80 then
    raise exception 'Nombre inválido';
  end if;

  insert into public.cliente (negocio_id, nombre, telefono, cumple, origen)
  values (p_negocio, trim(p_nombre), left(trim(p_telefono), 30),
          case when p_cumple ~ '^\d{2}-\d{2}$' then p_cumple end, 'qr')
  on conflict (negocio_id, telefono_digitos) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.cliente where negocio_id = p_negocio and telefono_digitos = digitos;
  end if;
  return private.tarjeta(v_id);
end
$$;

-- El cliente escribe el código que le dio la caja: la venta queda a su nombre y suma sellos.
-- Devuelve {"ok": true} o {"ok": false, "motivo": "…"} con el mismo texto que antes mostraba la app.
create function public.canjear_codigo_publico(p_negocio bigint, p_telefono text, p_codigo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cliente bigint;
  p public.pedido;
  c text := upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  select cl.id into v_cliente
    from public.cliente cl
    join public.negocio n on n.id = cl.negocio_id and n.estado <> 'suspendido'
   where cl.negocio_id = p_negocio
     and cl.telefono_digitos = regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g')
     and length(regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g')) >= 7;
  if v_cliente is null then
    return jsonb_build_object('ok', false, 'motivo', 'No encontramos tu tarjeta.');
  end if;

  select * into p from public.pedido where negocio_id = p_negocio and codigo = c for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'Ese código no existe. Revisa que esté bien escrito.');
  end if;
  if p.estado = 'anulado' then
    return jsonb_build_object('ok', false, 'motivo', 'Esa compra fue anulada.');
  end if;
  if p.cliente_id is not null then
    return jsonb_build_object('ok', false, 'motivo',
      case when p.cliente_id = v_cliente then 'Ya usaste ese código.' else 'Ese código ya lo usó otra persona.' end);
  end if;
  if p.fecha < now() - interval '7 days' then
    return jsonb_build_object('ok', false, 'motivo', 'El código venció (dura 7 días).');
  end if;

  update public.pedido set cliente_id = v_cliente where id = p.id;
  return jsonb_build_object('ok', true, 'numero', p.numero);
end
$$;

revoke execute on function
  public.negocio_publico(text, bigint),
  public.tarjeta_publica(bigint, text),
  public.registrar_cliente_publico(bigint, text, text, text),
  public.canjear_codigo_publico(bigint, text, text)
  from public;
grant execute on function
  public.negocio_publico(text, bigint),
  public.tarjeta_publica(bigint, text),
  public.registrar_cliente_publico(bigint, text, text, text),
  public.canjear_codigo_publico(bigint, text, text)
  to anon, authenticated;

-- ───────────── Tiempo real ─────────────
-- Cuando otra caja vende o alguien se registra con el QR, las demás pantallas se actualizan solas.
alter publication supabase_realtime add table public.negocio, public.producto, public.insumo, public.cliente, public.pedido;
