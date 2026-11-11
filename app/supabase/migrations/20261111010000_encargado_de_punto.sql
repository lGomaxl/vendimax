-- Encargado de un punto de venta (2026-11-11). Pedido del usuario: una cuenta (baronapizza@gmail.com) que al entrar
-- vea y maneje SOLO Restrepo; Quintas queda bloqueado. El dueño (miembro sin punto) sigue viendo todo.
--
-- 1. miembro.punto_id: null = dueño (todo el negocio); con valor = encargado de ese punto (rol 'encargado').
-- 2. Ayudantes: negocios_enteros() (admin o dueño) para escribir, negocios_enteros_ver() (equipo o dueño) para leer,
--    puntos_encargado() (puntos de los que soy encargado) y puntos_operables() (los que puedo manejar).
-- 3. Políticas: ventas, egresos, cierres, solicitudes, stock, cajas y pronósticos se filtran por punto para el encargado.
--    Productos, insumos y puntos: los lee (los necesita para vender) pero no los cambia (el menú es de los dos locales).
-- 4. negocio: private.venta suma el consecutivo (update de siguiente_numero), así que el encargado sigue pudiendo
--    actualizar la fila, pero un trigger le bloquea cualquier otra columna (configuración, recibo, cuentas…).
-- 5. Funciones security definer: las de un punto (cerrar caja, vincular celular, solicitudes, compras) revisan el punto;
--    las de todo el negocio (cajeros, Telegram, imágenes) quedan solo para el dueño.
-- 6. Invitaciones: el dueño invita un correo como encargado de un punto. Si la cuenta ya existe y está confirmada, entra
--    de una; si no, queda pendiente y se aplica cuando la persona crea su cuenta y CONFIRMA el correo (trigger en auth.users).
--    Así nadie entra a Restrepo solo por escribir ese correo al registrarse.

-- ── 1. miembro.punto_id ──
alter table public.miembro add column punto_id bigint references public.punto(id) on delete cascade;
alter table public.miembro add constraint miembro_rol_valido check (rol in ('dueno', 'encargado'));
alter table public.miembro add constraint miembro_encargado_con_punto check ((rol = 'encargado') = (punto_id is not null));
create index miembro_punto_idx on public.miembro (punto_id) where punto_id is not null;

-- ── 2. Ayudantes ──
create function private.negocios_enteros()
returns setof bigint language sql stable security definer set search_path = '' as $$
  select id from public.negocio where (select private.es_admin())
  union
  select negocio_id from public.miembro where usuario_id = (select auth.uid()) and punto_id is null;
$$;

create function private.negocios_enteros_ver()
returns setof bigint language sql stable security definer set search_path = '' as $$
  select id from public.negocio where (select private.es_equipo())
  union
  select negocio_id from public.miembro where usuario_id = (select auth.uid()) and punto_id is null;
$$;

create function private.puntos_encargado()
returns setof bigint language sql stable security definer set search_path = '' as $$
  select punto_id from public.miembro where usuario_id = (select auth.uid()) and punto_id is not null;
$$;

-- Puntos que puedo manejar: todos los de mis negocios enteros + aquellos de los que soy encargado
create function private.puntos_operables()
returns setof bigint language sql stable security definer set search_path = '' as $$
  select p.id from public.punto p where p.negocio_id in (select private.negocios_enteros())
  union
  select private.puntos_encargado();
$$;

revoke all on function private.negocios_enteros(), private.negocios_enteros_ver(), private.puntos_encargado(),
  private.puntos_operables() from public, anon;
grant execute on function private.negocios_enteros(), private.negocios_enteros_ver(), private.puntos_encargado(),
  private.puntos_operables() to authenticated;

-- ── 3. Políticas por punto ──
-- Leer: (negocio mío) y (lo veo entero o es de mi punto). Escribir: (negocio operable) y (entero o mi punto).
alter policy pedido_ver on public.pedido using (negocio_id in (select private.mis_negocios())
  and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())));
alter policy pedido_crear on public.pedido with check (negocio_id in (select private.negocios_operables())
  and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())));
