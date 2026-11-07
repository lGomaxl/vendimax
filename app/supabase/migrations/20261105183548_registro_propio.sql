-- Registro abierto: quien crea su cuenta en VendiMax arma su propio negocio y queda como dueño.
-- Los administradores siguen viendo todos los negocios.

-- Crea el negocio del usuario actual. Una cuenta = un negocio propio (los admins crean más desde el panel).
-- security definer porque un usuario normal no puede insertar en negocio ni en miembro; por eso valida todo aquí.
create function public.crear_mi_negocio(p_nombre text, p_tipo text default '', p_ciudad text default '', p_telefono text default '')
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  yo uuid := (select auth.uid());
  nombre text := trim(coalesce(p_nombre, ''));
  base text;
  v_slug text;
  v_prefijo text;
  v_id bigint;
  i integer := 1;
begin
  if yo is null then
    raise exception 'Hay que iniciar sesión';
  end if;
  if exists (select 1 from public.miembro where usuario_id = yo) then
    raise exception 'Tu cuenta ya tiene un negocio';
  end if;
  if length(nombre) not between 2 and 60 then
    raise exception 'El nombre del negocio debe tener entre 2 y 60 letras';
  end if;

  -- Link propio: "Pizzería Don José" → pizzeria-don-jose (y -2, -3… si ya existe). Mismas rutas reservadas que la app.
  base := trim(both '-' from regexp_replace(lower(translate(nombre, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun')), '[^a-z0-9]+', '-', 'g'));
  base := left(coalesce(nullif(base, ''), 'negocio'), 40);
  v_slug := base;
  while v_slug in ('assets', 'barona', 'registro', 'api', 'admin') or exists (select 1 from public.negocio where slug = v_slug) loop
    i := i + 1;
    v_slug := base || '-' || i;
  end loop;

  -- Prefijo de los pedidos: 3 primeras letras del nombre (PIZ-1, PIZ-2…)
  v_prefijo := left(upper(regexp_replace(translate(nombre, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '[^A-Za-z]', '', 'g')), 3);
  if length(v_prefijo) < 2 then
    v_prefijo := 'VDM';
  end if;

  insert into public.negocio (nombre, tipo, ciudad, telefono, correo, prefijo, slug, estado)
  values (
    nombre,
    left(trim(coalesce(p_tipo, '')), 60),
    left(trim(coalesce(p_ciudad, '')), 60),
    left(trim(coalesce(p_telefono, '')), 30),
    coalesce((select email from auth.users where id = yo), ''),
    v_prefijo,
    v_slug,
    'prueba'
  )
  returning id into v_id;

  insert into public.miembro (negocio_id, usuario_id, rol) values (v_id, yo, 'dueno');
  return v_id;
end
$$;
revoke execute on function public.crear_mi_negocio(text, text, text, text) from public, anon;
grant execute on function public.crear_mi_negocio(text, text, text, text) to authenticated;

-- El dueño puede editar su negocio, pero el estado (activo / en prueba / suspendido) solo lo cambia un administrador.
create function private.proteger_estado()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.estado is distinct from old.estado and not (select private.es_admin()) then
    raise exception 'Solo un administrador de VendiMax puede cambiar el estado del negocio';
  end if;
  return new;
end
$$;

create trigger negocio_proteger_estado
  before update of estado on public.negocio
  for each row execute function private.proteger_estado();
