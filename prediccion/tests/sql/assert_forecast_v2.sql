-- Executed after staging_fixture.sql and forecast_v2_review_only.sql.
-- This integration test runs in a DISPOSABLE postgres service, not real Supabase.
\set ON_ERROR_STOP on

set role service_role;
do $$
declare
  target record;
  run_data jsonb;
  vals jsonb;
  inserted uuid;
  repeated uuid;
  denied boolean;
  first_run jsonb;
  first_vals jsonb;
begin
  for target in
    select * from (values (1::bigint,1::bigint,'a'::text),
                           (1,5,'b'),(12,11,'c')) t(negocio,punto,k)
  loop
    run_data := jsonb_build_object(
      'run_key',repeat(target.k,64),
      'negocio_id',target.negocio,
      'punto_id',target.punto,
      'objetivo','tickets',
      'modelo','media7',
      'estado','estimacion_preliminar',
      'research_only',false,
      'fecha_origen',current_date::text,
      'ultima_venta',current_date::text,
      'dias_observados',11,'dias_muestra',3,
      'ventana_dias',14,
      'dataset_hash',repeat('f',64),
      'engine_version','forecasting-v2.0.0-experimental',
      'mae_historico',null,'bloques_mae',0,
      'descripcion','Media de tres días',
      'mensaje','Estimación preliminar: 12 pedidos',
      'disclaimer','No es una garantía'
    );
    vals := jsonb_build_array(
      jsonb_build_object('dia',(current_date+1)::text,'esperado',12,'minimo',null,'maximo',null),
      jsonb_build_object('dia',(current_date+2)::text,'esperado',13,'minimo',null,'maximo',null)
    );
    inserted := public.forecast_v2_guardar(run_data,vals);
    repeated := public.forecast_v2_guardar(run_data,vals);
    if inserted is null or repeated is distinct from inserted then
      raise exception 'La escritura no es idempotente';
    end if;
    if target.k='a' then first_run:=run_data; first_vals:=vals; end if;
  end loop;
  if (select count(*) from public.forecast_run) <> 3 or
     (select count(*) from public.forecast_value) <> 6 then
    raise exception 'Conteo de escritura inesperado';
  end if;

  denied := false;
  begin
    perform public.forecast_v2_guardar(
      first_run || jsonb_build_object('run_key',repeat('d',64),'punto_id',11),
      first_vals);
  exception when others then denied:=true; end;
  if not denied then raise exception 'Cruce de negocios permitido'; end if;

  denied := false;
  begin
    perform public.forecast_v2_guardar(
      first_run || jsonb_build_object('run_key',repeat('e',64),'research_only',true),
      first_vals);
  exception when others then denied:=true; end;
  if not denied then raise exception 'Investigación publicada'; end if;

  denied := false;
  begin
    perform public.forecast_v2_guardar(
      first_run || jsonb_build_object('run_key',repeat('f',64),
                                      'fecha_origen',(current_date-10)::text),
      first_vals);
  exception when others then denied:=true; end;
  if not denied then raise exception 'Pronóstico antiguo publicado'; end if;

  denied := false;
  begin
    perform public.forecast_v2_guardar(
      first_run,
      jsonb_build_array(
        jsonb_build_object('dia',(current_date+1)::text,'esperado',99,'minimo',null,'maximo',null),
        jsonb_build_object('dia',(current_date+2)::text,'esperado',13,'minimo',null,'maximo',null)));
  exception when others then denied:=true; end;
  if not denied then raise exception 'Se alteraron valores de un run existente'; end if;

  denied := false;
  begin
    perform public.forecast_v2_guardar(
      first_run || jsonb_build_object('run_key',repeat('0',64)),
      jsonb_build_array(
        jsonb_build_object('dia',(current_date+2)::text,'esperado',12,'minimo',null,'maximo',null)));
  exception when others then denied:=true; end;
  if not denied then raise exception 'Se aceptó un horizonte discontinuo'; end if;

  denied := false;
  begin
    perform public.forecast_v2_guardar(
      first_run || jsonb_build_object('run_key',repeat('9',64),
                                      'ultima_venta',(current_date-8)::text),
      first_vals);
  exception when others then denied:=true; end;
  if not denied then raise exception 'Última venta obsoleta aceptada'; end if;

  denied := false;
  begin
    perform public.forecast_v2_guardar(
      first_run || jsonb_build_object('run_key',repeat('8',64)),
      jsonb_build_array(jsonb_build_object('dia',(current_date+1)::text,
        'esperado','NaN','minimo',null,'maximo',null)));
  exception when others then denied:=true; end;
  if not denied then raise exception 'NaN aceptado'; end if;

  if (select count(*) from public.forecast_run) <> 3 or
     (select count(*) from public.forecast_value) <> 6 then
    raise exception 'Se insertaron datos parciales después de un error';
  end if;
end
$$;
reset role;

-- Dueño del negocio 1 ve sus dos sucursales, pero nunca el negocio 12.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$
begin
 if (select count(*) from public.forecast_run) <> 2 or
    (select count(*) from public.forecast_value) <> 4 then
   raise exception 'Dueño negocio 1: RLS incorrecto';
 end if;
 if has_table_privilege('authenticated','public.forecast_run','INSERT') or
    has_table_privilege('authenticated','public.forecast_value','UPDATE') or
    has_table_privilege('authenticated','public.forecast_run','DELETE') or
    has_table_privilege('authenticated','public.forecast_value','INSERT') or
    has_function_privilege('authenticated','public.forecast_v2_guardar(jsonb,jsonb)','EXECUTE') then
   raise exception 'Frontend tiene acceso de escritura';
 end if;
end
$$;
reset role;

-- Encargado de Restrepo solo ve el punto 5, ni el punto 1 ni otro tenant.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$
begin
 if (select count(*) from public.forecast_run) <> 1 or
    (select count(*) from public.forecast_value) <> 2 or
    (select min(punto_id) from public.forecast_run) <> 5 then
   raise exception 'Encargado: fuga entre sucursales';
 end if;
end
$$;
reset role;

-- Dueño del negocio 12 solo ve su propia sucursal.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
do $$
begin
 if (select count(*) from public.forecast_run) <> 1 or
    (select count(*) from public.forecast_value) <> 2 or
    (select min(negocio_id) from public.forecast_run) <> 12 then
   raise exception 'Dueño negocio 12: RLS incorrecto';
 end if;
end
$$;
reset role;

-- Usuario ajeno o sin miembro: cero filas. Anon: sin SELECT.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
do $$
begin
 if (select count(*) from public.forecast_run) <> 0 or
    (select count(*) from public.forecast_value) <> 0 then
    raise exception 'Usuario sin autorización ve pronósticos';
 end if;
end
$$;
reset role;

do $$
begin
 if has_table_privilege('anon','public.forecast_run','SELECT') or
    has_table_privilege('anon','public.forecast_value','SELECT') or
    has_function_privilege('anon','public.forecast_v2_guardar(jsonb,jsonb)','EXECUTE') then
   raise exception 'Anon tiene permisos indebidos';
 end if;
end
$$;
select 'SQL integration checks passed' as result;