alter policy pedido_editar on public.pedido
  using (negocio_id in (select private.negocios_operables())
    and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())))
  with check (negocio_id in (select private.negocios_operables())
    and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())));
alter policy pedido_borrar on public.pedido using (negocio_id in (select private.negocios_operables())
  and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())));

-- Egresos sin punto (arriendo general, nómina…) solo los ve y toca el dueño
alter policy egreso_ver on public.egreso using (negocio_id in (select private.mis_negocios())
  and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())));
alter policy egreso_crear on public.egreso with check (negocio_id in (select private.negocios_operables())
  and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())));
alter policy egreso_editar on public.egreso
  using (negocio_id in (select private.negocios_operables())
    and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())))
  with check (negocio_id in (select private.negocios_operables())
    and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())));
alter policy egreso_borrar on public.egreso using (negocio_id in (select private.negocios_operables())
  and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())));

alter policy cierre_dueno on public.cierre using (negocio_id in (select private.mis_negocios())
  and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())));
alter policy solicitud_dueno on public.solicitud using (negocio_id in (select private.mis_negocios())
  and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())));
alter policy stock_mismo_negocio on public.stock
  using (negocio_id in (select private.mis_negocios())
    and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())))
  with check (negocio_id in (select private.mis_negocios())
    and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())));
alter policy pronostico_venta_ver on public.pronostico_venta using (negocio_id in (select private.mis_negocios())
  and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())));
alter policy pronostico_modelo_ver on public.pronostico_modelo using (negocio_id in (select private.mis_negocios())
  and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())));
alter policy pronostico_insumo_ver on public.pronostico_insumo using (negocio_id in (select private.mis_negocios())
  and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())));

-- Celulares de caja: el encargado ve y desvincula los de su punto
alter policy caja_dueno_ver on public.caja using (negocio_id in (select private.mis_negocios())
  and (negocio_id in (select private.negocios_enteros_ver()) or punto_id in (select private.puntos_encargado())));
alter policy caja_dueno_editar on public.caja
  using (negocio_id in (select private.negocios_operables())
    and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())))
  with check (negocio_id in (select private.negocios_operables())
    and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())));
alter policy caja_dueno_borrar on public.caja using (negocio_id in (select private.negocios_operables())
  and (negocio_id in (select private.negocios_enteros()) or punto_id in (select private.puntos_encargado())));

-- Puntos: el encargado solo ve el suyo y no los cambia
drop policy punto_mismo_negocio on public.punto;
create policy punto_ver on public.punto for select to authenticated
  using (negocio_id in (select private.mis_negocios())
    and (negocio_id in (select private.negocios_enteros_ver()) or id in (select private.puntos_encargado())));
create policy punto_cambiar on public.punto for all to authenticated
  using (negocio_id in (select private.negocios_enteros_ver()))
  with check (negocio_id in (select private.negocios_enteros_ver()));

-- Menú e insumos: compartidos por los dos locales; el encargado los lee pero no los cambia
drop policy producto_mismo_negocio on public.producto;
create policy producto_ver on public.producto for select to authenticated
  using (negocio_id in (select private.mis_negocios()));
create policy producto_cambiar on public.producto for all to authenticated
  using (negocio_id in (select private.negocios_enteros_ver()))
  with check (negocio_id in (select private.negocios_enteros_ver()));

drop policy insumo_mismo_negocio on public.insumo;
create policy insumo_ver on public.insumo for select to authenticated
  using (negocio_id in (select private.mis_negocios()));
create policy insumo_cambiar on public.insumo for all to authenticated
  using (negocio_id in (select private.negocios_enteros_ver()))
  with check (negocio_id in (select private.negocios_enteros_ver()));

-- ── 4. negocio: el encargado solo mueve el consecutivo de ventas ──
create function private.negocio_solo_consecutivo()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is not null
     and exists (select 1 from public.miembro
                  where usuario_id = (select auth.uid()) and negocio_id = new.id and punto_id is not null)
     and new.id not in (select private.negocios_enteros())
     and (to_jsonb(new) - 'siguiente_numero') is distinct from (to_jsonb(old) - 'siguiente_numero') then
    raise exception 'Solo el dueño puede cambiar la configuración del negocio' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function private.negocio_solo_consecutivo() from public, anon, authenticated;
