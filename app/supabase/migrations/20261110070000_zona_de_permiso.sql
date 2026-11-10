-- Arreglo (2026-11-10): private.inicio_dia() (política pedido_caja y otras de la caja) llama a private.zona_de(),
-- pero esa función quedó sin permiso para authenticated → el celular de caja recibía 403 al leer las ventas del día.
-- Las pruebas con marcha atrás corrieron como postgres y no lo vieron. zona_de solo devuelve la zona horaria del negocio.
grant execute on function private.zona_de(bigint) to authenticated;
