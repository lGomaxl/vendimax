-- Puntos de venta (docs/roles-y-puntos.md, fase 1).
-- Un negocio tiene uno o varios puntos. Cada venta queda en un punto y el inventario (stock de insumos) es por punto.
-- Productos, precios y recetas siguen siendo del negocio.

-- ───────────── Tablas ─────────────

create table public.punto (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  nombre text not null check (length(trim(nombre)) between 1 and 60),
  direccion text not null default '',
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  unique (negocio_id, nombre),
  -- para que stock y ventas solo apunten a puntos del mismo negocio
  unique (id, negocio_id)
);

alter table public.insumo add constraint insumo_id_negocio_key unique (id, negocio_id);

-- Cantidad de cada insumo en cada punto. Si no hay fila, hay 0.
create table public.stock (
  insumo_id bigint not null,
  punto_id bigint not null,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  cantidad numeric(14, 3) not null default 0,
  primary key (insumo_id, punto_id),
  foreign key (insumo_id, negocio_id) references public.insumo (id, negocio_id) on delete cascade,
  foreign key (punto_id, negocio_id) references public.punto (id, negocio_id) on delete cascade
);
create index stock_punto_id_idx on public.stock (punto_id);
create index stock_negocio_id_idx on public.stock (negocio_id);

-- ───────────── Puntos de los negocios que ya existen ─────────────

-- Barona tiene dos: Quintas (donde quedan las ventas y el inventario de hasta hoy) y Restrepo (arranca en 0).
insert into public.punto (negocio_id, nombre)
select id, case when slug = 'barona-pizza' then 'Quintas' else 'Principal' end from public.negocio order by id;

insert into public.stock (insumo_id, punto_id, negocio_id, cantidad)
select i.id, p.id, i.negocio_id, i.stock
  from public.insumo i
  join public.punto p on p.negocio_id = i.negocio_id
 where i.stock <> 0;

insert into public.punto (negocio_id, nombre)
select id, 'Restrepo' from public.negocio where slug = 'barona-pizza';

alter table public.insumo drop column stock;

-- Las ventas existentes quedan en el primer punto de su negocio
alter table public.pedido add column punto_id bigint;
update public.pedido pe
   set punto_id = (select min(p.id) from public.punto p where p.negocio_id = pe.negocio_id);
alter table public.pedido
  alter column punto_id set not null,
  add constraint pedido_punto_fkey foreign key (punto_id, negocio_id) references public.punto (id, negocio_id);
create index pedido_punto_fecha_idx on public.pedido (punto_id, fecha desc);

-- Cada negocio nuevo nace con un punto "Principal" (el dueño le cambia el nombre en Configuración).
create function private.punto_inicial()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.punto (negocio_id, nombre) values (new.id, 'Principal');
  return null;
end
$$;

create trigger negocio_punto_inicial
  after insert on public.negocio
  for each row execute function private.punto_inicial();

-- ───────────── Permisos y RLS ─────────────

revoke all on public.punto, public.stock from anon;
grant select, insert, update, delete on public.punto, public.stock to authenticated;

alter table public.punto enable row level security;
alter table public.stock enable row level security;

create policy punto_mismo_negocio on public.punto
  for all to authenticated
  using (negocio_id in (select private.mis_negocios()))
  with check (negocio_id in (select private.mis_negocios()));

create policy stock_mismo_negocio on public.stock
  for all to authenticated
  using (negocio_id in (select private.mis_negocios()))
  with check (negocio_id in (select private.mis_negocios()));

alter publication supabase_realtime add table public.punto, public.stock;

-- ───────────── Funciones de la caja ─────────────

-- El punto pedido si es del negocio; sin punto (app vieja o negocio de un solo punto), el primero activo.
create function private.punto_de(p_negocio bigint, p_punto bigint)
returns bigint
language plpgsql
stable
set search_path = ''
as $$
declare
  v bigint;
begin
  if p_punto is null then
    select id into v from public.punto where negocio_id = p_negocio and activo order by id limit 1;
  else
    select id into v from public.punto where id = p_punto and negocio_id = p_negocio;
  end if;
  if v is null then
    raise exception 'Ese punto de venta no existe en este negocio';
  end if;
  return v;
end
$$;
revoke execute on function private.punto_de(bigint, bigint) from public, anon;
grant execute on function private.punto_de(bigint, bigint) to authenticated;