create trigger negocio_solo_consecutivo before update on public.negocio
  for each row execute function private.negocio_solo_consecutivo();

-- ── 5. Funciones security definer ──
-- Se reescriben a partir de su definición actual; si el texto esperado no está, la migración falla (no queda a medias).
do $$
declare
  f record;
  def text;
  nuevo text;
begin
  for f in
    select * from (values
      -- De un punto: revisan ese punto
      ('public.cerrar_caja(numeric,text,bigint)',
       'v_negocio not in (select private.negocios_operables())', 'p_punto not in (select private.puntos_operables())'),
      ('public.crear_codigo_caja(bigint,text)',
       'v_negocio not in (select private.negocios_operables())', 'p_punto not in (select private.puntos_operables())'),
      ('public.responder_solicitud(bigint,boolean)',
       'where id = p_id and negocio_id in (select private.negocios_operables())', 'where id = p_id and punto_id in (select private.puntos_operables())'),
      ('public.confirmar_compra(bigint,jsonb,text,public.metodo_pago)',
       'where id = p_id and negocio_id in (select private.negocios_operables())', 'where id = p_id and punto_id in (select private.puntos_operables())'),
      -- De todo el negocio: solo el dueño
      ('public.guardar_cajero(bigint,bigint,text,text,boolean)', 'private.negocios_operables()', 'private.negocios_enteros()'),
      ('public.crear_codigo_telegram(bigint)', 'private.negocios_operables()', 'private.negocios_enteros()'),
      ('public.desconectar_telegram(bigint,bigint)', 'private.negocios_operables()', 'private.negocios_enteros()'),
      ('public.desconectar_telegram_cajero(bigint,bigint)', 'private.negocios_operables()', 'private.negocios_enteros()'),
      ('public.telegram_conectados(bigint)', 'private.negocios_operables()', 'private.negocios_enteros()'),
      ('public.telegram_cajeros_conectados(bigint)', 'private.negocios_operables()', 'private.negocios_enteros()'),
      ('private.puede_subir_imagen(text)', 'private.negocios_operables()', 'private.negocios_enteros()')
    ) as t(firma, viejo, nuevo_txt)
  loop
    def := pg_get_functiondef(f.firma::regprocedure);
    if position(f.viejo in def) = 0 then
      raise exception 'No encontré "%" en %', f.viejo, f.firma;
    end if;
    nuevo := replace(def, f.viejo, f.nuevo_txt);
    execute nuevo;
  end loop;
end
$$;

-- El panel de VendiMax muestra como dueños solo a los dueños, no a los encargados
create or replace function public.duenos_de(p_negocio bigint)
returns setof text language sql stable security definer set search_path = '' as $$
  select u.email
    from public.miembro m
    join auth.users u on u.id = m.usuario_id
   where m.negocio_id = p_negocio and m.punto_id is null
     and (select private.es_admin())
   order by u.email;
$$;

