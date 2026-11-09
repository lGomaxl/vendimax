-- Revisión automática (2026-11-09): caja_codigo_telegram comparaba el PIN aunque el cajero ya estuviera bloqueado y
-- sin la espera del celular, así que se podía seguir probando PIN. Ahora se comporta como iniciar_turno:
-- cajero bloqueado → no compara; cada 5 fallos el celular espera 5 min → 30 min → 2 h; 10 fallos → cajero bloqueado.
create or replace function public.caja_codigo_telegram(p_pin text)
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
  if exists (select 1 from public.cajero where id = c.cajero_id and bloqueado) then
    return jsonb_build_object('ok', false, 'error',
      'Este cajero quedó bloqueado por muchos intentos fallidos. El dueño debe ponerle un PIN nuevo en Configuración.');
  end if;
  select hash into h from private.cajero_pin where cajero_id = c.cajero_id;
  if h is null or coalesce(p_pin, '') !~ '^[0-9]{4}$' or extensions.crypt(p_pin, h) <> h then
    update public.caja
       set intentos = case when intentos + 1 >= 5 then 0 else intentos + 1 end,
           bloqueos = case when intentos + 1 >= 5 then bloqueos + 1 else bloqueos end,
           bloqueada_hasta = case when intentos + 1 >= 5 then now() + case bloqueos
                                     when 0 then interval '5 minutes'
                                     when 1 then interval '30 minutes'
                                     else interval '2 hours' end end
     where id = c.id;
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
