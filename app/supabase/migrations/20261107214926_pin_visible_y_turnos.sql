-- Pedido del usuario (2026-11-07): el equipo de VendiMax (dueño de la plataforma y administradores completos, NO soporte
-- ni el dueño del negocio) puede:
--   · ver el PIN de cada cajero (además del hash bcrypt con que se verifica, se guarda cifrado con una llave de Vault;
--     cada vez que alguien lo mira queda registrado en private.vista_pin),
--   · ver el historial de turnos de cada cajero (en qué celular y punto, desde y hasta),
--   · ver los intentos de PIN fallidos.
-- Los PIN que ya existían solo están como hash: se pueden ver cuando el dueño o el equipo los vuelva a poner.

-- ───────────── Llave y PIN cifrado ─────────────

-- La llave se genera aquí mismo y queda solo en Vault (no aparece en el código ni en el repositorio)
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'vendimax_pin_cajeros',
                           'Llave para cifrar los PIN de los cajeros (solo la usa la base de datos)');

alter table private.cajero_pin add column pin_cifrado bytea;

create function private.llave_pin()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'vendimax_pin_cajeros';
$$;
revoke execute on function private.llave_pin() from public, anon, authenticated;

-- Quién miró qué PIN y cuándo
create table private.vista_pin (
  id bigint generated always as identity primary key,
  usuario_id uuid not null,
  cajero_id bigint not null references public.cajero (id) on delete cascade,
  en timestamptz not null default now()
);
create index vista_pin_cajero_idx on private.vista_pin (cajero_id);

-- ───────────── Intentos fallidos y turnos ─────────────

create table private.intento_pin (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  cajero_id bigint not null references public.cajero (id) on delete cascade,
  caja_nombre text not null,
  punto_id bigint,
  en timestamptz not null default now()
);
create index intento_pin_cajero_idx on private.intento_pin (cajero_id, en);
create index intento_pin_negocio_idx on private.intento_pin (negocio_id, en);

create table private.turno (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  cajero_id bigint not null references public.cajero (id) on delete cascade,
  punto_id bigint not null,
  caja_id bigint,
  caja_nombre text not null,
  inicio timestamptz not null default now(),
  fin timestamptz
);
create index turno_negocio_idx on private.turno (negocio_id, inicio);
create index turno_abierto_idx on private.turno (caja_id) where fin is null;

-- Cada vez que cambia el cajero en turno de un celular (entrar con PIN, cambiar de cajero, salir, desactivar el
-- cajero, desvincular el celular) se cierra el turno abierto y, si entró alguien, se abre uno nuevo.
create function private.registrar_turno()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or old.cajero_id is distinct from new.cajero_id
     or (new.cajero_id is not null and old.turno_desde is distinct from new.turno_desde) then
    update private.turno set fin = now() where caja_id = old.id and fin is null;
  end if;
  if tg_op = 'UPDATE' and new.cajero_id is not null
     and (old.cajero_id is distinct from new.cajero_id or old.turno_desde is distinct from new.turno_desde) then
    insert into private.turno (negocio_id, cajero_id, punto_id, caja_id, caja_nombre, inicio)
    values (new.negocio_id, new.cajero_id, new.punto_id, new.id, new.nombre, coalesce(new.turno_desde, now()));
  end if;
  return null;
end
$$;
revoke execute on function private.registrar_turno() from public, anon, authenticated;

create trigger caja_turno
  after update of cajero_id, turno_desde or delete on public.caja
  for each row execute function private.registrar_turno();

-- Los turnos abiertos hoy (antes de esta migración) arrancan su historial desde ya
insert into private.turno (negocio_id, cajero_id, punto_id, caja_id, caja_nombre, inicio)
select negocio_id, cajero_id, punto_id, id, nombre, coalesce(turno_desde, now()) from public.caja where cajero_id is not null;

-- ───────────── PIN: guardar (hash + cifrado) y entrar (registra fallos) ─────────────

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
  if p_negocio is null or p_negocio not in (select private.mis_negocios()) then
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

