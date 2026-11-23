-- Suscripción de VendiMax: lo que paga cada negocio por usar la plataforma.
--   México:   $250 MXN al mes, suscripción automática de Mercado Pago (preapproval).
--   Colombia: $50.000 COP al mes, pago mes a mes con Wompi (Web Checkout).
-- Cada negocio nuevo tiene 1 mes de prueba gratis. Después de la fecha pagada hay 3 días de gracia;
-- pasados esos días no se puede abrir caja ni registrar ventas (los datos se conservan y se pueden ver).
-- Los negocios que ya existían quedan como "cortesía" (no pagan) hasta que el equipo diga otra cosa.
-- Solo la Edge Function `suscripcion` (service_role) escribe pagos y fechas; el equipo usa admin_suscripcion.

create table public.suscripcion (
  negocio_id bigint primary key references public.negocio (id) on delete cascade,
  -- prueba: dentro del mes gratis · activa: pagando · cortesia: no paga (equipo) · cancelada: el dueño la canceló
  plan text not null default 'prueba' check (plan in ('prueba', 'activa', 'cortesia', 'cancelada')),
  prueba_hasta timestamptz not null default now() + interval '30 days',
  pagado_hasta timestamptz,
  proveedor text check (proveedor in ('mercadopago', 'wompi', 'manual')),
  -- Mercado Pago: id y link de la suscripción automática y su estado allá (pending, authorized, paused, canceled)
  mp_preapproval_id text unique,
  mp_link text,
  mp_estado text,
  actualizado_en timestamptz not null default now()
);

create table public.pago_suscripcion (
  id bigint generated always as identity primary key,
  negocio_id bigint not null references public.negocio (id) on delete cascade,
  proveedor text not null check (proveedor in ('mercadopago', 'wompi', 'manual')),
  -- Referencia nuestra (Wompi) o id del pago del proveedor: nunca se cuenta dos veces el mismo pago
  referencia text not null unique check (referencia ~ '^[A-Za-z0-9_.:-]{1,80}$'),
  externo_id text,
  monto numeric(12, 2) not null check (monto >= 0),
  moneda text not null check (moneda in ('MXN', 'COP')),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aprobado', 'rechazado')),
  periodo_hasta timestamptz,
  nota text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index pago_suscripcion_negocio_idx on public.pago_suscripcion (negocio_id, creado_en desc);

alter table public.suscripcion enable row level security;
alter table public.pago_suscripcion enable row level security;
-- Solo lectura para el dueño (negocio entero) y el equipo; nadie escribe desde la app
create policy suscripcion_ver on public.suscripcion for select to authenticated
  using (negocio_id in (select private.negocios_enteros_ver()));
create policy pago_suscripcion_ver on public.pago_suscripcion for select to authenticated
  using (negocio_id in (select private.negocios_enteros_ver()));
revoke all on public.suscripcion, public.pago_suscripcion from anon;
revoke insert, update, delete on public.suscripcion, public.pago_suscripcion from authenticated;
grant select on public.suscripcion, public.pago_suscripcion to authenticated;

-- Los que ya existen: cortesía. Los nuevos: un mes de prueba desde que se crean.
insert into public.suscripcion (negocio_id, plan, prueba_hasta)
select id, 'cortesia', now() from public.negocio
on conflict (negocio_id) do nothing;

create function private.suscripcion_nueva()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.suscripcion (negocio_id, plan, prueba_hasta)
  values (new.id, 'prueba', now() + interval '30 days')
  on conflict (negocio_id) do nothing;
  return new;
end
$$;
create trigger negocio_suscripcion after insert on public.negocio
  for each row execute function private.suscripcion_nueva();

-- ¿Puede vender? Cortesía siempre; si no, hasta el fin de la prueba o de lo pagado, más 3 días de gracia.
create function private.suscripcion_al_dia(p_negocio bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select s.plan = 'cortesia'
        or greatest(s.prueba_hasta, coalesce(s.pagado_hasta, s.prueba_hasta)) + interval '3 days' > now()
      from public.suscripcion s where s.negocio_id = p_negocio
  ), true);
$$;
revoke all on function private.suscripcion_al_dia(bigint) from public, anon;
grant execute on function private.suscripcion_al_dia(bigint) to authenticated, service_role;

