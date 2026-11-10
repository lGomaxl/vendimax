-- Pronóstico de ventas e inventario con Prophet (2026-11-09).
-- Prophet corre en Python, fuera de Supabase: un trabajo nocturno de GitHub Actions (prediccion/pronostico_nocturno.py)
-- pide los datos con pronostico_datos(), entrena y guarda con pronostico_guardar(). Las dos funciones exigen un token
-- guardado en Vault ('pronostico_token'), así GitHub no necesita la llave maestra (service_role): ese token solo sirve
-- para leer ventas/recetas/stock y escribir estas tres tablas.
-- La app (dueño y equipo, no la caja) solo LEE las tablas.

create table public.pronostico_modelo (
  punto_id bigint primary key,
  negocio_id bigint not null,
  generado_en timestamptz not null default now(),
  desde date not null,                      -- primer y último día de datos usados
  hasta date not null,
  dias_datos integer not null,              -- días con ventas registradas
  dias_cerrados integer[] not null default '{}', -- 0 = lunes … 6 = domingo
  mae_prophet numeric(12, 2),               -- error promedio diario en la validación (null si no hubo datos para validar)
  mae_base numeric(12, 2),                  -- el mismo error con el promedio de los últimos 30 días
  confianza text not null check (confianza in ('baja', 'media', 'alta')),
  nota text not null default '' check (length(nota) <= 300),
  foreign key (punto_id, negocio_id) references public.punto (id, negocio_id) on delete cascade
);

create table public.pronostico_venta (
  punto_id bigint not null,
  negocio_id bigint not null,
  dia date not null,
  esperado numeric(12, 2) not null check (esperado >= 0),
  minimo numeric(12, 2) not null check (minimo >= 0),
  maximo numeric(12, 2) not null check (maximo >= 0),
  evento text not null default '' check (length(evento) <= 120),
  primary key (punto_id, dia),
  foreign key (punto_id, negocio_id) references public.punto (id, negocio_id) on delete cascade
);
create index pronostico_venta_negocio_idx on public.pronostico_venta (negocio_id);

create table public.pronostico_insumo (
  punto_id bigint not null,
  insumo_id bigint not null,
  negocio_id bigint not null,
  consumo_dia numeric(14, 3) not null check (consumo_dia >= 0),  -- consumo promedio esperado por día abierto
  alcanza_dias integer check (alcanza_dias >= 0),                 -- null = alcanza más que el horizonte del pronóstico
  comprar numeric(14, 3) not null check (comprar >= 0),          -- para cubrir 7 días con la banda alta + el mínimo
  primary key (punto_id, insumo_id),
  foreign key (punto_id, negocio_id) references public.punto (id, negocio_id) on delete cascade,
  foreign key (insumo_id, negocio_id) references public.insumo (id, negocio_id) on delete cascade
);
create index pronostico_insumo_negocio_idx on public.pronostico_insumo (negocio_id);
create index pronostico_modelo_negocio_idx on public.pronostico_modelo (negocio_id);

alter table public.pronostico_modelo enable row level security;
alter table public.pronostico_venta enable row level security;
alter table public.pronostico_insumo enable row level security;
create policy pronostico_modelo_ver on public.pronostico_modelo
  for select to authenticated using (negocio_id in (select private.mis_negocios()));
create policy pronostico_venta_ver on public.pronostico_venta
  for select to authenticated using (negocio_id in (select private.mis_negocios()));
create policy pronostico_insumo_ver on public.pronostico_insumo
  for select to authenticated using (negocio_id in (select private.mis_negocios()));
revoke insert, update, delete, truncate on public.pronostico_modelo, public.pronostico_venta, public.pronostico_insumo
  from anon, authenticated;
revoke all on public.pronostico_modelo, public.pronostico_venta, public.pronostico_insumo from anon;

select vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'pronostico_token',
                           'Token del trabajo nocturno de pronóstico (GitHub Actions)');