create or replace function public.iniciar_turno(p_cajero bigint, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja(false);
  j public.cajero;
  h text;
  v_fallos integer;
begin
  if c.bloqueada_hasta > now() then
    return jsonb_build_object('ok', false, 'error', 'Demasiados intentos. Espera unos minutos.',
                              'segundos', ceil(extract(epoch from c.bloqueada_hasta - now())));
  end if;

  select * into j from public.cajero where id = p_cajero and negocio_id = c.negocio_id and activo;
  if found and j.bloqueado then
    return jsonb_build_object('ok', false, 'error',
      'Este cajero quedó bloqueado por muchos intentos fallidos. El dueño debe ponerle un PIN nuevo en Configuración.');
  end if;
  if found then
    select p.hash into h from private.cajero_pin p where p.cajero_id = j.id;
  end if;

  if h is null or coalesce(p_pin, '') !~ '^[0-9]{4}$' or extensions.crypt(p_pin, h) <> h then
    -- Celular: cada 5 fallos se bloquea, y cada vez por más tiempo (5 min, 30 min, 2 h)
    update public.caja
       set intentos = case when intentos + 1 >= 5 then 0 else intentos + 1 end,
           bloqueos = case when intentos + 1 >= 5 then bloqueos + 1 else bloqueos end,
           bloqueada_hasta = case when intentos + 1 >= 5 then now() + case bloqueos
                                     when 0 then interval '5 minutes'
                                     when 1 then interval '30 minutes'
                                     else interval '2 hours' end end
     where id = c.id;
    -- Cajero: 10 fallos seguidos (en cualquier celular) y queda bloqueado hasta que el dueño le cambie el PIN
    if j.id is not null then
      update private.cajero_pin set fallos = fallos + 1 where cajero_id = j.id returning fallos into v_fallos;
      if v_fallos >= 10 then
        update public.cajero set bloqueado = true where id = j.id;
      end if;
      -- Registro para el equipo de VendiMax (se guardan 90 días)
      insert into private.intento_pin (negocio_id, cajero_id, caja_nombre, punto_id)
      values (c.negocio_id, j.id, c.nombre, c.punto_id);
      delete from private.intento_pin where cajero_id = j.id and en < now() - interval '90 days';
    end if;
    return jsonb_build_object('ok', false, 'error', 'PIN incorrecto');
  end if;

  update private.cajero_pin set fallos = 0 where cajero_id = j.id;
  update public.caja
     set cajero_id = p_cajero, turno_desde = now(), intentos = 0, bloqueos = 0, bloqueada_hasta = null
   where id = c.id;
  return jsonb_build_object('ok', true);
end
$$;

-- ───────────── Lo que lee el equipo de VendiMax ─────────────

create function public.ver_pin_cajero(p_cajero bigint)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v bytea;
begin
  if not (select private.es_admin()) then
    raise exception 'Solo el equipo de VendiMax puede ver los PIN' using errcode = '42501';
  end if;
  select pin_cifrado into v from private.cajero_pin where cajero_id = p_cajero;
  if v is null then
    return null;
  end if;
  insert into private.vista_pin (usuario_id, cajero_id) values ((select auth.uid()), p_cajero);
  return extensions.pgp_sym_decrypt(v, private.llave_pin());
end
$$;

-- Por cajero: si su PIN se puede ver, fallos seguidos, fallos de los últimos 7 días y el último fallo
create function public.seguridad_cajeros(p_negocio bigint)
returns table (cajero_id bigint, pin_visible boolean, fallos_seguidos integer, fallos_7_dias integer, ultimo_fallo timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.es_admin()) then
    raise exception 'Solo el equipo de VendiMax puede ver esto' using errcode = '42501';
  end if;
  return query
    select j.id, p.pin_cifrado is not null, coalesce(p.fallos, 0),
           (select count(*)::integer from private.intento_pin i where i.cajero_id = j.id and i.en > now() - interval '7 days'),
           (select max(i.en) from private.intento_pin i where i.cajero_id = j.id)
      from public.cajero j
      left join private.cajero_pin p on p.cajero_id = j.id
     where j.negocio_id = p_negocio;
end
$$;

create function public.turnos_cajeros(p_negocio bigint, p_desde timestamptz)
returns table (id bigint, cajero_id bigint, punto_id bigint, caja_nombre text, inicio timestamptz, fin timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.es_admin()) then
    raise exception 'Solo el equipo de VendiMax puede ver los turnos' using errcode = '42501';
  end if;
  return query
    select t.id, t.cajero_id, t.punto_id, t.caja_nombre, t.inicio, t.fin
      from private.turno t
     where t.negocio_id = p_negocio and (t.fin is null or t.fin >= p_desde)
     order by t.inicio desc
     limit 500;
end
$$;

create function public.intentos_pin(p_negocio bigint, p_desde timestamptz)
returns table (cajero_id bigint, caja_nombre text, punto_id bigint, en timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.es_admin()) then
    raise exception 'Solo el equipo de VendiMax puede ver los intentos' using errcode = '42501';
  end if;
  return query
    select i.cajero_id, i.caja_nombre, i.punto_id, i.en
      from private.intento_pin i
     where i.negocio_id = p_negocio and i.en >= p_desde
     order by i.en desc
     limit 200;
end
$$;

revoke execute on function public.ver_pin_cajero(bigint), public.seguridad_cajeros(bigint),
  public.turnos_cajeros(bigint, timestamptz), public.intentos_pin(bigint, timestamptz) from public, anon;
grant execute on function public.ver_pin_cajero(bigint), public.seguridad_cajeros(bigint),
  public.turnos_cajeros(bigint, timestamptz), public.intentos_pin(bigint, timestamptz) to authenticated;
