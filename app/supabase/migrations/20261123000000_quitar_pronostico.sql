-- Quitar el pronóstico automático (2026-11-23, pedido del usuario).
-- El modelo predictivo con Prophet es trabajo de clase que hacen el usuario y su equipo a mano en Google Colab;
-- no debe quedar funcionando en VendiMax. La app publicada (versión e3a0537c) ya no lee estas tablas.
-- Borra lo que crearon 20261109090000_pronostico.sql y 20261110010000_pronostico_token_cerrado.sql.

drop function if exists public.pronostico_guardar(text, bigint, jsonb, jsonb, jsonb);
drop function if exists public.pronostico_datos(text);
drop function if exists private.pronostico_token_valido(text);

drop table if exists public.pronostico_insumo;
drop table if exists public.pronostico_venta;
drop table if exists public.pronostico_modelo;

delete from vault.secrets where name = 'pronostico_token';
