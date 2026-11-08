-- Correcciones menores de la revisión manual de seguridad (2026-11-07, pedidas por el usuario):
--   1. Soporte: sigue viendo todos los negocios y ayudando con catálogo, inventario, puntos y configuración, pero ya
--      NO maneja cajeros ni celulares de caja, NO hace cierres y NO crea, edita, anula ni borra ventas o egresos
--      (solo los ve). Antes podía ponerle PIN a un cajero, vincular un celular y vender a su nombre.
--   2. Límite de intentos en las funciones públicas del QR, por IP del visitante: buscar tarjeta, registrarse y
--      escribir códigos de sellos (más 10 códigos equivocados por hora por tarjeta).
--   3. Los links reservados por VendiMax (assets, barona, registro, api, admin) también se validan al EDITAR el link
--      del negocio, no solo al crearlo.

-- ───────────── 1. Soporte sin dinero ni personal ─────────────

-- Negocios donde quien entró puede mover dinero y personal: administradores (plataforma o completo) y miembros.
-- Hoy es la misma lista que negocios_con_clientes(); se separa para que cada regla diga qué protege.
create function private.negocios_operables()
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
revoke execute on function private.negocios_operables() from public, anon;
grant execute on function private.negocios_operables() to authenticated;

-- Ventas: todo el equipo las ve; solo admins y miembros las escriben
drop policy pedido_mismo_negocio on public.pedido;
create policy pedido_ver on public.pedido
  for select to authenticated
  using (negocio_id in (select private.mis_negocios()));
create policy pedido_crear on public.pedido
  for insert to authenticated
  with check (negocio_id in (select private.negocios_operables()));
create policy pedido_editar on public.pedido
  for update to authenticated
  using (negocio_id in (select private.negocios_operables()))
  with check (negocio_id in (select private.negocios_operables()));
create policy pedido_borrar on public.pedido
  for delete to authenticated
  using (negocio_id in (select private.negocios_operables()));

-- Egresos: igual
drop policy egreso_dueno on public.egreso;
create policy egreso_ver on public.egreso
  for select to authenticated
  using (negocio_id in (select private.mis_negocios()));
create policy egreso_crear on public.egreso
  for insert to authenticated
  with check (negocio_id in (select private.negocios_operables()));
create policy egreso_editar on public.egreso
  for update to authenticated
  using (negocio_id in (select private.negocios_operables()))
  with check (negocio_id in (select private.negocios_operables()));
create policy egreso_borrar on public.egreso
  for delete to authenticated
  using (negocio_id in (select private.negocios_operables()));

-- Celulares de caja: soporte los ve, pero no los renombra ni los desvincula
drop policy caja_dueno_editar on public.caja;
drop policy caja_dueno_borrar on public.caja;
create policy caja_dueno_editar on public.caja
  for update to authenticated
  using (negocio_id in (select private.negocios_operables()))
  with check (negocio_id in (select private.negocios_operables()));
create policy caja_dueno_borrar on public.caja
  for delete to authenticated
  using (negocio_id in (select private.negocios_operables()));