create function private.pronostico_token_valido(p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_token is not null and length(p_token) >= 32
     and p_token = (select decrypted_secret from vault.decrypted_secrets where name = 'pronostico_token')
$$;
revoke execute on function private.pronostico_token_valido(text) from public, anon, authenticated;

-- Datos de los últimos 180 días de cada negocio activo: puntos, ventas (sin anuladas), recetas, insumos y stock
create function public.pronostico_datos(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.pronostico_token_valido(p_token) then
    raise exception 'Sin permiso';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'negocio_id', n.id,
      'nombre', n.nombre,
      'puntos', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre) order by p.id), '[]')
                   from public.punto p where p.negocio_id = n.id and p.activo),
      'ventas', (select coalesce(jsonb_agg(jsonb_build_object(
                    'punto_id', v.punto_id,
                    'fecha', to_char(v.fecha at time zone 'America/Bogota', 'YYYY-MM-DD"T"HH24:MI:SS'),
                    'total', v.total,
                    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                                'producto_id', (i ->> 'productoId')::bigint, 'cantidad', (i ->> 'cantidad')::numeric)), '[]')
                                from jsonb_array_elements(v.items) i)) order by v.fecha), '[]')
                   from public.pedido v
                  where v.negocio_id = n.id and v.estado <> 'anulado' and v.fecha >= now() - interval '180 days'),
      'recetas', (select coalesce(jsonb_agg(jsonb_build_object(
                     'producto_id', pr.id, 'insumo_id', (r ->> 'insumoId')::bigint, 'cantidad', (r ->> 'cantidad')::numeric)), '[]')
                    from public.producto pr, jsonb_array_elements(pr.receta) r where pr.negocio_id = n.id),
      'insumos', (select coalesce(jsonb_agg(jsonb_build_object(
                     'id', i.id, 'nombre', i.nombre, 'unidad', i.unidad, 'stock_minimo', coalesce(i.stock_minimo, 0))), '[]')
                    from public.insumo i where i.negocio_id = n.id),
      'stock', (select coalesce(jsonb_agg(jsonb_build_object('punto_id', s.punto_id, 'insumo_id', s.insumo_id, 'cantidad', s.cantidad)), '[]')
                  from public.stock s where s.negocio_id = n.id)
    ) order by n.id)
      from public.negocio n
     where n.estado <> 'suspendido'), '[]');
end
$$;
revoke execute on function public.pronostico_datos(text) from public, authenticated;
grant execute on function public.pronostico_datos(text) to anon, service_role;

-- Reemplaza el pronóstico de un punto
create function public.pronostico_guardar(p_token text, p_punto bigint, p_modelo jsonb, p_ventas jsonb, p_insumos jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_negocio bigint;
begin
  if not private.pronostico_token_valido(p_token) then
    raise exception 'Sin permiso';
  end if;
  select negocio_id into v_negocio from public.punto where id = p_punto;
  if v_negocio is null then
    raise exception 'Punto no existe';
  end if;
  if jsonb_typeof(p_ventas) <> 'array' or jsonb_typeof(p_insumos) <> 'array' or jsonb_typeof(p_modelo) <> 'object'
     or jsonb_array_length(p_ventas) > 400 or jsonb_array_length(p_insumos) > 2000 then
    raise exception 'Datos inválidos';
  end if;

  delete from public.pronostico_venta where punto_id = p_punto;
  delete from public.pronostico_insumo where punto_id = p_punto;

  insert into public.pronostico_modelo (punto_id, negocio_id, generado_en, desde, hasta, dias_datos, dias_cerrados,
                                        mae_prophet, mae_base, confianza, nota)
  values (p_punto, v_negocio, now(), (p_modelo ->> 'desde')::date, (p_modelo ->> 'hasta')::date,
          (p_modelo ->> 'dias_datos')::integer,
          coalesce((select array_agg(x::integer) from jsonb_array_elements_text(p_modelo -> 'dias_cerrados') x), '{}'),
          (p_modelo ->> 'mae_prophet')::numeric, (p_modelo ->> 'mae_base')::numeric,
          p_modelo ->> 'confianza', left(coalesce(p_modelo ->> 'nota', ''), 300))
  on conflict (punto_id) do update set
    generado_en = excluded.generado_en, desde = excluded.desde, hasta = excluded.hasta,
    dias_datos = excluded.dias_datos, dias_cerrados = excluded.dias_cerrados, mae_prophet = excluded.mae_prophet,
    mae_base = excluded.mae_base, confianza = excluded.confianza, nota = excluded.nota;

  insert into public.pronostico_venta (punto_id, negocio_id, dia, esperado, minimo, maximo, evento)
  select p_punto, v_negocio, (e ->> 'dia')::date, (e ->> 'esperado')::numeric, (e ->> 'minimo')::numeric,
         (e ->> 'maximo')::numeric, left(coalesce(e ->> 'evento', ''), 120)
    from jsonb_array_elements(p_ventas) e;

  -- Solo insumos de este negocio (la FK compuesta también lo exige)
  insert into public.pronostico_insumo (punto_id, insumo_id, negocio_id, consumo_dia, alcanza_dias, comprar)
  select p_punto, (e ->> 'insumo_id')::bigint, v_negocio, (e ->> 'consumo_dia')::numeric,
         (e ->> 'alcanza_dias')::integer, (e ->> 'comprar')::numeric
    from jsonb_array_elements(p_insumos) e
   where exists (select 1 from public.insumo i where i.id = (e ->> 'insumo_id')::bigint and i.negocio_id = v_negocio);

  return jsonb_array_length(p_ventas);
end
$$;
revoke execute on function public.pronostico_guardar(text, bigint, jsonb, jsonb, jsonb) from public, authenticated;
grant execute on function public.pronostico_guardar(text, bigint, jsonb, jsonb, jsonb) to anon, service_role;
