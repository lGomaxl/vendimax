-- Límite por IP (2026-11-08): ip_visitante() tomaba la primera IP de x-forwarded-for, que la escribe el
-- propio visitante (comprobado: una petición con "X-Forwarded-For: 203.0.113.77" quedó contada con esa
-- IP inventada). Ahora usa cf-connecting-ip, que pone Cloudflare (la entrada de Supabase) y reemplaza
-- lo que mande el visitante. Si algún día no llega, sigue con x-forwarded-for como antes.

create or replace function private.ip_visitante()
returns text
language sql
stable
set search_path = ''
as $$
  with h as (select nullif(current_setting('request.headers', true), '')::json as j)
  select coalesce(
    nullif(trim(h.j ->> 'cf-connecting-ip'), ''),
    nullif(trim(split_part(coalesce(h.j ->> 'x-forwarded-for', ''), ',', 1)), ''),
    'sin-ip')
  from h;
$$;
revoke execute on function private.ip_visitante() from public, anon, authenticated;
