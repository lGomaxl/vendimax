-- Una venta solo puede tener un cliente del MISMO negocio.
-- Antes pedido.cliente_id apuntaba a cliente(id) sin mirar el negocio, así que un negocio
-- podía sumarle sellos a un cliente de otro. Mismo patrón que cajero y punto (FK compuesta).

alter table public.cliente
  add constraint cliente_id_negocio_key unique (id, negocio_id);

alter table public.pedido
  drop constraint pedido_cliente_id_fkey;

alter table public.pedido
  add constraint pedido_cliente_fkey
  foreign key (cliente_id, negocio_id) references public.cliente (id, negocio_id)
  on delete set null (cliente_id);

-- Defensa extra: la tarjeta solo cuenta compras del negocio del cliente.
create or replace function private.tarjeta(p_cliente bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'cliente', jsonb_build_object('id', c.id, 'nombre', split_part(trim(c.nombre), ' ', 1), 'canjes', c.canjes),
    'compras', (
      select count(*) from public.pedido p
       where p.cliente_id = c.id and p.negocio_id = c.negocio_id and p.estado <> 'anulado'
    ),
    'comprasConSello', (
      select count(*) from public.pedido p
       where p.cliente_id = c.id and p.negocio_id = c.negocio_id and p.estado <> 'anulado'
         and p.total >= coalesce((n.fidelidad ->> 'minimo')::numeric, 0)
    )
  )
  from public.cliente c
  join public.negocio n on n.id = c.negocio_id
  where c.id = p_cliente;
$$;
revoke execute on function private.tarjeta(bigint) from public, anon, authenticated;
