-- Revisión automática de seguridad (2026-11-09): respondida_por guardaba el correo del jefe y esa columna la
-- leen el celular de la caja y soporte (los correos de los dueños son privados, ver 20261108060000).
-- Ahora guarda el id del usuario (auditoría) y nunca el correo.
create or replace function private.quien_soy() returns text
language sql stable set search_path = '' as $$
  select coalesce((select auth.uid())::text, 'sistema');
$$;
revoke execute on function private.quien_soy() from public, anon, authenticated;

update public.solicitud s
   set respondida_por = u.id::text
  from auth.users u
 where s.respondida_por = u.email;