-- Bloqueo: sin suscripción al día no se abre caja ni entra una venta (web, celular o bot).
-- El equipo de VendiMax (importar datos, arreglos) no se bloquea.
create function private.exigir_suscripcion()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not private.suscripcion_al_dia(new.negocio_id) and not coalesce((select private.es_admin()), false) then
    raise exception 'La suscripción de VendiMax de este negocio venció. El dueño puede pagarla en Configuración → Suscripción para seguir vendiendo.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;
create trigger pedido_exigir_suscripcion before insert on public.pedido
  for each row execute function private.exigir_suscripcion();
create trigger apertura_exigir_suscripcion before insert on public.apertura
  for each row execute function private.exigir_suscripcion();

-- Suma un mes pagado a partir de lo que esté vigente (prueba o último pago), nunca desde el pasado.
-- La usa la Edge Function al confirmar un pago aprobado. Devuelve la nueva fecha.
create function public.suscripcion_sumar_mes(p_negocio bigint, p_proveedor text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_hasta timestamptz;
begin
  update public.suscripcion s
     set pagado_hasta = greatest(now(), s.prueba_hasta, coalesce(s.pagado_hasta, now())) + interval '1 month',
         plan = case when s.plan = 'cortesia' then 'cortesia' else 'activa' end,
         proveedor = p_proveedor,
         actualizado_en = now()
   where s.negocio_id = p_negocio
  returning pagado_hasta into v_hasta;
  return v_hasta;
end
$$;
revoke all on function public.suscripcion_sumar_mes(bigint, text) from public, anon, authenticated;
grant execute on function public.suscripcion_sumar_mes(bigint, text) to service_role;

-- Equipo de VendiMax: poner cortesía, volver a cobro normal o registrar un pago hecho por fuera (+1 mes).
create function public.admin_suscripcion(p_negocio bigint, p_accion text, p_nota text default null)
returns public.suscripcion language plpgsql security definer set search_path = '' as $$
declare
  s public.suscripcion;
  v_moneda text;
begin
  if not coalesce((select private.es_admin()), false) then
    raise exception 'Solo el equipo de VendiMax' using errcode = '42501';
  end if;
  insert into public.suscripcion (negocio_id, plan, prueba_hasta) values (p_negocio, 'prueba', now())
  on conflict (negocio_id) do nothing;
  if p_accion = 'cortesia' then
    update public.suscripcion set plan = 'cortesia', actualizado_en = now() where negocio_id = p_negocio;
  elsif p_accion = 'cobrar' then
    update public.suscripcion
       set plan = case when pagado_hasta > now() then 'activa' else 'prueba' end,
           -- Quien pasa de cortesía a pagar arranca con su mes de prueba desde hoy
           prueba_hasta = case when plan = 'cortesia' then greatest(prueba_hasta, now() + interval '30 days') else prueba_hasta end,
           actualizado_en = now()
     where negocio_id = p_negocio;
  elsif p_accion = 'pago_manual' then
    select case when pais = 'MX' then 'MXN' else 'COP' end into v_moneda from public.negocio where id = p_negocio;
    insert into public.pago_suscripcion (negocio_id, proveedor, referencia, monto, moneda, estado, nota, periodo_hasta)
    values (p_negocio, 'manual', 'manual-' || p_negocio || '-' || extract(epoch from now())::bigint,
            case when v_moneda = 'MXN' then 250 else 50000 end, v_moneda, 'aprobado', left(p_nota, 200),
            public.suscripcion_sumar_mes(p_negocio, 'manual'));
  else
    raise exception 'Acción no válida';
  end if;
  select * into s from public.suscripcion where negocio_id = p_negocio;
  return s;
end
$$;
revoke all on function public.admin_suscripcion(bigint, text, text) from public, anon;
grant execute on function public.admin_suscripcion(bigint, text, text) to authenticated;

-- Para la Edge Function: quién pide (dueño del negocio entero o equipo), país, correo y datos para cobrar
create function public.suscripcion_permiso(p_negocio bigint)
returns table (negocio_id bigint, nombre text, slug text, pais text, correo text, puede_pagar boolean)
language sql stable security definer set search_path = '' as $$
  select n.id, n.nombre, n.slug, n.pais::text, (select email from auth.users where id = (select auth.uid()))::text,
         n.id in (select private.negocios_enteros())
    from public.negocio n
   where n.id = p_negocio and n.id in (select private.negocios_enteros_ver());
$$;
revoke all on function public.suscripcion_permiso(bigint) from public, anon;
grant execute on function public.suscripcion_permiso(bigint) to authenticated;
