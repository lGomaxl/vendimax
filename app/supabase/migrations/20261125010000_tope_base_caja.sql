-- Tope a la base de efectivo al abrir la caja: son negocios pequeños.
-- Colombia: máximo $3.000.000 COP. México: máximo $50.000 MXN.
-- (El 2026-11-25 se abrió Quintas con 100.000.000.000 por error de digitación.)

create or replace function private.tope_base_caja(p_negocio bigint)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when pais = 'MX' then 50000 else 3000000 end from public.negocio where id = p_negocio;
$$;
revoke all on function private.tope_base_caja(bigint) from public, anon;
grant execute on function private.tope_base_caja(bigint) to authenticated;

-- Número con separador de miles según el país: Colombia 3.000.000, México 50,000
create or replace function private.miles(p_valor numeric, p_negocio bigint)
returns text language sql stable security definer set search_path = '' as $$
  select '$' || case when (select pais from public.negocio where id = p_negocio) = 'MX'
    then to_char(trunc(p_valor), 'FM999,999,999,999,999')
    else replace(to_char(trunc(p_valor), 'FM999,999,999,999,999'), ',', '.') end;
$$;
revoke all on function private.miles(numeric, bigint) from public, anon;
grant execute on function private.miles(numeric, bigint) to authenticated;

create or replace function public.abrir_caja(p_base numeric, p_punto bigint default null, p_pase uuid default null)
returns public.apertura language plpgsql security definer set search_path = '' as $$
declare
  d record;
  a public.apertura;
  j public.cajero;
  v_tope numeric;
  v_es_caja boolean := exists (select 1 from public.caja where usuario_id = (select auth.uid()));
begin
  if p_base is null or p_base < 0 then
    raise exception 'Escribe la base de efectivo con la que arranca la caja (0 si no hay)';
  end if;
  select * into d from private.donde_opero(p_punto);
  v_tope := private.tope_base_caja(d.negocio_id);
  if p_base > v_tope then
    raise exception 'La base de efectivo no puede pasar de % (escribiste %). Revisa los ceros.',
      private.miles(v_tope, d.negocio_id), private.miles(p_base, d.negocio_id);
  end if;
  perform 1 from public.negocio where id = d.negocio_id for update;
  select * into a from public.apertura where punto_id = d.punto_id and cerrada_en is null;
  if found then
    raise exception 'La caja de este punto ya está abierta (desde %)',
      to_char(a.abierta_en at time zone private.zona_de(d.negocio_id), 'HH12:MI a.m.');
  end if;
  if not v_es_caja then
    if p_pase is not null then
      j := private.usar_pase(p_pase, d.punto_id);
      d.cajero_id := j.id;
      d.quien := j.nombre;
    elsif exists (select 1 from private.empleados_de_punto(d.punto_id)) then
      raise exception 'Pide el PIN del responsable de caja para abrirla';
    end if;
  end if;
  insert into public.apertura (negocio_id, punto_id, base, abierta_por, cajero_id)
  values (d.negocio_id, d.punto_id, round(p_base, 2), coalesce(d.quien, 'Cajero'), d.cajero_id)
  returning * into a;
  return a;
end
$$;
revoke all on function public.abrir_caja(numeric, bigint, uuid) from public, anon;
grant execute on function public.abrir_caja(numeric, bigint, uuid) to authenticated;
