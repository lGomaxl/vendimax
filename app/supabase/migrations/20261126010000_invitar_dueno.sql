-- Invitar por correo al dueño de un restaurante (pedido del usuario el 2026-11-25).
-- El equipo de VendiMax (plataforma o completo) crea el negocio en /admin y manda la invitación.
-- La Edge Function `invitar` revisa el permiso con el JWT de quien invita (invitacion_permiso),
-- manda el correo con auth.admin.inviteUserByEmail y deja al invitado como dueño (invitacion_agregar_dueno).

create table private.invitacion_dueno (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio(id) on delete cascade,
  correo text not null check (correo = lower(correo) and correo ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  invitado_por uuid references auth.users(id) on delete set null,
  creado_en timestamptz not null default now()
);
create index on private.invitacion_dueno (invitado_por, creado_en);

-- Quien invita: debe ser del equipo con permisos de administrar. Devuelve el nombre del negocio.
-- Además limita a 30 invitaciones por hora por persona (el correo de Gmail tiene tope diario).
create function public.invitacion_permiso(p_negocio bigint)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_nombre text;
begin
  if not private.es_admin() then
    raise exception 'Solo el equipo de VendiMax puede invitar dueños' using errcode = '42501';
  end if;
  select nombre into v_nombre from public.negocio where id = p_negocio;
  if v_nombre is null then
    raise exception 'Ese negocio no existe';
  end if;
  if (select count(*) from private.invitacion_dueno
       where invitado_por = (select auth.uid()) and creado_en > now() - interval '1 hour') >= 30 then
    raise exception 'Llevas muchas invitaciones en la última hora. Espera un rato.';
  end if;
  return v_nombre;
end
$$;
revoke all on function public.invitacion_permiso(bigint) from public, anon;
grant execute on function public.invitacion_permiso(bigint) to authenticated;

-- Deja la cuenta del correo como dueña del negocio y anota la invitación. Solo la Edge Function (service_role).
-- No toca cuentas anónimas ni del equipo; si ya era miembro, no cambia su rol.
create function public.invitacion_agregar_dueno(p_negocio bigint, p_correo text, p_invitado_por uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_correo text := lower(trim(p_correo));
  v_usuario uuid;
  v_confirmado boolean;
begin
  select id, email_confirmed_at is not null into v_usuario, v_confirmado
    from auth.users where lower(email) = v_correo and not coalesce(is_anonymous, false);
  if v_usuario is null then
    raise exception 'No existe una cuenta con ese correo';
  end if;
  if exists (select 1 from private.admin where usuario_id = v_usuario) then
    raise exception 'Ese correo es del equipo de VendiMax';
  end if;
  insert into private.invitacion_dueno (negocio_id, correo, invitado_por) values (p_negocio, v_correo, p_invitado_por);
  if exists (select 1 from public.miembro where negocio_id = p_negocio and usuario_id = v_usuario) then
    return 'ya-era-miembro';
  end if;
  insert into public.miembro (negocio_id, usuario_id, rol) values (p_negocio, v_usuario, 'dueno');
  return case when v_confirmado then 'agregado' else 'invitado' end;
end
$$;
revoke all on function public.invitacion_agregar_dueno(bigint, text, uuid) from public, anon, authenticated;
grant execute on function public.invitacion_agregar_dueno(bigint, text, uuid) to service_role;
