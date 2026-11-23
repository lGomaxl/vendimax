-- REVIEW-ONLY DRAFT: NO APLICAR DIRECTAMENTE EN PRODUCCIÓN.
-- Ubicación intencional: prediccion/sql/, FUERA de app/supabase/migrations/.
-- Requiere prueba RLS, revisión SQL y aprobación del usuario.
-- No altera ni borra pronostico_modelo / pronostico_venta / pronostico_insumo.
-- Depende de private.pronostico_token_valido(text) existente, del Vault y de
-- la FK compuesta public.punto(id,negocio_id).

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
-- IMPORTANTE: probar con usuario de sucursal y con dueño, no solo con administradores.
create policy forecast_run_select on public.forecast_run
  for select to authenticated
  using (
    negocio_id in (select private.mis_negocios())
    and exists (
      select 1 from public.punto p
      where p.id = punto_id and p.negocio_id = negocio_id
    )
  );
create policy forecast_value_select on public.forecast_value
  for select to authenticated
  using (
    negocio_id in (select private.mis_negocios())
    and exists (
      select 1 from public.punto p
      where p.id = punto_id and p.negocio_id = negocio_id
    )
  );

revoke all on public.forecast_run, public.forecast_value from anon, authenticated;
grant select on public.forecast_run, public.forecast_value to authenticated;

-- Escritura controlada por token del job nocturno, NO por session Auth del frontend.
-- Solo runs con proyecciones operativas; las de investigación nunca se publican.
create function public.pronostico_v2_guardar(
  p_token text, p_run jsonb, p_valores jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
  v_tenant bigint;
  v_point bigint;
  v_real_tenant bigint;
  v_key text;
  v_prev public.forecast_run%rowtype;
  v_origen date;
  v_objetivo text;
begin
  if not private.pronostico_token_valido(p_token) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if jsonb_typeof(p_run) is distinct from 'object'
     or jsonb_typeof(p_valores) is distinct from 'array'
     or jsonb_array_length(p_valores) < 1
     or jsonb_array_length(p_valores) > 30 then
    raise exception 'Payload de pronóstico inválido';
  end if;
  v_tenant := (p_run->>'negocio_id')::bigint;
  v_point := (p_run->>'punto_id')::bigint;
  v_key := p_run->>'run_key';
  v_objetivo := p_run->>'objetivo';
  v_origen := (p_run->>'fecha_origen')::date;
  if v_tenant is null or v_point is null or v_key is null
     or v_origen is null or v_objetivo is null then
    raise exception 'Faltan campos obligatorios';
  end if;
  select negocio_id into v_real_tenant
    from public.punto where id = v_point;
  if v_real_tenant is distinct from v_tenant then
    raise exception 'Punto no pertenece al negocio';
  end if;
  if (p_run->>'research_only')::boolean is distinct from false then
    raise exception 'No se publican pronósticos de investigación';
  end if;
  if (p_run->>'estado') not in ('estimacion_preliminar','calculado_no_publicado') then
    raise exception 'Estado no publicable';
  end if;
  if exists (
    select 1
      from jsonb_array_elements(p_valores) v
     where (v->>'dia')::date <= v_origen
        or (v->>'dia')::date > v_origen + interval '30 days'
        or (v->>'esperado')::numeric < 0
  ) then
    raise exception 'Las fechas y valores del horizonte son inválidos';
  end if;
  select * into v_prev from public.forecast_run where run_key = v_key;
  if found and (v_prev.negocio_id, v_prev.punto_id, v_prev.objetivo)
    is distinct from (v_tenant, v_point, v_objetivo) then
    raise exception 'Colisión de run_key entre tenants';
  end if;
  insert into public.forecast_run
    (run_key, negocio_id, punto_id, objetivo, modelo, estado, fecha_origen,
     ultima_venta, dias_observados, dias_muestra, ventana_dias, dataset_hash,
     engine_version, mae_historico, bloques_mae, descripcion, mensaje, disclaimer)
  values
    (v_key, v_tenant, v_point, v_objetivo, p_run->>'modelo',
     p_run->>'estado', v_origen, (p_run->>'ultima_venta')::date,
     (p_run->>'dias_observados')::integer,
     coalesce((p_run->>'dias_muestra')::integer, 0),
     coalesce((p_run->>'ventana_dias')::integer, 14),
     p_run->>'dataset_hash', p_run->>'engine_version',
     (p_run->>'mae_historico')::numeric,
     coalesce((p_run->>'bloques_mae')::integer, 0),
     left(coalesce(p_run->>'descripcion',''),900),
     left(coalesce(p_run->>'mensaje',''),900),
     left(coalesce(p_run->>'disclaimer',''),1200))
  on conflict (run_key) do update
    set generado_en = now(), mensaje = excluded.mensaje,
        descripcion = excluded.descripcion, disclaimer = excluded.disclaimer,
        mae_historico = excluded.mae_historico, bloques_mae = excluded.bloques_mae
  returning id into v_run;
  delete from public.forecast_value where run_id = v_run;
  insert into public.forecast_value
    (run_id, negocio_id, punto_id, objetivo, dia, esperado, minimo, maximo)
  select v_run, v_tenant, v_point, v_objetivo,
         (v->>'dia')::date, (v->>'esperado')::numeric,
         (v->>'minimo')::numeric, (v->>'maximo')::numeric
    from jsonb_array_elements(p_valores) v;
  return v_run;
end
$$;
revoke execute on function public.pronostico_v2_guardar(text,jsonb,jsonb)
  from public, authenticated;
grant execute on function public.pronostico_v2_guardar(text,jsonb,jsonb)
  to anon, service_role;

commit;