-- Suma (o resta) a varios insumos de un punto a la vez. p_cambios: [{"insumo_id": 1, "delta": -120}, …]
create function private.mover_stock(p_negocio bigint, p_punto bigint, p_cambios jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.stock (insumo_id, punto_id, negocio_id, cantidad)
  select i.id, p_punto, p_negocio, sum((c ->> 'delta')::numeric)
    from jsonb_array_elements(p_cambios) c
    join public.insumo i on i.id = (c ->> 'insumo_id')::bigint and i.negocio_id = p_negocio
   group by i.id
  on conflict (insumo_id, punto_id) do update set cantidad = public.stock.cantidad + excluded.cantidad;
$$;
revoke execute on function private.mover_stock(bigint, bigint, jsonb) from public, anon;
grant execute on function private.mover_stock(bigint, bigint, jsonb) to authenticated;

-- Insumos que gasta una lista de ítems según las recetas: [{"insumo_id": 1, "delta": cantidad * signo}, …]
create function private.consumo(p_negocio bigint, p_items jsonb, p_signo integer)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('insumo_id', insumo_id, 'delta', p_signo * gasto)), '[]')
    from (
      select (r ->> 'insumoId')::bigint as insumo_id,
             sum((r ->> 'cantidad')::numeric * (it ->> 'cantidad')::numeric) as gasto
        from jsonb_array_elements(p_items) it
        join public.producto pr on pr.id = (it ->> 'productoId')::bigint and pr.negocio_id = p_negocio
        cross join jsonb_array_elements(pr.receta) r
       group by 1
    ) c;
$$;
revoke execute on function private.consumo(bigint, jsonb, integer) from public, anon;
grant execute on function private.consumo(bigint, jsonb, integer) to authenticated;

drop function public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint);

-- Venta en un punto: número consecutivo del negocio, código de sellos y descuento del inventario de ESE punto.
create function public.registrar_venta(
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
declare
  n public.negocio;
  v_punto bigint;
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
  v_punto := private.punto_de(p_negocio, p_punto);

  select coalesce(sum((it ->> 'cantidad')::numeric * (it ->> 'precioUnit')::numeric), 0)
    into v_total
    from jsonb_array_elements(p_items) it;

  insert into public.pedido (negocio_id, punto_id, numero, estado, metodo, items, total, cliente_id, codigo)
  values (
    p_negocio,
    v_punto,
    n.prefijo || '-' || n.siguiente_numero,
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
  perform private.mover_stock(p_negocio, v_punto, private.consumo(p_negocio, p_items, -1));
  return p;
end
$$;

-- Anular devuelve los insumos al punto donde se vendió (solo ventas hechas en VendiMax).
create or replace function public.anular_pedido(p_pedido bigint)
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
    perform private.mover_stock(p.negocio_id, p.punto_id, private.consumo(p.negocio_id, p.items, 1));
  end if;
end
$$;

drop function public.ajustar_stock(bigint, numeric);

-- Entrada o salida de un insumo en un punto, sin pisar lo que otra caja vendió mientras tanto.
create function public.ajustar_stock(p_insumo bigint, p_delta numeric, p_punto bigint default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_negocio bigint;
begin
  select negocio_id into v_negocio from public.insumo where id = p_insumo;
  if v_negocio is null then
    raise exception 'Ese insumo no existe';
  end if;
  perform private.mover_stock(
    v_negocio,
    private.punto_de(v_negocio, p_punto),
    jsonb_build_array(jsonb_build_object('insumo_id', p_insumo, 'delta', p_delta))
  );
end
$$;

revoke execute on function
  public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint, bigint),
  public.ajustar_stock(bigint, numeric, bigint)
  from public, anon;
grant execute on function
  public.registrar_venta(bigint, jsonb, public.metodo_pago, bigint, bigint),
  public.ajustar_stock(bigint, numeric, bigint)
  to authenticated;

-- ───────────── Subir datos del navegador: ahora con punto ─────────────

-- Igual que antes, pero el stock y las ventas van al punto "Principal" que nace con el negocio.
create or replace function public.importar_negocio(p jsonb)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  d jsonb := p -> 'datos';
  v_negocio bigint;
  v_punto bigint;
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
  select min(id) into v_punto from public.punto where negocio_id = v_negocio;

  for x in select * from jsonb_array_elements(coalesce(d -> 'insumos', '[]')) loop
    insert into public.insumo (negocio_id, nombre, unidad, stock_minimo, costo_unit)
    values (v_negocio, x ->> 'nombre', (x ->> 'unidad')::public.unidad, (x ->> 'stockMinimo')::numeric,
            coalesce((x ->> 'costoUnit')::numeric, 0))
    returning id into nuevo;
    if coalesce((x ->> 'stock')::numeric, 0) <> 0 then
      insert into public.stock (insumo_id, punto_id, negocio_id, cantidad)
      values (nuevo, v_punto, v_negocio, (x ->> 'stock')::numeric);
    end if;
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

  insert into public.pedido (negocio_id, punto_id, numero, fecha, estado, metodo, items, total, origen, cliente_id, codigo)
  select
    v_negocio, v_punto, pe ->> 'numero', (pe ->> 'fecha')::timestamptz, (pe ->> 'estado')::public.estado_pedido,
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
