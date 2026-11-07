-- Borrar un negocio desde el panel de administradores, con todo lo de adentro (productos, inventario, ventas,
-- clientes), y si se pide, también las cuentas de sus dueños. No se puede deshacer.

-- Correos de los dueños de un negocio, para mostrarlos antes de borrar. Solo administradores.
create function public.duenos_de(p_negocio bigint)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select u.email
    from public.miembro m
    join auth.users u on u.id = m.usuario_id
   where m.negocio_id = p_negocio
     and (select private.es_admin())
   order by u.email;
$$;

-- p_confirmacion: el nombre exacto del negocio, para no borrar el que no es por un toque equivocado.
-- p_borrar_cuentas: borra también las cuentas de sus miembros que no sean administradores ni tengan otro negocio.
-- Al borrar la cuenta se borran sus sesiones: no puede volver a entrar (la que tenga abierta deja de ver datos ya).
create function public.eliminar_negocio(p_negocio bigint, p_confirmacion text, p_borrar_cuentas boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n public.negocio;
  cuentas uuid[];
  borradas integer := 0;
begin
  if not (select private.es_admin()) then
    raise exception 'Solo un administrador de VendiMax puede eliminar negocios';
  end if;

  select * into n from public.negocio where id = p_negocio for update;
  if not found then
    raise exception 'Ese negocio ya no existe';
  end if;
  if trim(coalesce(p_confirmacion, '')) <> n.nombre then
    raise exception 'El nombre escrito no coincide con el del negocio';
  end if;

  select coalesce(array_agg(m.usuario_id), '{}')
    into cuentas
    from public.miembro m
   where m.negocio_id = p_negocio
     and m.usuario_id not in (select usuario_id from private.admin)
     and not exists (select 1 from public.miembro o where o.usuario_id = m.usuario_id and o.negocio_id <> p_negocio);

  -- on delete cascade se lleva productos, insumos, clientes, ventas y miembros
  delete from public.negocio where id = p_negocio;

  if p_borrar_cuentas and array_length(cuentas, 1) > 0 then
    delete from auth.users where id = any (cuentas);
    get diagnostics borradas = row_count;
  end if;

  return jsonb_build_object('negocio', n.nombre, 'cuentasBorradas', borradas);
end
$$;

revoke execute on function public.duenos_de(bigint), public.eliminar_negocio(bigint, text, boolean) from public, anon;
grant execute on function public.duenos_de(bigint), public.eliminar_negocio(bigint, text, boolean) to authenticated;
