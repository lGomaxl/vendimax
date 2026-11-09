-- Revisión automática de seguridad (2026-11-09): si a un jefe lo sacaban del negocio (miembro borrado o admin
-- degradado), su Telegram seguía recibiendo avisos con el inventario. Ahora solo reciben (y actúan) los chats
-- cuyo usuario hoy puede operar el negocio, y al quitarle el acceso se borran sus chats de ese negocio.

-- Igual que private.negocios_operables(), pero para un usuario dado: admin (plataforma/completo) o miembro
create function private.usuario_opera(p_usuario uuid, p_negocio bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.admin where usuario_id = p_usuario and rol in ('plataforma', 'completo'))
      or exists (select 1 from public.miembro where usuario_id = p_usuario and negocio_id = p_negocio)
$$;
revoke execute on function private.usuario_opera(uuid, bigint) from public, anon, authenticated;

create or replace function public.telegram_vincular(p_codigo text, p_chat bigint, p_nombre text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  k private.telegram_codigo;
begin
  delete from private.telegram_codigo where codigo = p_codigo and vence > now() returning * into k;
  if not found then
    return null;
  end if;
  if not private.usuario_opera(k.usuario_id, k.negocio_id)
     or (select count(*) from private.telegram_chat where negocio_id = k.negocio_id) >= 10 then
    return null;
  end if;
  insert into private.telegram_chat (chat_id, negocio_id, usuario_id, nombre)
  values (p_chat, k.negocio_id, k.usuario_id, left(coalesce(p_nombre, ''), 60))
  on conflict (chat_id, negocio_id) do update set usuario_id = excluded.usuario_id, nombre = excluded.nombre;
  return (select nombre from public.negocio where id = k.negocio_id);
end
$$;


create or replace function public.telegram_solicitud(p_id bigint, p_avisar boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.solicitud;
begin
  if p_avisar then
    update public.solicitud set avisada_en = now()
     where id = p_id and estado = 'pendiente' and avisada_en is null
    returning * into s;
  else
    select * into s from public.solicitud where id = p_id;
  end if;
  if not found then
    return null;
  end if;
  return (select jsonb_build_object(
    'id', s.id,
    'estado', s.estado,
    'origen', s.origen,
    'nota', s.nota,
    'negocio', n.nombre,
    'slug', n.slug,
    'punto', p.nombre,
    'cajero', (select c.nombre from public.cajero c where c.id = s.cajero_id),
    'chats', coalesce((select jsonb_agg(t.chat_id) from private.telegram_chat t where t.negocio_id = s.negocio_id and private.usuario_opera(t.usuario_id, t.negocio_id)), '[]'),
    'items', (select jsonb_agg(jsonb_build_object(
                'nombre', i.nombre, 'unidad', i.unidad, 'cantidad', (it ->> 'cantidad')::numeric,
                'hay', coalesce(st.cantidad, 0)) order by i.nombre)
                from jsonb_array_elements(s.items) it
                join public.insumo i on i.id = (it ->> 'insumoId')::bigint
                left join public.stock st on st.insumo_id = i.id and st.punto_id = s.punto_id))
  from public.negocio n, public.punto p
  where n.id = s.negocio_id and p.id = s.punto_id);
end
$$;


create or replace function public.telegram_avisos()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hoy date := (now() at time zone 'America/Bogota')::date;
  r jsonb;
begin
  with bajos as (
    select p.negocio_id, p.id as punto_id, p.nombre as punto, i.nombre, i.unidad,
           coalesce(st.cantidad, 0) as hay, i.stock_minimo as minimo,
           private.cantidad_pedir(coalesce(st.cantidad, 0), i.stock_minimo, i.unidad) as pedir
      from public.punto p
      join public.insumo i on i.negocio_id = p.negocio_id
      left join public.stock st on st.insumo_id = i.id and st.punto_id = p.id
     where p.activo and i.stock_minimo > 0 and coalesce(st.cantidad, 0) <= i.stock_minimo
       and exists (select 1 from private.telegram_chat t where t.negocio_id = p.negocio_id and private.usuario_opera(t.usuario_id, t.negocio_id))
       and not exists (select 1 from private.telegram_aviso a where a.punto_id = p.id and a.dia = hoy)
  ), marcados as (
    insert into private.telegram_aviso (punto_id, dia)
    select distinct punto_id, hoy from bajos
    returning punto_id
  )
  select jsonb_agg(jsonb_build_object(
           'negocio_id', b.negocio_id, 'punto_id', b.punto_id, 'punto', b.punto,
           'negocio', (select nombre from public.negocio where id = b.negocio_id),
           'chats', (select jsonb_agg(t.chat_id) from private.telegram_chat t where t.negocio_id = b.negocio_id and private.usuario_opera(t.usuario_id, t.negocio_id)),
           'items', b.items))
    into r
    from (select negocio_id, punto_id, punto,
                 jsonb_agg(jsonb_build_object('nombre', nombre, 'unidad', unidad, 'hay', hay, 'minimo', minimo,
                                              'cantidad', pedir) order by nombre) as items
            from bajos
           where punto_id in (select punto_id from marcados)
           group by negocio_id, punto_id, punto) b;
  return coalesce(r, '[]');
end
$$;


create or replace function private.telegram_como(p_chat bigint, p_negocio bigint)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  u uuid;
begin
  select usuario_id into u from private.telegram_chat where chat_id = p_chat and negocio_id = p_negocio;
  if u is null or not private.usuario_opera(u, p_negocio) then
    return false;
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true);
  return true;
end
$$;


-- Al quitar un miembro o cambiar/quitar un admin, se borran los chats que ya no deben recibir nada
create function private.telegram_limpiar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.telegram_chat t where t.usuario_id = old.usuario_id and not private.usuario_opera(t.usuario_id, t.negocio_id);
  return null;
end
$$;
revoke execute on function private.telegram_limpiar() from public, anon, authenticated;

create trigger miembro_telegram_limpiar
  after delete or update of usuario_id, negocio_id on public.miembro
  for each row execute function private.telegram_limpiar();
create trigger admin_telegram_limpiar
  after delete or update of rol, usuario_id on private.admin
  for each row execute function private.telegram_limpiar();

delete from private.telegram_chat t where not private.usuario_opera(t.usuario_id, t.negocio_id);

-- Revisión automática (2026-11-09): las llamadas de la base al bot (solicitud nueva, aviso de la mañana) llevan
-- un secreto guardado en Vault; el bot lo pide a la base (solo service_role) y rechaza las que no lo traigan.
select vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'telegram_interno',
                           'Secreto entre la base y la Edge Function telegram');

create function public.telegram_secreto_interno()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'telegram_interno'
$$;
revoke execute on function public.telegram_secreto_interno() from public, anon, authenticated;
grant execute on function public.telegram_secreto_interno() to service_role;

create or replace function private.telegram_llamar(p_cuerpo jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := 'https://gkrphmtkaavjyimfzvbd.supabase.co/functions/v1/telegram',
    body := p_cuerpo,
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-vendimax-interno', (select public.telegram_secreto_interno())),
    timeout_milliseconds := 5000
  );
$$;
