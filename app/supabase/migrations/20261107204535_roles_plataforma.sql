-- Roles del equipo de VendiMax (definido con el usuario el 2026-11-07). Se manejan desde la página, no desde el código:
--   plataforma → el dueño de VendiMax (el usuario). Puede todo y es el ÚNICO que da y quita roles.
--   completo   → administrador completo (ej. el socio): crea, edita, suspende y borra negocios. No maneja roles.
--   soporte    → ve todos los negocios y ayuda a editarlos (productos, inventario, configuración). NO borra ni crea
--                negocios, NO cambia su estado, NO ve los datos personales de los clientes (nombre, celular).
-- Los roles solo se dan a correos que ya tienen cuenta (no anónimas).

alter table private.admin
  add column rol text not null default 'completo' check (rol in ('plataforma', 'completo', 'soporte')),
  add column asignado_en timestamptz not null default now();

-- Hoy el único administrador es el usuario: pasa a ser el dueño de la plataforma
update private.admin set rol = 'plataforma' where usuario_id = '42673389-f48b-40ce-bc71-95754e119602';
create unique index admin_un_solo_dueno on private.admin (rol) where rol = 'plataforma';

-- Administrador con poder total sobre los negocios (plataforma o completo). Es lo que ya usaban las políticas
-- de crear/borrar negocio, cambiar estado, ver dueños y eliminar_negocio, así que esas quedan igual.
create or replace function private.es_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.admin where usuario_id = (select auth.uid()) and rol in ('plataforma', 'completo'));
$$;

-- Cualquier rol del equipo (incluye soporte): ve todos los negocios
create function private.es_equipo()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.admin where usuario_id = (select auth.uid()));
$$;

create function private.es_dueno_plataforma()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.admin where usuario_id = (select auth.uid()) and rol = 'plataforma');
$$;

-- Negocios que el usuario puede ver y editar: todo el equipo ve todos; el resto, los suyos
create or replace function private.mis_negocios()
returns setof bigint
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.negocio where (select private.es_equipo())
  union
  select negocio_id from public.miembro where usuario_id = (select auth.uid());
$$;

-- Negocios cuyos clientes (datos personales) puede ver: admins y miembros, NO soporte
create function private.negocios_con_clientes()
returns setof bigint
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.negocio where (select private.es_admin())
  union
  select negocio_id from public.miembro where usuario_id = (select auth.uid());
$$;

revoke execute on function private.es_equipo(), private.es_dueno_plataforma(), private.negocios_con_clientes() from public, anon;
grant execute on function private.es_equipo(), private.es_dueno_plataforma(), private.negocios_con_clientes() to authenticated;

drop policy cliente_mismo_negocio on public.cliente;
create policy cliente_mismo_negocio on public.cliente
  for all to authenticated
  using (negocio_id in (select private.negocios_con_clientes()))
  with check (negocio_id in (select private.negocios_con_clientes()));

-- negocio_ver usaba "es_admin or mis_negocios": con soporte, mis_negocios ya cubre todo
drop policy negocio_ver on public.negocio;
create policy negocio_ver on public.negocio
  for select to authenticated
  using ((select private.es_admin()) or id in (select private.mis_negocios()));

-- ───────────── Lo que lee la app ─────────────

-- Rol de quien entró: 'plataforma' | 'completo' | 'soporte' | null (dueño de negocio o caja)
create function public.mi_rol()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select rol from private.admin where usuario_id = (select auth.uid());
$$;
revoke execute on function public.mi_rol() from public, anon;
grant execute on function public.mi_rol() to authenticated;

-- ───────────── Manejo de roles (solo el dueño de la plataforma) ─────────────

create function public.roles_equipo()
returns table (correo text, rol text, asignado_en timestamptz, soy_yo boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.es_dueno_plataforma()) then
    raise exception 'Solo el dueño de VendiMax puede ver los roles' using errcode = '42501';
  end if;
  return query
    select u.email::text, a.rol, a.asignado_en, a.usuario_id = (select auth.uid())
      from private.admin a join auth.users u on u.id = a.usuario_id
     order by a.rol = 'plataforma' desc, a.asignado_en;
end
$$;

create function public.dar_rol(p_correo text, p_rol text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario uuid;
begin
  if not (select private.es_dueno_plataforma()) then
    raise exception 'Solo el dueño de VendiMax puede dar roles' using errcode = '42501';
  end if;
  if p_rol not in ('completo', 'soporte') then
    raise exception 'Rol no válido';
  end if;
  select id into v_usuario
    from auth.users
   where lower(email) = lower(trim(coalesce(p_correo, ''))) and not is_anonymous;
  if v_usuario is null then
    raise exception 'Ese correo no tiene cuenta en VendiMax. Pídele que se registre primero.';
  end if;
  if v_usuario = (select auth.uid()) then
    raise exception 'No puedes cambiar tu propio rol';
  end if;
  insert into private.admin (usuario_id, rol) values (v_usuario, p_rol)
  on conflict (usuario_id) do update set rol = excluded.rol, asignado_en = now();
end
$$;

create function public.quitar_rol(p_correo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario uuid;
begin
  if not (select private.es_dueno_plataforma()) then
    raise exception 'Solo el dueño de VendiMax puede quitar roles' using errcode = '42501';
  end if;
  select id into v_usuario from auth.users where lower(email) = lower(trim(coalesce(p_correo, '')));
  if v_usuario = (select auth.uid()) then
    raise exception 'No puedes quitarte tu propio rol';
  end if;
  delete from private.admin where usuario_id = v_usuario and rol <> 'plataforma';
end
$$;

revoke execute on function public.roles_equipo(), public.dar_rol(text, text), public.quitar_rol(text) from public, anon;
grant execute on function public.roles_equipo(), public.dar_rol(text, text), public.quitar_rol(text) to authenticated;

-- Limpieza: este trigger repetía lo que ya hace negocio_proteger_estado (migración registro_propio)
drop trigger negocio_estado_solo_admin on public.negocio;
drop function private.negocio_estado_solo_admin();
