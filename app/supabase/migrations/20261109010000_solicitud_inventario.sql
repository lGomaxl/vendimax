-- Solicitudes de inventario (2026-11-09, pedido del usuario y su socio). En la caja del celular,
-- "Solicitar inventario" reemplaza a "Llegó mercancía":
--   1. El cajero pide insumos y cantidades → solicitud 'pendiente'.
--   2. El jefe (dueño o miembro) la aprueba o la rechaza.
--   3. Cuando llega la mercancía, el jefe confirma lo que compró (cantidad real y, si quiere, el valor)
--      → se suma al inventario del punto. Con valor queda además como egreso (el trigger de egreso suma el stock).
-- Después el bot de Telegram le avisará al jefe y le dejará aprobar y confirmar desde el chat.
-- Nadie escribe la tabla directo: todo pasa por las funciones de abajo.

-- [{"insumoId": 1, "cantidad": 2.5}, …]: 1 a 60 líneas, sin insumos repetidos
create function private.solicitud_items_validos(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'array'
     and jsonb_array_length(p) between 1 and 60
     and not exists (
       select 1 from jsonb_array_elements(p) it
        where jsonb_typeof(it) <> 'object'
           or jsonb_typeof(it -> 'insumoId') <> 'number'
           or jsonb_typeof(it -> 'cantidad') <> 'number'
           or (it ->> 'insumoId')::numeric <> trunc((it ->> 'insumoId')::numeric)
           or (it ->> 'cantidad')::numeric not between 0.001 and 1000000)
     and (select count(distinct it ->> 'insumoId') from jsonb_array_elements(p) it) = jsonb_array_length(p)
$$;

create table public.solicitud (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  punto_id bigint not null,
  cajero_id bigint,
  -- caja = la pidió un cajero; aviso = la creó el aviso automático de poco stock (bot, más adelante)
  origen text not null default 'caja' check (origen in ('caja', 'aviso')),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aprobada', 'rechazada', 'comprada')),
  items jsonb not null check (private.solicitud_items_validos(items)),
  -- Lo que de verdad llegó, al confirmar: [{"insumoId", "cantidad", "valor"}]
  recibido jsonb,
  nota text not null default '' check (length(nota) <= 300),
  creado_en timestamptz not null default now(),
  respondida_en timestamptz,
  respondida_por text,
  comprada_en timestamptz,
  foreign key (punto_id, negocio_id) references public.punto (id, negocio_id) on delete cascade,
  foreign key (cajero_id, negocio_id) references public.cajero (id, negocio_id) on delete set null (cajero_id)
);
create index solicitud_negocio_idx on public.solicitud (negocio_id, creado_en desc);
create index solicitud_punto_idx on public.solicitud (punto_id, creado_en desc);

revoke all on public.solicitud from anon, authenticated;
grant select on public.solicitud to authenticated;
alter table public.solicitud enable row level security;

-- El dueño y el equipo ven todas las de sus negocios; la caja, las de su punto de los últimos 7 días
create policy solicitud_dueno on public.solicitud
  for select to authenticated
  using (negocio_id in (select private.mis_negocios()));
create policy solicitud_caja on public.solicitud
  for select to authenticated
  using (punto_id = (select private.caja_punto()) and creado_en >= now() - interval '7 days');

alter publication supabase_realtime add table public.solicitud;

-- Las líneas deben ser insumos de ese negocio
create function private.insumos_del_negocio(p_negocio bigint, p jsonb) returns boolean
language sql stable set search_path = '' as $$
  select not exists (
    select 1 from jsonb_array_elements(p) it
     where not exists (select 1 from public.insumo i
                        where i.id = (it ->> 'insumoId')::bigint and i.negocio_id = p_negocio))
$$;
revoke execute on function private.insumos_del_negocio(bigint, jsonb) from public, anon, authenticated;

-- 1. El cajero pide (celular vinculado y con turno). Máximo 10 pendientes por punto.
create function public.caja_solicitar(p_items jsonb, p_nota text default '')
returns public.solicitud
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja();
  s public.solicitud;
begin
  if not private.solicitud_items_validos(p_items) then
    raise exception 'Elige al menos un insumo con una cantidad mayor que 0';
  end if;
  if not private.insumos_del_negocio(c.negocio_id, p_items) then
    raise exception 'Uno de los insumos ya no existe';
  end if;
  if (select count(*) from public.solicitud where punto_id = c.punto_id and estado = 'pendiente') >= 10 then
    raise exception 'Ya hay 10 solicitudes esperando al jefe. Espera a que responda alguna.';
  end if;
  insert into public.solicitud (negocio_id, punto_id, cajero_id, items, nota)
  values (c.negocio_id, c.punto_id, c.cajero_id, p_items, left(trim(coalesce(p_nota, '')), 300))
  returning * into s;
  return s;
end
$$;
revoke execute on function public.caja_solicitar(jsonb, text) from public, anon;
grant execute on function public.caja_solicitar(jsonb, text) to authenticated;

-- Quién responde, tal como se muestra (correo del jefe)
create function private.quien_soy() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select email from auth.users where id = (select auth.uid())), 'equipo');
$$;
revoke execute on function private.quien_soy() from public, anon, authenticated;

