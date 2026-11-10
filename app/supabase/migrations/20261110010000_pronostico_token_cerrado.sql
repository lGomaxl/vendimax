-- Revisión automática (2026-11-10): pronostico_token_valido fallaba ABIERTO. Si el secreto 'pronostico_token' no
-- existiera en Vault, la comparación daba NULL y `if not NULL` no lanzaba error: cualquiera con la llave publicable
-- podría leer las ventas o escribir pronósticos. Ahora devuelve false en ese caso (coalesce).
create or replace function private.pronostico_token_valido(p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    p_token is not null and length(p_token) >= 32
      and p_token = (select decrypted_secret from vault.decrypted_secrets where name = 'pronostico_token'),
    false)
$$;
revoke execute on function private.pronostico_token_valido(text) from public, anon, authenticated;
