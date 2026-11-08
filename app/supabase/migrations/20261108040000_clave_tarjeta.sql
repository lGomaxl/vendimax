-- Hallazgo F4 de Claude Security (2026-11-08): la tarjeta pública se abría y se usaba solo con el
-- celular. Ahora el cliente elige una clave de 4 números al registrarse y la pide cada función pública.
-- Además, registrarse con un celular que ya existe ya NO devuelve la tarjeta de esa persona.
--
-- Bloqueo: 5 claves mal seguidas → 15 min; 10 seguidas → bloqueada hasta que el dueño ponga otra
-- (Clientes → Clave). Clientes sin clave (creados a mano) tampoco entran hasta que el dueño la ponga.

create table private.cliente_clave (
  cliente_id bigint primary key references public.cliente (id) on delete cascade,
  hash text not null,
  fallos integer not null default 0,
  bloqueada_hasta timestamptz
);
revoke all on private.cliente_clave from public, anon, authenticated;

-- Devuelve el id del cliente si celular y clave coinciden; si no, un mensaje. Nunca lanza error
-- (así el conteo de fallos no se deshace).
create function private.cliente_con_clave(p_negocio bigint, p_telefono text, p_clave text,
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
  if k.bloqueada_hasta = 'infinity' then
    v_cliente := null;
    v_error := 'Tu tarjeta está bloqueada por muchos intentos. Pide en la caja que te pongan una clave nueva.';
    return;
  end if;
  if k.bloqueada_hasta > now() then
    v_cliente := null;
    v_error := 'Muchos intentos con la clave. Espera 15 minutos y vuelve a intentarlo.';
    return;
  end if;

  if coalesce(p_clave, '') !~ '^[0-9]{4}$' or extensions.crypt(p_clave, k.hash) <> k.hash then
    update private.cliente_clave
       set fallos = fallos + 1,
           bloqueada_hasta = case
             when fallos + 1 >= 10 then 'infinity'::timestamptz
             when (fallos + 1) % 5 = 0 then now() + interval '15 minutes'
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
revoke execute on function private.cliente_con_clave(bigint, text, text) from public, anon, authenticated;

-- Las versiones viejas (sin clave) se borran para que no queden llamables
drop function public.tarjeta_publica(bigint, text);
drop function public.registrar_cliente_publico(bigint, text, text, text);
drop function public.canjear_codigo_publico(bigint, text, text);

-- Abrir la tarjeta: devuelve la tarjeta o {"error": "..."}
create function public.tarjeta_publica(p_negocio bigint, p_telefono text, p_clave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform private.pasar_limite('tarjeta:' || private.ip_visitante(), 60, interval '10 minutes');
  select * into r from private.cliente_con_clave(p_negocio, p_telefono, p_clave);
  if r.v_cliente is null then
    return jsonb_build_object('error', r.v_error);
  end if;
  return private.tarjeta(r.v_cliente);
end
$$;

-- Registro desde el QR: 20 por hora por IP. Un celular ya registrado no devuelve nada de esa tarjeta.
create function public.registrar_cliente_publico(p_negocio bigint, p_nombre text, p_telefono text,
                                                 p_clave text, p_cumple text default null)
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
  if length(digitos) not between 7 and 15 then
    raise exception 'Celular inválido';
  end if;
  if length(trim(coalesce(p_nombre, ''))) not between 2 and 80 then
    raise exception 'Nombre inválido';
  end if;
  if coalesce(p_clave, '') !~ '^[0-9]{4}$' then
    raise exception 'La clave debe tener 4 números';
  end if;

  insert into public.cliente (negocio_id, nombre, telefono, cumple, origen)
  values (p_negocio, trim(p_nombre), left(trim(p_telefono), 30),
          case when p_cumple ~ '^\d{2}-\d{2}$' then p_cumple end, 'qr')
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

-- Código de sellos: 30 intentos cada 10 minutos por IP y 10 códigos inexistentes por hora por tarjeta
create function public.canjear_codigo_publico(p_negocio bigint, p_telefono text, p_clave text, p_codigo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_cliente bigint;
  p public.pedido;
  c text := upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  perform private.pasar_limite('canje:' || private.ip_visitante(), 30, interval '10 minutes');

  select * into r from private.cliente_con_clave(p_negocio, p_telefono, p_clave);
  v_cliente := r.v_cliente;
  if v_cliente is null then
    return jsonb_build_object('ok', false, 'motivo', r.v_error);
  end if;

  if (select count(*) from private.limite
       where clave = 'canje-fallo:' || v_cliente and en > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('ok', false, 'motivo',
      'Escribiste muchos códigos que no existen. Espera una hora o pídele ayuda a la caja.');
  end if;

  select * into p from public.pedido where negocio_id = p_negocio and codigo = c for update;
  if not found then
    insert into private.limite (clave) values ('canje-fallo:' || v_cliente);
    return jsonb_build_object('ok', false, 'motivo', 'Ese código no existe. Revisa que esté bien escrito.');
  end if;
  if p.estado = 'anulado' then
    return jsonb_build_object('ok', false, 'motivo', 'Esa compra fue anulada.');
  end if;
  if p.cliente_id is not null then
    return jsonb_build_object('ok', false, 'motivo',
      case when p.cliente_id = v_cliente then 'Ya usaste ese código.' else 'Ese código ya lo usó otra persona.' end);
  end if;
  if p.fecha < now() - interval '7 days' then
    return jsonb_build_object('ok', false, 'motivo', 'El código venció (dura 7 días).');
  end if;

  update public.pedido set cliente_id = v_cliente where id = p.id;
  return jsonb_build_object('ok', true, 'numero', p.numero);
end
$$;

grant execute on function public.tarjeta_publica(bigint, text, text),
                          public.registrar_cliente_publico(bigint, text, text, text, text),
                          public.canjear_codigo_publico(bigint, text, text, text)
  to anon, authenticated;

-- El dueño (o el equipo que opera el negocio) pone o cambia la clave en la caja; también desbloquea.
create function public.poner_clave_cliente(p_cliente bigint, p_clave text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.cliente
                  where id = p_cliente and negocio_id in (select private.negocios_operables())) then
    raise exception 'Sin permiso';
  end if;
  if coalesce(p_clave, '') !~ '^[0-9]{4}$' then
    raise exception 'La clave debe tener 4 números';
  end if;
  insert into private.cliente_clave (cliente_id, hash)
  values (p_cliente, extensions.crypt(p_clave, extensions.gen_salt('bf', 8)))
  on conflict (cliente_id) do update set hash = excluded.hash, fallos = 0, bloqueada_hasta = null;
end
$$;
revoke execute on function public.poner_clave_cliente(bigint, text) from public, anon;
grant execute on function public.poner_clave_cliente(bigint, text) to authenticated;

-- Para la lista de Clientes: quién tiene clave y quién está bloqueado (sin mostrar la clave)
create function public.claves_clientes(p_negocio bigint)
returns table (cliente_id bigint, bloqueada boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select k.cliente_id, coalesce(k.bloqueada_hasta > now(), false)
    from private.cliente_clave k
    join public.cliente c on c.id = k.cliente_id
   where c.negocio_id = p_negocio
     and p_negocio in (select private.negocios_operables())
$$;
revoke execute on function public.claves_clientes(bigint) from public, anon;
grant execute on function public.claves_clientes(bigint) to authenticated;