-- ── 6. Invitaciones ──
create table private.invitacion (
  correo text not null check (correo = lower(correo) and correo ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  negocio_id bigint not null references public.negocio(id) on delete cascade,
  punto_id bigint not null references public.punto(id) on delete cascade,
  creado_por uuid references auth.users(id) on delete set null,
  creado_en timestamptz not null default now(),
  primary key (correo, negocio_id)
);

-- Invita (o agrega de una, si la cuenta ya existe y confirmó el correo) a un encargado de punto.
create function public.invitar_encargado(p_negocio bigint, p_correo text, p_punto bigint)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_correo text := lower(trim(coalesce(p_correo, '')));
  u auth.users;
begin
  if p_negocio is null or p_negocio not in (select private.negocios_enteros()) then
    raise exception 'Solo el dueño puede invitar encargados' using errcode = '42501';
  end if;
  if v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Ese correo no es válido';
  end if;
  if not exists (select 1 from public.punto where id = p_punto and negocio_id = p_negocio) then
    raise exception 'Ese punto de venta no es de este negocio';
  end if;
  select * into u from auth.users where lower(email) = v_correo;
  if found then
    if exists (select 1 from public.miembro where usuario_id = u.id and negocio_id = p_negocio and punto_id is null) then
      raise exception 'Ese correo ya es dueño de este negocio';
    end if;
    if exists (select 1 from public.miembro where usuario_id = u.id and negocio_id <> p_negocio)
       or exists (select 1 from private.admin where usuario_id = u.id) then
      raise exception 'Ese correo ya se usa en otro negocio o en el equipo de VendiMax; usa otro correo';
    end if;
    if u.email_confirmed_at is not null then
      insert into public.miembro (negocio_id, usuario_id, rol, punto_id) values (p_negocio, u.id, 'encargado', p_punto)
      on conflict (negocio_id, usuario_id) do update set punto_id = excluded.punto_id;
      delete from private.invitacion where correo = v_correo and negocio_id = p_negocio;
      return 'agregado';
    end if;
  end if;
  insert into private.invitacion (correo, negocio_id, punto_id, creado_por)
  values (v_correo, p_negocio, p_punto, (select auth.uid()))
  on conflict (correo, negocio_id) do update set punto_id = excluded.punto_id, creado_por = excluded.creado_por, creado_en = now();
  return 'invitado';
end
$$;

-- Dueños, encargados e invitaciones pendientes de un negocio (para Configuración → Equipo)
create function public.equipo_negocio(p_negocio bigint)
returns table (correo text, rol text, punto_id bigint, pendiente boolean, soy_yo boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_negocio is null or p_negocio not in (select private.negocios_enteros_ver()) then
    raise exception 'Solo el dueño puede ver el equipo del negocio' using errcode = '42501';
  end if;
  return query
    select u.email::text, m.rol, m.punto_id, false, u.id = (select auth.uid())
      from public.miembro m join auth.users u on u.id = m.usuario_id
     where m.negocio_id = p_negocio
    union all
    select i.correo, 'encargado'::text, i.punto_id, true, false
      from private.invitacion i where i.negocio_id = p_negocio
    order by 2, 1;
end
$$;

-- Quita a un encargado (o su invitación). A los dueños no se les quita desde aquí.
create function public.quitar_encargado(p_negocio bigint, p_correo text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_correo text := lower(trim(coalesce(p_correo, '')));
begin
  if p_negocio is null or p_negocio not in (select private.negocios_enteros()) then
    raise exception 'Solo el dueño puede quitar encargados' using errcode = '42501';
  end if;
  delete from public.miembro m using auth.users u
   where u.id = m.usuario_id and lower(u.email) = v_correo and m.negocio_id = p_negocio and m.punto_id is not null;
  delete from private.invitacion where correo = v_correo and negocio_id = p_negocio;
end
$$;

revoke all on function public.invitar_encargado(bigint, text, bigint), public.equipo_negocio(bigint),
  public.quitar_encargado(bigint, text) from public, anon;
grant execute on function public.invitar_encargado(bigint, text, bigint), public.equipo_negocio(bigint),
  public.quitar_encargado(bigint, text) to authenticated;

-- Al confirmar el correo, la invitación se vuelve acceso (una cuenta solo entra a un negocio)
create function private.aplicar_invitacion()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  i private.invitacion;
begin
  if new.email is null or new.email_confirmed_at is null then
    return new;
  end if;
  select * into i from private.invitacion where correo = lower(new.email) order by creado_en desc limit 1;
  if found and not exists (select 1 from public.miembro where usuario_id = new.id) then
    insert into public.miembro (negocio_id, usuario_id, rol, punto_id) values (i.negocio_id, new.id, 'encargado', i.punto_id);
    delete from private.invitacion where correo = lower(new.email);
  end if;
  return new;
end
$$;
revoke all on function private.aplicar_invitacion() from public, anon, authenticated;
create trigger aplicar_invitacion after insert or update of email_confirmed_at on auth.users
  for each row execute function private.aplicar_invitacion();
