-- Hallazgo F5 de Claude Security (2026-11-08): un dueño podía guardar en negocio.fidelidad una meta
-- gigante (p. ej. 100.000.000) por PostgREST, y la tarjeta de sellos colgaba el navegador de quien
-- la abriera (equipo de VendiMax o clientes del QR). Ahora la base exige valores razonables.

create or replace function private.fidelidad_valida(f jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when jsonb_typeof(f) <> 'object'
      or jsonb_typeof(f -> 'meta') <> 'number'
      or jsonb_typeof(f -> 'bonoPrimera') <> 'number'
      or jsonb_typeof(f -> 'minimo') <> 'number'
      or jsonb_typeof(f -> 'premio') <> 'string'
      then false
    else (f ->> 'meta')::numeric between 1 and 50
     and (f ->> 'meta')::numeric = trunc((f ->> 'meta')::numeric)
     and (f ->> 'bonoPrimera')::numeric between 0 and 50
     and (f ->> 'bonoPrimera')::numeric = trunc((f ->> 'bonoPrimera')::numeric)
     and (f ->> 'minimo')::numeric between 0 and 100000000
     and length(f ->> 'premio') between 1 and 120
     and length(f::text) <= 1000
  end
$$;

alter table public.negocio
  add constraint negocio_fidelidad_valida check (private.fidelidad_valida(fidelidad));
