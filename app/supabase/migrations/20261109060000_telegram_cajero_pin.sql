-- Revisión automática de seguridad (2026-11-09): con el turno de un cajero abierto, cualquiera podía conectar SU
-- Telegram a nombre de ese cajero y seguir vendiendo a su nombre después. Ahora:
--  · caja_codigo_telegram pide el PIN del cajero (los fallos cuentan para su bloqueo, como al entrar).
--  · La conexión guarda el hash del PIN de ese momento: si el dueño le cambia el PIN, deja de valer.
--  · Solo vale si el punto todavía tiene un celular de caja vinculado.
--  · Los jefes con Telegram reciben un aviso cada vez que un cajero conecta el suyo.

alter table private.telegram_cajero add column pin_hash text;
delete from private.telegram_cajero;  -- conexiones de antes de este cambio: que se conecten otra vez con PIN

drop function public.caja_codigo_telegram();
create function public.caja_codigo_telegram(p_pin text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c public.caja := private.mi_caja();
  h text;
  v_fallos integer;
  k text := 'c' || left(encode(extensions.gen_random_bytes(9), 'hex'), 17);
begin
  if c.bloqueada_hasta > now() then
    return jsonb_build_object('ok', false, 'error', 'Demasiados intentos. Espera unos minutos.');
  end if;
  select hash into h from private.cajero_pin where cajero_id = c.cajero_id;
  if h is null or coalesce(p_pin, '') !~ '^[0-9]{4}$' or extensions.crypt(p_pin, h) <> h then
    update private.cajero_pin set fallos = fallos + 1 where cajero_id = c.cajero_id returning fallos into v_fallos;
    if v_fallos >= 10 then
      update public.cajero set bloqueado = true where id = c.cajero_id;
    end if;
    insert into private.intento_pin (negocio_id, cajero_id, caja_nombre, punto_id)
    values (c.negocio_id, c.cajero_id, c.nombre, c.punto_id);
    return jsonb_build_object('ok', false, 'error', 'PIN incorrecto');
  end if;
  update private.cajero_pin set fallos = 0 where cajero_id = c.cajero_id;
  delete from private.telegram_codigo_cajero where vence < now() or cajero_id = c.cajero_id;
  insert into private.telegram_codigo_cajero values (k, c.negocio_id, c.punto_id, c.cajero_id, now() + interval '15 minutes');
  return jsonb_build_object('ok', true, 'codigo', k);
end
$$;
revoke execute on function public.caja_codigo_telegram(text) from public, anon;
grant execute on function public.caja_codigo_telegram(text) to authenticated;

create or replace function private.telegram_cajero_valido(p_chat bigint)
returns private.telegram_cajero
language sql
stable
set search_path = ''
as $$
  select t.* from private.telegram_cajero t
    join public.cajero c on c.id = t.cajero_id and c.activo and not c.bloqueado
    join private.cajero_pin k on k.cajero_id = t.cajero_id and k.hash = t.pin_hash
    join public.punto p on p.id = t.punto_id and p.activo
    join public.negocio n on n.id = t.negocio_id and n.estado <> 'suspendido'
   where t.chat_id = p_chat
     and exists (select 1 from public.caja cj where cj.punto_id = t.punto_id)
$$;

create or replace function public.telegram_vincular_cajero(p_codigo text, p_chat bigint, p_nombre text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k private.telegram_codigo_cajero;
begin
  delete from private.telegram_codigo_cajero where codigo = p_codigo and vence > now() returning * into k;
  if not found then
    return null;
  end if;
  insert into private.telegram_cajero (chat_id, negocio_id, punto_id, cajero_id, nombre, pin_hash)
  values (p_chat, k.negocio_id, k.punto_id, k.cajero_id, left(coalesce(p_nombre, ''), 60),
          (select hash from private.cajero_pin where cajero_id = k.cajero_id))
  on conflict (chat_id) do update
    set negocio_id = excluded.negocio_id, punto_id = excluded.punto_id, cajero_id = excluded.cajero_id,
        nombre = excluded.nombre, pin_hash = excluded.pin_hash, creado_en = now();
  delete from private.telegram_borrador where chat_id = p_chat;
  -- 'jefes': chats de Telegram de quienes operan el negocio, para avisarles de la conexión
  return (select jsonb_build_object('negocio', n.nombre, 'punto', p.nombre, 'cajero', c.nombre,
                                    'jefes', coalesce((select jsonb_agg(t.chat_id) from private.telegram_chat t
                                                        where t.negocio_id = k.negocio_id
                                                          and private.usuario_opera(t.usuario_id, t.negocio_id)), '[]'))
            from public.negocio n, public.punto p, public.cajero c
           where n.id = k.negocio_id and p.id = k.punto_id and c.id = k.cajero_id);
end
$$;