-- 2. El jefe aprueba o rechaza una pendiente
create function public.responder_solicitud(p_id bigint, p_aprobar boolean)
returns public.solicitud
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.solicitud;
begin
  select * into s from public.solicitud
   where id = p_id and negocio_id in (select private.negocios_operables())
   for update;
  if not found then
    raise exception 'Esa solicitud no existe';
  end if;
  if s.estado <> 'pendiente' then
    raise exception 'Esa solicitud ya fue respondida';
  end if;
  update public.solicitud
     set estado = case when p_aprobar then 'aprobada' else 'rechazada' end,
         respondida_en = now(), respondida_por = private.quien_soy()
   where id = p_id
  returning * into s;
  return s;
end
$$;
revoke execute on function public.responder_solicitud(bigint, boolean) from public, anon;
grant execute on function public.responder_solicitud(bigint, boolean) to authenticated;

-- 3. El jefe confirma lo que llegó: [{"insumoId", "cantidad" (0 = no llegó), "valor" (0 = sin valor)}].
--    Cada línea con cantidad suma al inventario del punto; si trae valor, entra como egreso de materia prima.
create function public.confirmar_compra(p_id bigint, p_recibido jsonb, p_proveedor text default '',
                                        p_metodo public.metodo_pago default 'efectivo')
returns public.solicitud
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.solicitud;
  it jsonb;
  q numeric;
  v numeric;
  nombre text;
  hoy date := (now() at time zone 'America/Bogota')::date;
begin
  select * into s from public.solicitud
   where id = p_id and negocio_id in (select private.negocios_operables())
   for update;
  if not found then
    raise exception 'Esa solicitud no existe';
  end if;
  if s.estado not in ('pendiente', 'aprobada') then
    raise exception 'Esa solicitud ya está cerrada';
  end if;
  if jsonb_typeof(p_recibido) <> 'array' or jsonb_array_length(p_recibido) not between 1 and 60
     or exists (select 1 from jsonb_array_elements(p_recibido) x
                 where jsonb_typeof(x) <> 'object'
                    or jsonb_typeof(x -> 'insumoId') <> 'number'
                    or jsonb_typeof(x -> 'cantidad') <> 'number'
                    or jsonb_typeof(coalesce(x -> 'valor', '0'::jsonb)) <> 'number'
                    or (x ->> 'cantidad')::numeric not between 0 and 1000000
                    or coalesce((x ->> 'valor')::numeric, 0) not between 0 and 100000000)
     or (select count(distinct x ->> 'insumoId') from jsonb_array_elements(p_recibido) x) <> jsonb_array_length(p_recibido)
     or not exists (select 1 from jsonb_array_elements(p_recibido) x where (x ->> 'cantidad')::numeric > 0) then
    raise exception 'Revisa las cantidades: al menos una debe ser mayor que 0';
  end if;
  if not private.insumos_del_negocio(s.negocio_id, p_recibido) then
    raise exception 'Uno de los insumos ya no existe';
  end if;

  for it in select * from jsonb_array_elements(p_recibido) loop
    q := (it ->> 'cantidad')::numeric;
    v := round(coalesce((it ->> 'valor')::numeric, 0), 2);
    continue when q <= 0;
    if v > 0 then
      select i.nombre into nombre from public.insumo i where i.id = (it ->> 'insumoId')::bigint;
      -- El trigger private.egreso_stock suma la cantidad al punto
      insert into public.egreso (negocio_id, punto_id, fecha, concepto, categoria, proveedor, valor, metodo,
                                 insumo_id, cantidad, nota)
      values (s.negocio_id, s.punto_id, hoy, left('Compra: ' || nombre, 120), 'materia_prima',
              left(trim(coalesce(p_proveedor, '')), 80), v, p_metodo,
              (it ->> 'insumoId')::bigint, q, 'Solicitud de inventario #' || s.id);
    else
      perform private.mover_stock(s.negocio_id, s.punto_id,
        jsonb_build_array(jsonb_build_object('insumo_id', (it ->> 'insumoId')::bigint, 'delta', q)));
    end if;
  end loop;

  update public.solicitud
     set estado = 'comprada', recibido = p_recibido, comprada_en = now(),
         respondida_en = coalesce(respondida_en, now()),
         respondida_por = coalesce(respondida_por, private.quien_soy())
   where id = p_id
  returning * into s;
  return s;
end
$$;
revoke execute on function public.confirmar_compra(bigint, jsonb, text, public.metodo_pago) from public, anon;
grant execute on function public.confirmar_compra(bigint, jsonb, text, public.metodo_pago) to authenticated;
