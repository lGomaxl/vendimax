-- Cobros con el datáfono Mercado Pago Point Smart 2 (API de Orders, modo PDV).
-- La Edge Function `mercadopago` habla con Mercado Pago usando el Access Token (secreto MP_ACCESS_TOKEN).
-- Aquí quedan la terminal asignada a cada punto y cada intento de cobro.
-- Las tablas solo las toca la función (service_role); la app nunca las lee directo.
-- `point_permiso` le dice a la función quién está pidiendo y desde qué punto, con las mismas reglas de la caja.

create table public.point_terminal (
  punto_id bigint primary key references public.punto (id) on delete cascade,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  terminal_id text not null check (terminal_id ~ '^[A-Za-z0-9_]{5,80}$'),
  creado_en timestamptz not null default now()
);

create table public.cobro_point (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  punto_id bigint not null references public.punto (id) on delete cascade,
  terminal_id text not null,
  monto numeric(12, 2) not null check (monto > 0 and monto <= 1000000),
  referencia text not null unique check (referencia ~ '^[A-Za-z0-9_-]{1,64}$'),
  order_id text unique,
  -- creando → created → at_terminal → processed | failed | expired | canceled (o action_required en medio); refunded después
  estado text not null default 'creando'
    check (estado in ('creando', 'created', 'at_terminal', 'action_required', 'processed', 'failed', 'expired', 'canceled', 'refunded', 'error')),
  detalle text,
  tipo_pago text,
  quien text,
  pedido_numero text,
  creado_en timestamptz not null default now(),
  revisado_en timestamptz,
  actualizado_en timestamptz not null default now()
);
create index cobro_point_punto_idx on public.cobro_point (punto_id, creado_en desc);

alter table public.point_terminal enable row level security;
alter table public.cobro_point enable row level security;
revoke all on public.point_terminal, public.cobro_point from anon, authenticated;

-- Quién pide y desde dónde. Lanza error 42501 si no puede manejar la caja de ese punto
-- (el celular de caja siempre usa su propio punto; el computador, el que se le pase).
create or replace function public.point_permiso(p_punto bigint)
returns table (
  negocio_id bigint,
  punto_id bigint,
  quien text,
  pais text,
  estado_negocio text,
  caja_abierta boolean,
  terminal_id text,
  admin boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d record;
begin
  select * into d from private.donde_opero(p_punto);
  return query
    select d.negocio_id, d.punto_id, d.quien, n.pais, n.estado::text,
           private.caja_esta_abierta(d.punto_id), t.terminal_id, private.es_admin()
      from public.negocio n
      left join public.point_terminal t on t.punto_id = d.punto_id
     where n.id = d.negocio_id;
end
$$;

revoke all on function public.point_permiso(bigint) from public, anon;
grant execute on function public.point_permiso(bigint) to authenticated;
