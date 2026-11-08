-- Revisión automática de seguridad sobre F4 (2026-11-08): con 10 fallos la tarjeta quedaba bloqueada
-- para siempre, y quien supiera el celular de un cliente podía bloquearlo a propósito. Ahora el bloqueo
-- crece cada 5 fallos (15 min, 1 h, 4 h, 16 h, 24 h…) pero nunca es permanente. El dueño puede
-- desbloquear antes poniendo una clave nueva.

update private.cliente_clave set bloqueada_hasta = now() where bloqueada_hasta = 'infinity';

create or replace function private.cliente_con_clave(p_negocio bigint, p_telefono text, p_clave text,
                                          out v_cliente bigint, out v_error text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  digitos text := regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g');
  k private.cliente_clave;
  generico constant text := 'Celular o clave incorrectos.';
begin
  select c.id into v_cliente
    from public.cliente c
    join public.negocio n on n.id = c.negocio_id and n.estado <> 'suspendido'
   where c.negocio_id = p_negocio and c.telefono_digitos = digitos and length(digitos) >= 7;
  if v_cliente is null then
    v_error := generico;
    return;
  end if;

  select * into k from private.cliente_clave where cliente_id = v_cliente for update;
  if not found then
    v_cliente := null;
    v_error := generico;
    return;
  end if;
  if k.bloqueada_hasta > now() then
    v_cliente := null;
    v_error := 'Muchos intentos con la clave. Espera un rato o pide en la caja que te pongan una clave nueva.';
    return;
  end if;

  if coalesce(p_clave, '') !~ '^[0-9]{4}$' or extensions.crypt(p_clave, k.hash) <> k.hash then
    update private.cliente_clave
       set fallos = fallos + 1,
           -- Cada 5 fallos: 15 min, 1 h, 4 h, 16 h y luego 24 h. Nunca permanente.
           bloqueada_hasta = case
             when (fallos + 1) % 5 = 0 then now() + least(interval '24 hours',
               interval '15 minutes' * power(4, least((fallos + 1) / 5 - 1, 4)))
             else bloqueada_hasta
           end
     where cliente_id = v_cliente;
    v_cliente := null;
    v_error := generico;
    return;
  end if;

  if k.fallos > 0 then
    update private.cliente_clave set fallos = 0, bloqueada_hasta = null where cliente_id = v_cliente;
  end if;
end
$$;
