-- REVIEW-ONLY DRAFT: NO APLICAR DIRECTAMENTE EN PRODUCCIÓN.
-- Ubicación intencional: prediccion/sql/, FUERA de app/supabase/migrations/.
-- Requiere prueba RLS, revisión SQL y aprobación del usuario.
-- No altera ni borra pronostico_modelo / pronostico_venta / pronostico_insumo.
-- El main del 23-11 eliminó el antiguo token, las tablas de pronóstico
-- y la función private.pronostico_token_valido(). Este contrato NO los reutiliza.
-- Contiene tablas + RLS + una RPC de escritura transaccional SECURITY INVOKER
-- otorgada ÚNICAMENTE a service_role. NO aplicar a producción sin staging.
-- La clave de servicio vive solo en el job Python y jamás en el frontend.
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
  check (maximo is null or esperado <= maximo),
  check ((minimo is null) = (maximo is null))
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
-- Únicamente el backend puede escribir; el navegador permanece read-only.
grant select, insert on public.forecast_run, public.forecast_value to service_role;

-- La función no es security definer: el caller service_role ejecuta con sus
-- propios permisos y la sentencia completa es transaccional (PostgREST RPC).
-- Valida negocio, sucursal, origen, fechas futuras, idempotencia y contenido.
create function public.forecast_v2_guardar(p_run jsonb, p_valores jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  v_prev public.forecast_run%rowtype;
  v_tenant bigint;
  v_point bigint;
  v_target text;
  v_origin date;
  v_last date;
  v_key text;
  v_hash text;
  v_model text;
  v_status text;
  v_n int;
  v_sample int;
  v_days int;
  v_mae numeric;
  v_mae_folds int;
  v_message text;
  v_description text;
  v_disclaimer text;
  v_row jsonb;
  v_day date;
  v_expected numeric;
  v_low numeric;
  v_high numeric;
  v_index integer;
  v_inserted boolean := false;
begin
  if current_user <> 'service_role' then
    raise exception 'Escritura reservada al servidor' using errcode = '42501';
  end if;
  if jsonb_typeof(p_run) is distinct from 'object'
     or jsonb_typeof(p_valores) is distinct from 'array' then
    raise exception 'Payload debe ser objeto + arreglo';
  end if;
  v_n := jsonb_array_length(p_valores);
  if v_n < 1 or v_n > 30 then
    raise exception 'Horizonte de 1 a 30 días requerido';
  end if;
  v_tenant := (p_run->>'negocio_id')::bigint;
  v_point := (p_run->>'punto_id')::bigint;
  v_target := p_run->>'objetivo';
  v_model := p_run->>'modelo';
  v_status := p_run->>'estado';
  v_key := p_run->>'run_key';
  v_hash := p_run->>'dataset_hash';
  v_origin := (p_run->>'fecha_origen')::date;
  v_last := (p_run->>'ultima_venta')::date;
  v_sample := coalesce((p_run->>'dias_muestra')::integer,0);
  v_days := coalesce((p_run->>'dias_observados')::integer,0);
  v_mae := (p_run->>'mae_historico')::numeric;
  v_mae_folds := coalesce((p_run->>'bloques_mae')::integer,0);
  v_message := coalesce(p_run->>'mensaje','');
  v_description := coalesce(p_run->>'descripcion','');
  v_disclaimer := coalesce(p_run->>'disclaimer','');

  if v_tenant is null or v_point is null or v_tenant <= 0 or v_point <= 0
    or v_target is null or v_target not in ('tickets','unidades','ingresos')
    or v_model is null or v_model not in ('media7','prophet')
    or v_status is null or v_status not in ('estimacion_preliminar','calculado_no_publicado')
    or (p_run->>'research_only')::boolean is distinct from false
    or v_key is null or v_key !~ '^[a-f0-9]{64}
    or nullif(p_run->>'engine_version','') is null
    or length(p_run->>'engine_version') > 40
    or v_origin is null or v_last is null
    or v_last > v_origin or v_days < 3
    or v_sample < 0 or v_sample > 7
    or (v_model='media7' and v_sample < 3)
    or (v_status='estimacion_preliminar' and (v_model <> 'media7' or v_sample >= 7))
    or (v_mae is not null and (v_mae < 0 or v_mae_folds < 3))
    or (v_mae is not null and v_model='media7' and v_sample < 7)
    or length(v_message)>900 or length(v_description)>900 or length(v_disclaimer)>1200
    then
      raise exception 'Metadatos de pronóstico inválidos';
  end if;

  if v_origin < current_date - 7 or v_origin > current_date + 1 then
    raise exception 'El pronóstico es obsoleto o futuro';
  end if;

  if not exists (
    select 1 from public.punto
    where id=v_point and negocio_id=v_tenant
  ) then
    raise exception 'Sucursales y negocios no coinciden';
  end if;

  -- Verificar todos los elementos antes de escribir ninguna fila.
  v_index := 0;
  for v_row in select value from jsonb_array_elements(p_valores) loop
    v_index := v_index + 1;
    if jsonb_typeof(v_row) is distinct from 'object' then
      raise exception 'Fila de valor inválida';
    end if;
    v_day := (v_row->>'dia')::date;
    v_expected := (v_row->>'esperado')::numeric;
    v_low := (v_row->>'minimo')::numeric;
    v_high := (v_row->>'maximo')::numeric;
    if v_day is distinct from (v_origin + v_index)
       or v_expected is null or v_expected < 0
       or (v_low is null) <> (v_high is null)
       or (v_low is not null and (v_low < 0 or v_low > v_expected))
       or (v_high is not null and v_high < v_expected) then
       raise exception 'Horizonte, orden o cantidades inválidos';
    end if;
  end loop;

  -- Solo una invocación crea el run; repetición del MISMO payload es inocua.
  insert into public.forecast_run
    (run_key, negocio_id, punto_id, objetivo, modelo, estado,
     fecha_origen, ultima_venta, dias_observados, dias_muestra,
     ventana_dias, dataset_hash, engine_version, mae_historico,
     bloques_mae, descripcion, mensaje, disclaimer)
  values
    (v_key, v_tenant, v_point, v_target, v_model, v_status,
     v_origin, v_last, v_days, v_sample,
     coalesce((p_run->>'ventana_dias')::int,14), v_hash,
     p_run->>'engine_version',v_mae,v_mae_folds,
     v_description,v_message,v_disclaimer)
  on conflict (run_key) do nothing
  returning id into v_id;

  v_inserted := v_id is not null;
  if not v_inserted then
    select * into v_prev from public.forecast_run where run_key=v_key;
    if not found then
      raise exception 'Conflicto de idempotencia';
    end if;
    v_id := v_prev.id;
    if (v_prev.negocio_id,v_prev.punto_id,v_prev.objetivo,v_prev.modelo,
        v_prev.estado,v_prev.fecha_origen,v_prev.ultima_venta,
        v_prev.dataset_hash,v_prev.engine_version,
        v_prev.dias_observados,v_prev.dias_muestra,v_prev.ventana_dias,
        v_prev.mae_historico,v_prev.bloques_mae,
        v_prev.descripcion,v_prev.mensaje,v_prev.disclaimer)
       is distinct from
       (v_tenant,v_point,v_target,v_model,
        v_status,v_origin,v_last,
        v_hash,p_run->>'engine_version',
        v_days,v_sample,coalesce((p_run->>'ventana_dias')::int,14),
        v_mae,v_mae_folds,v_description,v_message,v_disclaimer) then
      raise exception 'run_key reutilizada con metadatos diferentes';
    end if;
    if (select count(*) from public.forecast_value where run_id=v_id) <> v_n then
      raise exception 'run_key reutilizada con horizonte diferente';
    end if;
  end if;

  v_index := 0;
  for v_row in select value from jsonb_array_elements(p_valores) loop
    v_index := v_index + 1;
    v_day := (v_row->>'dia')::date;
    v_expected := (v_row->>'esperado')::numeric;
    v_low := (v_row->>'minimo')::numeric;
    v_high := (v_row->>'maximo')::numeric;
    if v_inserted then
      insert into public.forecast_value
        (run_id,negocio_id,punto_id,objetivo,dia,esperado,minimo,maximo)
      values (v_id,v_tenant,v_point,v_target,v_day,v_expected,v_low,v_high);
    elsif not exists (
      select 1 from public.forecast_value
      where run_id=v_id and dia=v_day
        and esperado=v_expected
        and minimo is not distinct from v_low
        and maximo is not distinct from v_high
    ) then
      raise exception 'run_key reutilizada con valores diferentes';
    end if;
  end loop;
  return v_id;
end
$$;

revoke execute on function public.forecast_v2_guardar(jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.forecast_v2_guardar(jsonb,jsonb) to service_role;

commit;

    or v_hash is null or v_hash !~ '^[a-f0-9]{64}
    or nullif(p_run->>'engine_version','') is null
    or length(p_run->>'engine_version') > 40
    or v_origin is null or v_last is null
    or v_last > v_origin or v_days < 3
    or v_sample < 0 or v_sample > 7
    or (v_model='media7' and v_sample < 3)
    or (v_status='estimacion_preliminar' and (v_model <> 'media7' or v_sample >= 7))
    or (v_mae is not null and (v_mae < 0 or v_mae_folds < 3))
    or (v_mae is not null and v_model='media7' and v_sample < 7)
    or length(v_message)>900 or length(v_description)>900 or length(v_disclaimer)>1200
    then
      raise exception 'Metadatos de pronóstico inválidos';
  end if;

  if v_origin < current_date - 7 or v_origin > current_date + 1 then
    raise exception 'El pronóstico es obsoleto o futuro';
  end if;

  if not exists (
    select 1 from public.punto
    where id=v_point and negocio_id=v_tenant
  ) then
    raise exception 'Sucursales y negocios no coinciden';
  end if;

  -- Verificar todos los elementos antes de escribir ninguna fila.
  v_index := 0;
  for v_row in select value from jsonb_array_elements(p_valores) loop
    v_index := v_index + 1;
    if jsonb_typeof(v_row) is distinct from 'object' then
      raise exception 'Fila de valor inválida';
    end if;
    v_day := (v_row->>'dia')::date;
    v_expected := (v_row->>'esperado')::numeric;
    v_low := (v_row->>'minimo')::numeric;
    v_high := (v_row->>'maximo')::numeric;
    if v_day is distinct from (v_origin + v_index)
       or v_expected is null or v_expected < 0
       or (v_low is null) <> (v_high is null)
       or (v_low is not null and (v_low < 0 or v_low > v_expected))
       or (v_high is not null and v_high < v_expected) then
       raise exception 'Horizonte, orden o cantidades inválidos';
    end if;
  end loop;

  -- Solo una invocación crea el run; repetición del MISMO payload es inocua.
  insert into public.forecast_run
    (run_key, negocio_id, punto_id, objetivo, modelo, estado,
     fecha_origen, ultima_venta, dias_observados, dias_muestra,
     ventana_dias, dataset_hash, engine_version, mae_historico,
     bloques_mae, descripcion, mensaje, disclaimer)
  values
    (v_key, v_tenant, v_point, v_target, v_model, v_status,
     v_origin, v_last, v_days, v_sample,
     coalesce((p_run->>'ventana_dias')::int,14), v_hash,
     p_run->>'engine_version',v_mae,v_mae_folds,
     v_description,v_message,v_disclaimer)
  on conflict (run_key) do nothing
  returning id into v_id;

  v_inserted := v_id is not null;
  if not v_inserted then
    select * into v_prev from public.forecast_run where run_key=v_key;
    if not found then
      raise exception 'Conflicto de idempotencia';
    end if;
    v_id := v_prev.id;
    if (v_prev.negocio_id,v_prev.punto_id,v_prev.objetivo,v_prev.modelo,
        v_prev.estado,v_prev.fecha_origen,v_prev.ultima_venta,
        v_prev.dataset_hash,v_prev.engine_version,
        v_prev.dias_observados,v_prev.dias_muestra,v_prev.ventana_dias,
        v_prev.mae_historico,v_prev.bloques_mae,
        v_prev.descripcion,v_prev.mensaje,v_prev.disclaimer)
       is distinct from
       (v_tenant,v_point,v_target,v_model,
        v_status,v_origin,v_last,
        v_hash,p_run->>'engine_version',
        v_days,v_sample,coalesce((p_run->>'ventana_dias')::int,14),
        v_mae,v_mae_folds,v_description,v_message,v_disclaimer) then
      raise exception 'run_key reutilizada con metadatos diferentes';
    end if;
    if (select count(*) from public.forecast_value where run_id=v_id) <> v_n then
      raise exception 'run_key reutilizada con horizonte diferente';
    end if;
  end if;

  v_index := 0;
  for v_row in select value from jsonb_array_elements(p_valores) loop
    v_index := v_index + 1;
    v_day := (v_row->>'dia')::date;
    v_expected := (v_row->>'esperado')::numeric;
    v_low := (v_row->>'minimo')::numeric;
    v_high := (v_row->>'maximo')::numeric;
    if v_inserted then
      insert into public.forecast_value
        (run_id,negocio_id,punto_id,objetivo,dia,esperado,minimo,maximo)
      values (v_id,v_tenant,v_point,v_target,v_day,v_expected,v_low,v_high);
    elsif not exists (
      select 1 from public.forecast_value
      where run_id=v_id and dia=v_day
        and esperado=v_expected
        and minimo is not distinct from v_low
        and maximo is not distinct from v_high
    ) then
      raise exception 'run_key reutilizada con valores diferentes';
    end if;
  end loop;
  return v_id;
end
$$;

revoke execute on function public.forecast_v2_guardar(jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.forecast_v2_guardar(jsonb,jsonb) to service_role;

commit;

    or nullif(p_run->>'engine_version','') is null
    or length(p_run->>'engine_version') > 40
    or v_origin is null or v_last is null
    or v_last > v_origin or v_days < 3
    or v_sample < 0 or v_sample > 7
    or (v_model='media7' and v_sample < 3)
    or (v_status='estimacion_preliminar' and (v_model <> 'media7' or v_sample >= 7))
    or (v_mae is not null and (v_mae < 0 or v_mae_folds < 3))
    or (v_mae is not null and v_model='media7' and v_sample < 7)
    or length(v_message)>900 or length(v_description)>900 or length(v_disclaimer)>1200
    then
      raise exception 'Metadatos de pronóstico inválidos';
  end if;

  if v_origin < current_date - 7 or v_origin > current_date + 1 then
    raise exception 'El pronóstico es obsoleto o futuro';
  end if;

  if not exists (
    select 1 from public.punto
    where id=v_point and negocio_id=v_tenant
  ) then
    raise exception 'Sucursales y negocios no coinciden';
  end if;

  -- Verificar todos los elementos antes de escribir ninguna fila.
  v_index := 0;
  for v_row in select value from jsonb_array_elements(p_valores) loop
    v_index := v_index + 1;
    if jsonb_typeof(v_row) is distinct from 'object' then
      raise exception 'Fila de valor inválida';
    end if;
    v_day := (v_row->>'dia')::date;
    v_expected := (v_row->>'esperado')::numeric;
    v_low := (v_row->>'minimo')::numeric;
    v_high := (v_row->>'maximo')::numeric;
    if v_day is distinct from (v_origin + v_index)
       or v_expected is null or v_expected < 0
       or (v_low is null) <> (v_high is null)
       or (v_low is not null and (v_low < 0 or v_low > v_expected))
       or (v_high is not null and v_high < v_expected) then
       raise exception 'Horizonte, orden o cantidades inválidos';
    end if;
  end loop;

  -- Solo una invocación crea el run; repetición del MISMO payload es inocua.
  insert into public.forecast_run
    (run_key, negocio_id, punto_id, objetivo, modelo, estado,
     fecha_origen, ultima_venta, dias_observados, dias_muestra,
     ventana_dias, dataset_hash, engine_version, mae_historico,
     bloques_mae, descripcion, mensaje, disclaimer)
  values
    (v_key, v_tenant, v_point, v_target, v_model, v_status,
     v_origin, v_last, v_days, v_sample,
     coalesce((p_run->>'ventana_dias')::int,14), v_hash,
     p_run->>'engine_version',v_mae,v_mae_folds,
     v_description,v_message,v_disclaimer)
  on conflict (run_key) do nothing
  returning id into v_id;

  v_inserted := v_id is not null;
  if not v_inserted then
    select * into v_prev from public.forecast_run where run_key=v_key;
    if not found then
      raise exception 'Conflicto de idempotencia';
    end if;
    v_id := v_prev.id;
    if (v_prev.negocio_id,v_prev.punto_id,v_prev.objetivo,v_prev.modelo,
        v_prev.estado,v_prev.fecha_origen,v_prev.ultima_venta,
        v_prev.dataset_hash,v_prev.engine_version,
        v_prev.dias_observados,v_prev.dias_muestra,v_prev.ventana_dias,
        v_prev.mae_historico,v_prev.bloques_mae,
        v_prev.descripcion,v_prev.mensaje,v_prev.disclaimer)
       is distinct from
       (v_tenant,v_point,v_target,v_model,
        v_status,v_origin,v_last,
        v_hash,p_run->>'engine_version',
        v_days,v_sample,coalesce((p_run->>'ventana_dias')::int,14),
        v_mae,v_mae_folds,v_description,v_message,v_disclaimer) then
      raise exception 'run_key reutilizada con metadatos diferentes';
    end if;
    if (select count(*) from public.forecast_value where run_id=v_id) <> v_n then
      raise exception 'run_key reutilizada con horizonte diferente';
    end if;
  end if;

  v_index := 0;
  for v_row in select value from jsonb_array_elements(p_valores) loop
    v_index := v_index + 1;
    v_day := (v_row->>'dia')::date;
    v_expected := (v_row->>'esperado')::numeric;
    v_low := (v_row->>'minimo')::numeric;
    v_high := (v_row->>'maximo')::numeric;
    if v_inserted then
      insert into public.forecast_value
        (run_id,negocio_id,punto_id,objetivo,dia,esperado,minimo,maximo)
      values (v_id,v_tenant,v_point,v_target,v_day,v_expected,v_low,v_high);
    elsif not exists (
      select 1 from public.forecast_value
      where run_id=v_id and dia=v_day
        and esperado=v_expected
        and minimo is not distinct from v_low
        and maximo is not distinct from v_high
    ) then
      raise exception 'run_key reutilizada con valores diferentes';
    end if;
  end loop;
  return v_id;
end
$$;

revoke execute on function public.forecast_v2_guardar(jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.forecast_v2_guardar(jsonb,jsonb) to service_role;

commit;
