-- Revisión automática de seguridad (2026-11-08): con IPv6 una sola conexión suele tener miles de
-- direcciones (un bloque /64), y rotándolas se saltaba el límite por IP. Ahora una IPv6 cuenta por su
-- bloque /64; una IPv4, por su dirección. Un valor que no sea una IP válida va a un contador común.

create or replace function private.ip_visitante()
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  h json := nullif(current_setting('request.headers', true), '')::json;
  ip text;
  a inet;
begin
  ip := coalesce(nullif(trim(h ->> 'cf-connecting-ip'), ''),
                 nullif(trim(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1)), ''));
  if ip is null then
    return 'sin-ip';
  end if;
  begin
    a := ip::inet;
  exception when others then
    return 'ip-invalida';
  end;
  if family(a) = 6 then
    return network(set_masklen(a, 64))::text;
  end if;
  return host(a);
end
$$;
revoke execute on function private.ip_visitante() from public, anon, authenticated;
