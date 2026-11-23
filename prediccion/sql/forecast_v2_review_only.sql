-- REVIEW-ONLY DRAFT: NO APLICAR DIRECTAMENTE EN PRODUCCIÓN.
-- Ubicación intencional: prediccion/sql/, FUERA de app/supabase/migrations/.
-- Requiere prueba RLS, revisión SQL y aprobación del usuario.
-- No altera ni borra pronostico_modelo / pronostico_venta / pronostico_insumo.
-- El main del 23-11 eliminó el antiguo token, las tablas de pronóstico
-- y la función private.pronostico_token_valido(). Este contrato NO los reutiliza.
-- Esta fase define solamente tablas+RLS de LECTURA. La función de escritura
-- idempotente se diseñará después, con credencial server-side y pruebas RLS
-- en staging; nunca debe estar disponible para el navegador ni vía anon.
-- Antes de ejecutar: inspeccionar las policies de punto, miembro y roles.

begin;

create table public.forecast_run (
  id uuid primary key default gen_random_uuid(),
  run_key text not null unique check (length(run_key) between 16 and 180),
  negocio_id bigint not null,
  punto_id bigint not null,
  objetivo text not null check (objetivo in ('tickets','unidades','ingresos')),
  modelo text not null check (modelo in ('media7','prophet')),
  estado text not null check (estado in ('estimacion_preliminar','calculado_no_publicado')),
  research_only boolean not null default false check (research_only = false),
  fecha_origen date not null,
  generado_en timestamptz not null default now(),
  ultima_venta date not null,
  dias_observados integer not null check (dias_observados >= 3),
  dias_muestra integer not null default 0 check (dias_muestra between 0 and 7),
  ventana_dias integer not null default 14 check (ventana_dias between 1 and 90),
  dataset_hash text not null check (dataset_hash ~ '^[a-f0-9]{64}$'),
  engine_version text not null check (length(engine_version) between 1 and 40),
  mae_historico numeric(14,4) check (mae_historico is null or mae_historico >= 0),
  bloques_mae integer not null default 0 check (bloques_mae >= 0),
  descripcion text not null default '' check (length(descripcion) <= 900),
  mensaje text not null default '' check (length(mensaje) <= 900),
  disclaimer text not null default '' check (length(disclaimer) <= 1200),
  -- FK con tenant para que no se pueda crear run de otro negocio usando su punto.
  foreign key (punto_id, negocio_id)
    references public.punto(id, negocio_id) on delete cascade,
  unique (id, negocio_id, punto_id, objetivo)
);
create index forecast_run_latest_idx
  on public.forecast_run (negocio_id, punto_id, objetivo, generado_en desc);

create table public.forecast_value (
  run_id uuid not null,
  negocio_id bigint not null,
  punto_id bigint not null,
  objetivo text not null check (objetivo in ('tickets','unidades','ingresos')),
  dia date not null,
  esperado numeric(14,4) not null check (esperado >= 0),
  minimo numeric(14,4) check (minimo is null or minimo >= 0),
  maximo numeric(14,4) check (maximo is null or maximo >= 0),
  primary key (run_id, dia),
  foreign key (run_id, negocio_id, punto_id, objetivo)
    references public.forecast_run(id, negocio_id, punto_id, objetivo)
    on delete cascade,
  check (minimo is null or esperado >= minimo),
  check (maximo is null or esperado <= maximo)
);
create index forecast_value_tenant_day_idx
  on public.forecast_value (negocio_id, punto_id, objetivo, dia);

alter table public.forecast_run enable row level security;
alter table public.forecast_value enable row level security;

-- Misma separación de negocio que el MVP más control de acceso visible al punto.
-- IMPORTANTE: como en las políticas de pedido de 20261111010000_encargado_de_punto,
-- los encargados solo ven su punto_id, mientras el dueño puede ver todos.
-- Validar en staging: dueño, encargado, soporte, usuario ajeno y RLS por SELECT.
create policy forecast_run_select on public.forecast_run
  for select to authenticated
  using (
    negocio_id in (select private.mis_negocios())
    and (
      negocio_id in (select private.negocios_enteros_ver())
      or punto_id in (select private.puntos_encargado())
    )
    and exists (
      select 1 from public.punto p
      where p.id = punto_id and p.negocio_id = negocio_id
    )
  );
create policy forecast_value_select on public.forecast_value
  for select to authenticated
  using (
    negocio_id in (select private.mis_negocios())
    and (
      negocio_id in (select private.negocios_enteros_ver())
      or punto_id in (select private.puntos_encargado())
    )
    and exists (
      select 1 from public.punto p
      where p.id = punto_id and p.negocio_id = negocio_id
    )
  );

revoke all on public.forecast_run, public.forecast_value from anon, authenticated;
grant select on public.forecast_run, public.forecast_value to authenticated;

-- Sin función RPC de escritura: la integración se mantiene en modo lectura.
-- Futuro escritor: service_role exclusivo server-side o RPC privada autenticada
-- con permisos mínimos, validación del tenant, transacción e idempotencia.
-- Se recomienda no habilitar ninguna escritura del frontend en estas tablas.


commit;
