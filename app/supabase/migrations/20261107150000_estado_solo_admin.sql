-- Seguridad: el dueño puede editar su negocio (nombre, logo, recibo, teléfono, fidelidad…), pero NO su estado
-- (prueba / activo / suspendido). Antes la política negocio_editar dejaba cambiar cualquier columna, así que un
-- negocio suspendido por no pagar podía reactivarse solo con una petición directa a la API.
create or replace function private.negocio_estado_solo_admin()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.estado is distinct from old.estado and not (select private.es_admin()) then
    raise exception 'Solo un administrador de VendiMax puede cambiar el estado del negocio'
      using errcode = '42501';
  end if;
  return new;
end
$$;

revoke all on function private.negocio_estado_solo_admin() from public, anon, authenticated;

create trigger negocio_estado_solo_admin
  before update of estado on public.negocio
  for each row execute function private.negocio_estado_solo_admin();