-- Anular: si quien llama no puede tocar la venta (RLS la esconde al bloquearla), no hace nada
-- (antes seguía y podía devolver insumos sin anular).
create or replace function private.anular(p_pedido bigint, p_cajero bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  p public.pedido;
begin
  select * into p from public.pedido where id = p_pedido;
  if not found then
    return;
  end if;
  perform 1 from public.negocio where id = p.negocio_id for update;
  select * into p from public.pedido where id = p_pedido for update;
  if not found then
    raise exception 'No puedes anular esa venta';
  end if;
  if p.estado = 'anulado' then
    return;
  end if;

  update public.pedido
     set estado = 'anulado', anulado_en = clock_timestamp(), anulado_por = p_cajero
   where id = p_pedido;

  -- Devuelve los insumos al punto donde se vendió (solo ventas hechas en VendiMax)
  if p.origen is null then
    perform private.mover_stock(p.negocio_id, p.punto_id, private.consumo(p.negocio_id, p.items, 1));
  end if;
end
$$;

-- Cajeros: igual que antes (20261107214926_pin_visible_y_turnos.sql), pero solo admins y miembros
create or replace function public.guardar_cajero(
  p_negocio bigint,
  p_id bigint,
  p_nombre text,
  p_pin text,
  p_activo boolean default true
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_nombre text := trim(coalesce(p_nombre, ''));
begin
  if p_negocio is null or p_negocio not in (select private.negocios_operables()) then
    raise exception 'No puedes manejar los cajeros de ese negocio';
  end if;
  if length(v_nombre) not between 1 and 40 then
    raise exception 'El nombre del cajero debe tener entre 1 y 40 letras';
  end if;
  if p_pin is not null and p_pin !~ '^[0-9]{4}$' then
    raise exception 'El PIN debe ser de 4 números';
  end if;

  if p_id is null then
    if p_pin is null then
      raise exception 'Ponle un PIN de 4 números';
    end if;
    insert into public.cajero (negocio_id, nombre, activo)
    values (p_negocio, v_nombre, coalesce(p_activo, true))
    returning id into v_id;
  else
    update public.cajero
       set nombre = v_nombre, activo = coalesce(p_activo, activo)
     where id = p_id and negocio_id = p_negocio
    returning id into v_id;
    if v_id is null then
      raise exception 'Ese cajero no existe';
    end if;
  end if;

  if p_pin is not null then
    insert into private.cajero_pin (cajero_id, hash, pin_cifrado)
    values (v_id, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)),
            extensions.pgp_sym_encrypt(p_pin, private.llave_pin()))
    on conflict (cajero_id) do update set hash = excluded.hash, pin_cifrado = excluded.pin_cifrado, fallos = 0;
    update public.cajero set bloqueado = false where id = v_id;
  end if;

  if not coalesce(p_activo, true) then
    update public.caja set cajero_id = null, turno_desde = null where cajero_id = v_id;
  end if;
  return v_id;
exception
  when unique_violation then
    raise exception 'Ya hay un cajero con ese nombre';
end
$$;

-- Código para vincular un celular: igual que antes, solo admins y miembros
create or replace function public.crear_codigo_caja(p_punto bigint, p_nombre text default 'Celular')
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  alfabeto constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_negocio bigint;
  azar bytea;
  c text;
begin
  select negocio_id into v_negocio from public.punto where id = p_punto and activo;
  if v_negocio is null or v_negocio not in (select private.negocios_operables()) then
    raise exception 'No puedes vincular cajas en ese punto';
  end if;
  delete from private.codigo_caja where expira < now();
  loop
    azar := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    c := '';
    for i in 0..7 loop
      c := c || substr(alfabeto, get_byte(azar, i) % length(alfabeto) + 1, 1);
    end loop;
    exit when not exists (select 1 from private.codigo_caja where codigo = c);
  end loop;
  insert into private.codigo_caja (codigo, negocio_id, punto_id, nombre, expira)
  values (c, v_negocio, p_punto, left(coalesce(nullif(trim(p_nombre), ''), 'Celular'), 40), now() + interval '15 minutes');
  return c;
end
$$;

-- Cierre de caja: igual que antes; desde la web, solo admins y miembros
create or replace function public.cerrar_caja(p_contado numeric, p_nota text default '', p_punto bigint default null)
returns public.cierre
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.caja;
  v_negocio bigint;
  v_punto bigint;
  v_cajero bigint;
  v_quien text;
  v_desde timestamptz;
  v_hasta timestamptz;
  r public.cierre;
begin
  if p_contado is null or p_contado < 0 then
    raise exception 'Escribe cuánto efectivo contaste';
  end if;

  if exists (select 1 from public.caja where usuario_id = (select auth.uid())) then
    c := private.mi_caja();
    v_negocio := c.negocio_id;
    v_punto := c.punto_id;
    v_cajero := c.cajero_id;
    select nombre into v_quien from public.cajero where id = v_cajero;
  else
    select negocio_id into v_negocio from public.punto where id = p_punto;
    if v_negocio is null or v_negocio not in (select private.negocios_operables()) then
      raise exception 'No puedes cerrar la caja de ese punto';
    end if;
    v_punto := p_punto;
    v_quien := coalesce((select email from auth.users where id = (select auth.uid())), 'Dueño');
  end if;

  -- Mismo bloqueo que las ventas: ninguna queda a medias entre este cierre y el siguiente
  perform 1 from public.negocio where id = v_negocio for update;
  v_desde := private.desde_cierre(v_punto);
  v_hasta := clock_timestamp();

  with ventas as (
    select metodo, total from public.pedido
     where punto_id = v_punto and fecha >= v_desde and fecha < v_hasta and estado <> 'anulado'
  ), anuladas as (
    select total from public.pedido
     where punto_id = v_punto and anulado_en >= v_desde and anulado_en < v_hasta
  )
  insert into public.cierre (negocio_id, punto_id, cajero_id, hecho_por, desde, hasta, ventas, total, por_metodo,
                             efectivo_esperado, efectivo_contado, anuladas, anulado_total, nota)
  select v_negocio, v_punto, v_cajero, v_quien, v_desde, v_hasta,
         (select count(*) from ventas),
         (select coalesce(sum(total), 0) from ventas),
         (select coalesce(jsonb_object_agg(metodo, s), '{}') from (select metodo, sum(total) s from ventas group by metodo) m),
         (select coalesce(sum(total), 0) from ventas where metodo = 'efectivo'),
         p_contado,
         (select count(*) from anuladas),
         (select coalesce(sum(total), 0) from anuladas),
         left(trim(coalesce(p_nota, '')), 500)
  returning * into r;
  return r;
