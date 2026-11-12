-- Aviso inmediato de poco inventario (pedido del usuario, 2026-11-12).
-- Antes solo salía el resumen de la mañana (telegram_avisos, 8 a. m.). Ahora, cuando un movimiento de stock deja un
-- insumo en su mínimo o por debajo (venta, ajuste, traslado), la base llama al bot igual que con cierres y anuladas
-- (trigger → private.telegram_llamar → Edge Function). El bot pide los datos a public.telegram_stock_bajo, que solo
-- ejecuta service_role y marca 'bajo:punto:insumo:día' en private.telegram_enviado: máximo un aviso por insumo, punto y día.

create function public.telegram_stock_bajo(p_punto bigint, p_insumo bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_negocio bigint;
  v_chats jsonb;
  v_dia date;
  r record;
begin
  select p.negocio_id, p.nombre as punto, i.nombre, i.unidad, i.stock_minimo as minimo,
         coalesce(st.cantidad, 0) as hay
    into r
    from public.punto p
    join public.insumo i on i.id = p_insumo and i.negocio_id = p.negocio_id
    left join public.stock st on st.insumo_id = i.id and st.punto_id = p.id
   where p.id = p_punto and p.activo;
  if not found or r.minimo is null or r.minimo <= 0 or r.hay > r.minimo then
    return null;
  end if;
  v_negocio := r.negocio_id;
  v_chats := private.telegram_chats(v_negocio);
  v_dia := (now() at time zone private.zona_de(v_negocio))::date;
  if v_chats = '[]'::jsonb or not private.telegram_marcar('bajo:' || p_punto || ':' || p_insumo || ':' || v_dia) then
    return null;
  end if;
  return jsonb_build_object(
    'negocio', (select nombre from public.negocio where id = v_negocio),
    'bot_token', private.telegram_token(v_negocio),
    'punto_id', p_punto,
    'punto', r.punto,
    'item', jsonb_build_object('nombre', r.nombre, 'unidad', r.unidad, 'hay', r.hay, 'minimo', r.minimo,
                               'cantidad', private.cantidad_pedir(r.hay, r.minimo, r.unidad)),
    'chats', v_chats);
end
$$;
revoke execute on function public.telegram_stock_bajo(bigint, bigint) from public, anon, authenticated;
grant execute on function public.telegram_stock_bajo(bigint, bigint) to service_role;

-- Solo dispara cuando el stock CRUZA el mínimo (estaba por encima y quedó en el mínimo o debajo)
create function private.stock_bajo_avisar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_minimo numeric;
begin
  select stock_minimo into v_minimo from public.insumo where id = new.insumo_id;
  if v_minimo is null or v_minimo <= 0 or new.cantidad > v_minimo then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.cantidad <= v_minimo then
    return null;
  end if;
  if private.telegram_chats(new.negocio_id) <> '[]'::jsonb
     and not exists (select 1 from private.telegram_enviado
                      where clave = 'bajo:' || new.punto_id || ':' || new.insumo_id || ':'
                                    || (now() at time zone private.zona_de(new.negocio_id))::date) then
    perform private.telegram_llamar(jsonb_build_object('tipo', 'bajo', 'punto', new.punto_id, 'insumo', new.insumo_id));
  end if;
  return null;
end
$$;
revoke execute on function private.stock_bajo_avisar() from public, anon, authenticated;

create trigger stock_bajo_avisar
  after insert or update of cantidad on public.stock
  for each row execute function private.stock_bajo_avisar();
