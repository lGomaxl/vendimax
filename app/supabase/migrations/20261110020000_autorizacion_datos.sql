-- Habeas data (Ley 1581 de 2012 y Decreto 1377 de 2013), 2026-11-10.
-- Quien se registra desde el QR debe aceptar la política de tratamiento de datos, y el negocio debe poder probar
-- esa autorización: se guarda la fecha en que la dio. Los clientes que ya existían quedan con null (sin prueba).
-- La política (página /<negocio>/privacidad) muestra los datos de contacto del negocio que ya están en su recibo.

alter table public.cliente add column autoriza_datos_en timestamptz;
comment on column public.cliente.autoriza_datos_en is
  'Cuándo aceptó la política de tratamiento de datos (registro desde el QR). null = sin autorización registrada.';

drop function public.registrar_cliente_publico(bigint, text, text, text, text);

-- Registro desde el QR: 20 por hora por IP. Un celular ya registrado no devuelve nada de esa tarjeta.
-- p_autoriza tiene default false para que una versión vieja de la app (sin la casilla) reciba un error claro.
create function public.registrar_cliente_publico(p_negocio bigint, p_nombre text, p_telefono text,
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

  insert into public.cliente (negocio_id, nombre, telefono, cumple, origen, autoriza_datos_en)
  values (p_negocio, trim(p_nombre), left(trim(p_telefono), 30),
          case when p_cumple ~ '^\d{2}-\d{2}$' then p_cumple end, 'qr', now())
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
revoke execute on function public.registrar_cliente_publico(bigint, text, text, text, text, boolean) from public;
grant execute on function public.registrar_cliente_publico(bigint, text, text, text, text, boolean) to anon, authenticated;

-- Datos públicos del negocio + su contacto (los mismos NIT, dirección y teléfono que ya salen en el recibo impreso),
-- para identificar al responsable de los datos en la política
create or replace function public.negocio_publico(p_slug text default null, p_id bigint default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', id, 'nombre', nombre, 'slug', slug, 'logo', logo, 'color', color, 'sello', sello,
    'fidelidad', fidelidad,
    'contacto', jsonb_build_object(
      'nit', nullif(trim(recibo ->> 'nit'), ''),
      'direccion', nullif(trim(recibo ->> 'direccion'), ''),
      'telefono', nullif(trim(recibo ->> 'telefono'), ''))
  )
  from public.negocio
  where estado <> 'suspendido'
    and ((p_slug is not null and slug = lower(p_slug)) or (p_slug is null and id = p_id));
$$;
