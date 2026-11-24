-- SQL test fixtures for disposable PostgreSQL CI.
-- Not Supabase staging, and never production. The helper access model mirrors
-- public.pedido role policies in 20261111010000_encargado_de_punto.sql.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema private;
grant usage on schema public to anon, authenticated, service_role;
grant usage on schema private to authenticated;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create table public.punto (
 id bigint primary key,
 negocio_id bigint not null,
 unique (id,negocio_id)
);
create table public.miembro (
 negocio_id bigint not null,
 usuario_id uuid not null,
 punto_id bigint
);
insert into public.punto(id,negocio_id) values (1,1),(5,1),(11,12);
insert into public.miembro(negocio_id,usuario_id,punto_id) values
(1,'00000000-0000-0000-0000-000000000001',null),
(1,'00000000-0000-0000-0000-000000000002',5),
(12,'00000000-0000-0000-0000-000000000003',null);

create function private.mis_negocios() returns setof bigint
language sql stable security definer set search_path='' as $$
 select negocio_id from public.miembro where usuario_id = (select auth.uid())
$$;
create function private.negocios_enteros_ver() returns setof bigint
language sql stable security definer set search_path='' as $$
 select negocio_id from public.miembro
 where usuario_id=(select auth.uid()) and punto_id is null
$$;
create function private.puntos_encargado() returns setof bigint
language sql stable security definer set search_path='' as $$
 select punto_id from public.miembro
 where usuario_id=(select auth.uid()) and punto_id is not null
$$;
grant execute on function private.mis_negocios(), private.negocios_enteros_ver(),
  private.puntos_encargado() to authenticated;
grant select on public.punto to authenticated, service_role;

-- Simular grants heredados de un proyecto con privilegios por defecto amplios.
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role, public;