end
$$;

-- ───────────── 2. Límite de intentos en las funciones públicas ─────────────

-- Un registro por intento; se limpian solos los de más de un día.
create table private.limite (
  clave text not null,
  en timestamptz not null default now()
);
create index limite_clave_en_idx on private.limite (clave, en);

-- IP del visitante tal como la pasa la API de Supabase (primera de x-forwarded-for, como indica su documentación).
create function private.ip_visitante()
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    nullif(trim(split_part(
      coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1)), ''),
    'sin-ip');
$$;

-- Corta con error si la clave ya llegó a p_max intentos en la ventana; si no, cuenta este intento.
create function private.pasar_limite(p_clave text, p_max integer, p_ventana interval)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from private.limite where clave = p_clave and en > now() - p_ventana) >= p_max then
    raise exception 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.';
  end if;
  insert into private.limite (clave) values (p_clave);
  if random() < 0.02 then
    delete from private.limite where en < now() - interval '1 day';
  end if;
end
$$;
revoke execute on function private.ip_visitante(), private.pasar_limite(text, integer, interval)
  from public, anon, authenticated;

-- Abrir la tarjeta con el celular: 60 cada 10 minutos por IP (el wifi del local lo comparten muchos clientes).
-- Pasa a volatile porque ahora escribe el intento.
create or replace function public.tarjeta_publica(p_negocio bigint, p_telefono text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform private.pasar_limite('tarjeta:' || private.ip_visitante(), 60, interval '10 minutes');
  return (
    select private.tarjeta(c.id)
      from public.cliente c
      join public.negocio n on n.id = c.negocio_id and n.estado <> 'suspendido'
     where c.negocio_id = p_negocio
       and c.telefono_digitos = regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g')
       and length(regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g')) >= 7
  );
end
$$;

-- Registro desde el QR: 20 por hora por IP
create or replace function public.registrar_cliente_publico(p_negocio bigint, p_nombre text, p_telefono text, p_cumple text default null)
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

  insert into public.cliente (negocio_id, nombre, telefono, cumple, origen)
  values (p_negocio, trim(p_nombre), left(trim(p_telefono), 30),
          case when p_cumple ~ '^\d{2}-\d{2}$' then p_cumple end, 'qr')
  on conflict (negocio_id, telefono_digitos) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.cliente where negocio_id = p_negocio and telefono_digitos = digitos;
  end if;
  return private.tarjeta(v_id);
end
$$;

-- Código de sellos: 30 intentos cada 10 minutos por IP y 10 códigos inexistentes por hora por tarjeta
create or replace function public.canjear_codigo_publico(p_negocio bigint, p_telefono text, p_codigo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cliente bigint;
  p public.pedido;
  c text := upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  perform private.pasar_limite('canje:' || private.ip_visitante(), 30, interval '10 minutes');

  select cl.id into v_cliente
    from public.cliente cl
    join public.negocio n on n.id = cl.negocio_id and n.estado <> 'suspendido'
   where cl.negocio_id = p_negocio
     and cl.telefono_digitos = regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g')
     and length(regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g')) >= 7;
  if v_cliente is null then
    return jsonb_build_object('ok', false, 'motivo', 'No encontramos tu tarjeta.');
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

-- ───────────── 3. Links reservados también al editar ─────────────

-- Misma lista que RESERVADOS en src/data/store.ts y que crear_mi_negocio
create function private.slug_permitido()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.slug in ('assets', 'barona', 'registro', 'api', 'admin') then
    raise exception 'Ese link está reservado por VendiMax. Elige otro.';
  end if;
  return new;
end
$$;
revoke execute on function private.slug_permitido() from public, anon, authenticated;

create trigger negocio_slug_permitido
  before insert or update of slug on public.negocio
  for each row execute function private.slug_permitido();
