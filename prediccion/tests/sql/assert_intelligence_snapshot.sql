\set ON_ERROR_STOP on
insert into private.intelligence_publishers values
('00000000-0000-0000-0000-000000000001',1,1),
('00000000-0000-0000-0000-000000000002',1,5),
('00000000-0000-0000-0000-000000000003',12,11);
set role authenticated;
do $$
declare
  a jsonb; rejected boolean; target record;
begin
  for target in select * from (values (1,1,1),(1,5,2),(12,11,3)) t(n,p,u) loop
    perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000'||target.u,false);
    a:=jsonb_build_object('schema','vendimax-pilot-3','negocio_id',target.n,'punto_id',target.p,
       'generated_at',now(),'research_only',target.p=5,'tickets',jsonb_build_object('values','[]'::jsonb),
       'skus','[]'::jsonb,'ingredients','[]'::jsonb,'associations',jsonb_build_object('rules','[]'::jsonb),
       'summary',jsonb_build_object('facts','[]'::jsonb));
    if not public.intelligence_publish(target.n,target.p,a) then raise exception 'publish';end if;
    if not public.intelligence_publish(target.n,target.p,a) then raise exception 'retry';end if;
    rejected:=false;
    begin perform public.intelligence_publish(target.n,target.p,a||jsonb_build_object('generated_at',now()-interval '1 minute'));
    exception when others then rejected:=true;end;
    if not rejected then raise exception 'older update allowed';end if;
  end loop;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
  if (select count(*) from public.intelligence_snapshot)<>1 then raise exception 'manager RLS';end if;
  rejected:=false;
  begin perform public.intelligence_publish(1,1,a); exception when insufficient_privilege then rejected:=true;end;
  if not rejected then raise exception 'publisher scope';end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
  if (select count(*) from public.intelligence_snapshot)<>2 then raise exception 'owner A RLS';end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
  if (select count(*) from public.intelligence_snapshot)<>1 then raise exception 'owner B RLS';end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
  if (select count(*) from public.intelligence_snapshot)<>0 then raise exception 'outsider RLS';end if;
  rejected:=false;
  begin perform public.intelligence_publish(12,11,a);exception when insufficient_privilege then rejected:=true;end;
  if not rejected then raise exception 'unlisted publisher';end if;
  if has_table_privilege('authenticated','public.intelligence_snapshot','INSERT')
     or has_table_privilege('authenticated','public.intelligence_snapshot','UPDATE')
     or has_table_privilege('anon','public.intelligence_snapshot','SELECT')
     or has_function_privilege('anon','public.intelligence_publish(bigint,bigint,jsonb)','EXECUTE')
  then raise exception 'unwanted privileges';end if;
end
$$;
reset role;
select 'intelligence snapshot checks passed';
