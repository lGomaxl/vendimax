-- Correcciones de la revisión de seguridad al encargado de punto (2026-11-11), antes de invitar a nadie.
-- 1. invitar_encargado ya no agrega cuentas existentes ni dice si el correo existe: siempre guarda la invitación y
--    responde lo mismo. La persona la ACEPTA ella misma al entrar (aceptar_invitacion), viendo negocio y punto.
-- 2. Sin trigger en auth.users: confirmar el correo ya no amarra la cuenta a quien invitó primero.
-- 3. equipo_negocio (correos del equipo) solo para el dueño y los administradores, no para Soporte.
-- 4. El encargado solo puede subir el consecutivo de 1 en 1 (lo que hace una venta), no ponerlo en cualquier número.

drop trigger aplicar_invitacion on auth.users;
drop function private.aplicar_invitacion();

create or replace function public.invitar_encargado(p_negocio bigint, p_correo text, p_punto bigint)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_correo text := lower(trim(coalesce(p_correo, '')));
begin
  if p_negocio is null or p_negocio not in (select private.negocios_enteros()) then
    raise exception 'Solo el dueño puede invitar encargados' using errcode = '42501';
  end if;
  if v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Ese correo no es válido';
  end if;
  if not exists (select 1 from public.punto where id = p_punto and negocio_id = p_negocio) then
    raise exception 'Ese punto de venta no es de este negocio';
  end if;
  insert into private.invitacion (correo, negocio_id, punto_id, creado_por)
  values (v_correo, p_negocio, p_punto, (select auth.uid()))
  on conflict (correo, negocio_id) do update set punto_id = excluded.punto_id, creado_por = excluded.creado_por, creado_en = now();
  return 'invitado';
end
$$;

-- Invitaciones para el correo CONFIRMADO de quien pregunta
create function public.mis_invitaciones()
returns table (negocio_id bigint, negocio text, punto_id bigint, punto text)
language sql stable security definer set search_path = '' as $$
  select i.negocio_id, n.nombre, i.punto_id, p.nombre
    from private.invitacion i
    join public.negocio n on n.id = i.negocio_id
    join public.punto p on p.id = i.punto_id
    join auth.users u on u.id = (select auth.uid())
   where u.email_confirmed_at is not null and i.correo = lower(u.email)
   order by i.creado_en desc;
$$;

create function public.aceptar_invitacion(p_negocio bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  u auth.users;
  i private.invitacion;
begin
  select * into u from auth.users where id = (select auth.uid());
  if u.id is null or u.email_confirmed_at is null then
    raise exception 'Primero confirma tu correo' using errcode = '42501';
  end if;
  select * into i from private.invitacion where correo = lower(u.email) and negocio_id = p_negocio;
  if not found then
    raise exception 'Esa invitación ya no existe';
  end if;
  if exists (select 1 from public.miembro where usuario_id = u.id) or exists (select 1 from private.admin where usuario_id = u.id) then
    raise exception 'Tu cuenta ya tiene un negocio; para ser encargado usa otro correo';
  end if;
  insert into public.miembro (negocio_id, usuario_id, rol, punto_id) values (i.negocio_id, u.id, 'encargado', i.punto_id);
  delete from private.invitacion where correo = lower(u.email);
end
$$;

revoke all on function public.mis_invitaciones(), public.aceptar_invitacion(bigint) from public, anon;
grant execute on function public.mis_invitaciones(), public.aceptar_invitacion(bigint) to authenticated;

-- Correos del equipo: dueño y administradores (Soporte no)
do $$
declare def text := pg_get_functiondef('public.equipo_negocio(bigint)'::regprocedure);
begin
  if position('private.negocios_enteros_ver()' in def) = 0 then
    raise exception 'equipo_negocio cambió: revisar';
  end if;
  execute replace(def, 'private.negocios_enteros_ver()', 'private.negocios_enteros()');
end
$$;

-- El encargado solo mueve el consecutivo de 1 en 1
create or replace function private.negocio_solo_consecutivo()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is not null
     and exists (select 1 from public.miembro
                  where usuario_id = (select auth.uid()) and negocio_id = new.id and punto_id is not null)
     and new.id not in (select private.negocios_enteros())
     and ((to_jsonb(new) - 'siguiente_numero') is distinct from (to_jsonb(old) - 'siguiente_numero')
          or new.siguiente_numero not in (old.siguiente_numero, old.siguiente_numero + 1)) then
    raise exception 'Solo el dueño puede cambiar la configuración del negocio' using errcode = '42501';
  end if;
  return new;
end
$$;
