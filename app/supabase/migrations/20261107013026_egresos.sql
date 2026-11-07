-- Egresos: lo que paga el negocio (proveedores, arriendo, servicios, nómina…).
-- Si el egreso es una compra de un insumo con cantidad, esa cantidad entra al inventario del punto (y sale si se borra).
-- Solo el dueño y los administradores; la caja del celular no ve ni registra egresos.

create table public.egreso (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  -- null = gasto del negocio en general (no de un punto)
  punto_id bigint,
  fecha date not null,
  concepto text not null check (length(trim(concepto)) between 1 and 120),
  categoria text not null check (categoria in
    ('materia_prima', 'bebidas', 'arriendo', 'servicios', 'nomina', 'empaques_aseo', 'publicidad', 'mantenimiento', 'otros')),
  proveedor text not null default '' check (length(proveedor) <= 80),
  valor numeric(12, 2) not null check (valor > 0),
  metodo public.metodo_pago not null,
  insumo_id bigint,
  cantidad numeric(14, 3) check (cantidad > 0),
  nota text not null default '' check (length(nota) <= 300),
  creado_en timestamptz not null default now(),
  foreign key (punto_id, negocio_id) references public.punto (id, negocio_id) on delete set null (punto_id),
  foreign key (insumo_id, negocio_id) references public.insumo (id, negocio_id) on delete set null (insumo_id),
  -- Compra de insumo: lleva cantidad y punto (para saber a qué inventario entra)
  check ((insumo_id is null) = (cantidad is null)),
  check (insumo_id is null or punto_id is not null)
);
create index egreso_negocio_fecha_idx on public.egreso (negocio_id, fecha desc);
create index egreso_punto_id_idx on public.egreso (punto_id);
create index egreso_insumo_id_idx on public.egreso (insumo_id);

-- Compras de insumos ↔ inventario. security invoker: el dueño mueve el stock de sus propios puntos.
create function private.egreso_stock()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.insumo_id is not null and old.punto_id is not null then
    perform private.mover_stock(old.negocio_id, old.punto_id,
      jsonb_build_array(jsonb_build_object('insumo_id', old.insumo_id, 'delta', -old.cantidad)));
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.insumo_id is not null and new.punto_id is not null then
    perform private.mover_stock(new.negocio_id, new.punto_id,
      jsonb_build_array(jsonb_build_object('insumo_id', new.insumo_id, 'delta', new.cantidad)));
  end if;
  return null;
end
$$;
revoke execute on function private.egreso_stock() from public, anon;

create trigger egreso_stock
  after insert or update of insumo_id, cantidad, punto_id or delete on public.egreso
  for each row execute function private.egreso_stock();

revoke all on public.egreso from anon;
grant select, insert, update, delete on public.egreso to authenticated;
alter table public.egreso enable row level security;

create policy egreso_dueno on public.egreso
  for all to authenticated
  using (negocio_id in (select private.mis_negocios()))
  with check (negocio_id in (select private.mis_negocios()));

alter publication supabase_realtime add table public.egreso;
