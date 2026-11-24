-- Aditiva, solo resultados piloto. No modifica pedido, stock, negocio, ni plan_compras.
-- Aplicar únicamente después de revisar CI y verificar el proyecto de destino.
begin;
create table private.intelligence_publishers (
  usuario_id uuid not null,
  negocio_id bigint not null,
  punto_id bigint not null,
  primary key (usuario_id, negocio_id, punto_id),
  foreign key (punto_id, negocio_id) references public.punto(id, negocio_id) on delete cascade
);
revoke all on private.intelligence_publishers from public, anon, authenticated, service_role;
create table public.intelligence_snapshot (
  negocio_id bigint not null,
  punto_id bigint not null,
  generado_en timestamptz not null,
  publicado_en timestamptz not null default now(),
  reporte jsonb not null,
  primary key (negocio_id,punto_id),
  foreign key (punto_id, negocio_id) references public.punto(id, negocio_id) on delete cascade,
  check (jsonb_typeof(reporte)='object'),
  check (octet_length(reporte::text) <= 1048576)
);
alter table public.intelligence_snapshot enable row level security;
revoke all on public.intelligence_snapshot from public, anon, authenticated, service_role;
grant select on public.intelligence_snapshot to authenticated;
create policy intelligence_snapshot_read on public.intelligence_snapshot for select to authenticated
using (
  intelligence_snapshot.negocio_id in (select private.mis_negocios())
  and (intelligence_snapshot.negocio_id in (select private.negocios_enteros_ver())
       or intelligence_snapshot.punto_id in (select private.puntos_encargado()))
);
-- Sólo la cuenta normal explícitamente autorizada por negocio/punto puede publicar.
-- No service_role, no token compartido, no escritura directa desde el navegador.
create function public.intelligence_publish(p_negocio bigint, p_punto bigint, p_reporte jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  stamp timestamptz;
  previous_stamp timestamptz;
  previous_report jsonb;
begin
  if (select auth.uid()) is null
     or not exists (select 1 from private.intelligence_publishers a
        where a.usuario_id=(select auth.uid()) and a.negocio_id=p_negocio and a.punto_id=p_punto)
     or not exists (select 1 from private.mis_negocios() n(id) where n.id=p_negocio)
     or not (exists (select 1 from private.negocios_enteros_ver() n(id) where n.id=p_negocio)
             or exists (select 1 from private.puntos_encargado() p(id) where p.id=p_punto))
  then raise exception 'Publicador no autorizado' using errcode='42501'; end if;
  if (p_negocio,p_punto) not in ((1,1),(1,5),(12,11))
     or jsonb_typeof(p_reporte) is distinct from 'object'
     or octet_length(p_reporte::text)>1048576
     or p_reporte->>'schema' is distinct from 'vendimax-pilot-3'
     or (p_reporte->>'negocio_id')::bigint is distinct from p_negocio
     or (p_reporte->>'punto_id')::bigint is distinct from p_punto
     or jsonb_typeof(p_reporte->'tickets'->'values') is distinct from 'array'
     or jsonb_typeof(p_reporte->'skus') is distinct from 'array'
     or jsonb_typeof(p_reporte->'ingredients') is distinct from 'array'
     or jsonb_typeof(p_reporte->'associations'->'rules') is distinct from 'array'
     or jsonb_typeof(p_reporte->'summary'->'facts') is distinct from 'array'
     or jsonb_typeof(p_reporte->'research_only') is distinct from 'boolean'
  then raise exception 'Informe inválido'; end if;
  if jsonb_array_length(p_reporte->'skus')>500
     or jsonb_array_length(p_reporte->'ingredients')>500
     or jsonb_array_length(p_reporte->'associations'->'rules')>20
     or jsonb_array_length(p_reporte->'tickets'->'values')>30
  then raise exception 'Informe demasiado grande'; end if;
  -- Restrepo: historial reconstruido; no publicar coocurrencias ni forecast operativo.
  if p_negocio=1 and p_punto=5 then
    if (p_reporte->>'research_only')::boolean is distinct from true
       or jsonb_array_length(p_reporte->'tickets'->'values')<>0
       or jsonb_array_length(p_reporte->'associations'->'rules')<>0
       or exists(select 1 from jsonb_array_elements(p_reporte->'skus') as s(v)
                 where s.v->'values' is distinct from '[]'::jsonb)
    then raise exception 'Restrepo requiere auditoría de procedencia'; end if;
  end if;
  stamp := (p_reporte->>'generated_at')::timestamptz;
  if stamp is null or stamp > now()+interval '5 minutes' or stamp < now()-interval '24 hours'
  then raise exception 'Informe fuera de ventana de publicación'; end if;
  -- Serializar por sucursal, incluso en la primera inserción. Un retry idéntico es inocuo.
  perform pg_advisory_xact_lock(hashtextextended(p_negocio::text||':'||p_punto::text,0));
  select s.generado_en,s.reporte into previous_stamp,previous_report
    from public.intelligence_snapshot s where s.negocio_id=p_negocio and s.punto_id=p_punto;
  if found and stamp<=previous_stamp then
    if stamp=previous_stamp and previous_report=p_reporte then return true; end if;
    raise exception 'Informe anterior o diferente para la misma ejecución';
  end if;
  insert into public.intelligence_snapshot(negocio_id,punto_id,generado_en,reporte)
  values(p_negocio,p_punto,stamp,p_reporte)
  on conflict (negocio_id,punto_id) do update set
    generado_en=excluded.generado_en,publicado_en=now(),reporte=excluded.reporte;
  return true;
end
$$;
revoke all on function public.intelligence_publish(bigint,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.intelligence_publish(bigint,bigint,jsonb) to authenticated;
commit;
