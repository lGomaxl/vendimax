-- Autorización de datos también para los clientes que se agregan a mano en el negocio (2026-11-10).
-- autoriza_medio dice cómo la dio: 'qr' (casilla del registro) o 'caja' (de palabra, y el equipo lo marcó).
-- La fecha la pone SIEMPRE la base de datos con un trigger: nadie puede escribir una fecha inventada,
-- y al cambiar el medio la fecha se renueva (null = sin autorización).

alter table public.cliente
  add column autoriza_medio text check (autoriza_medio in ('qr', 'caja'));
update public.cliente set autoriza_medio = 'qr' where autoriza_datos_en is not null;

create function private.cliente_autorizacion() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.autoriza_medio is distinct from old.autoriza_medio then
    new.autoriza_datos_en := case when new.autoriza_medio is null then null else now() end;
  else
    new.autoriza_datos_en := old.autoriza_datos_en;
  end if;
  return new;
end
$$;
revoke execute on function private.cliente_autorizacion() from public, anon, authenticated;

create trigger cliente_autorizacion
  before insert or update on public.cliente
  for each row execute function private.cliente_autorizacion();

-- El registro del QR ahora marca el medio; la fecha la pone el trigger
create or replace function public.registrar_cliente_publico(p_negocio bigint, p_nombre text, p_telefono text,
                                                            p_clave text, p_cumple text default null,
                                                            p_autoriza boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  digitos text := regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g');
  v_id bigint;
begin
  perform private.pasar_limite('registro:' || private.ip_visitante(), 20, interval '1 hour');
  if not exists (select 1 from public.negocio where id = p_negocio and estado <> 'suspendido') then
    raise exception 'Negocio no disponible';
  end if;
  if p_autoriza is not true then
    raise exception 'Para crear tu tarjeta debes aceptar la política de tratamiento de datos. Si no te aparece la casilla, recarga la página.';
  end if;
  if length(digitos) not between 7 and 15 then
    raise exception 'Celular inválido';
  end if;
  if length(trim(coalesce(p_nombre, ''))) not between 2 and 80 then
    raise exception 'Nombre inválido';
  end if;
  if coalesce(p_clave, '') !~ '^[0-9]{4}$' then
    raise exception 'La clave debe tener 4 números';
  end if;

  insert into public.cliente (negocio_id, nombre, telefono, cumple, origen, autoriza_medio)
  values (p_negocio, trim(p_nombre), left(trim(p_telefono), 30),
          case when p_cumple ~ '^\d{2}-\d{2}$' then p_cumple end, 'qr', 'qr')
  on conflict (negocio_id, telefono_digitos) do nothing
  returning id into v_id;

  if v_id is null then
    return jsonb_build_object('error',
      'Ese celular ya tiene tarjeta. Usa "Entra con tu celular" con tu clave, o pide ayuda en la caja.');
  end if;
  insert into private.cliente_clave (cliente_id, hash)
  values (v_id, extensions.crypt(p_clave, extensions.gen_salt('bf', 8)));
  return private.tarjeta(v_id);
end
$$;
