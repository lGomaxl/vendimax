# Roles y puntos de venta (definido con el usuario el 2026-11-06)

## Quién es quién
- **Equipo de VendiMax** (roles dados desde la página, sección "Equipo de VendiMax (roles)" del panel; tabla `private.admin.rol`, migración `20261107204535_roles_plataforma.sql`):
  - **Dueño de VendiMax** (`plataforma`, el usuario): todo, y es el ÚNICO que da y quita roles. No se puede quitar su propio rol.
  - **Administrador completo** (`completo`, ej. el socio): crea, edita, suspende y borra negocios; no maneja roles.
  - **Soporte** (`soporte`): ve todos los negocios y ayuda a editarlos (productos, inventario, puntos, configuración); NO crea, borra ni suspende negocios, NO ve clientes (nombre/celular) ni los correos de los dueños. Desde 2026-11-07 (migración `correcciones_menores`) tampoco maneja cajeros ni celulares de caja, ni hace cierres, ni crea/edita/anula ventas o egresos: solo los ve (`private.negocios_operables()`).
  - Solo a correos que ya tienen cuenta (no anónimas). Funciones: `mi_rol()`, `roles_equipo()`, `dar_rol(correo, rol)`, `quitar_rol(correo)`; internas `private.es_admin()` (plataforma/completo), `private.es_equipo()` (cualquiera), `private.es_dueno_plataforma()`, `private.negocios_con_clientes()`.
- **Dueño**: el cliente que paga VendiMax (ej. el de Barona). Ve y maneja todo de SU negocio: ventas de todos sus puntos, reportes, productos y precios, inventario de cada punto, empleados, cierres de caja. Web y celular.
- **Cajero (empleado)**: vende en un punto. Por ahora NO hay rol de encargado de punto (se agrega si un cliente lo pide).

## Puntos de venta
- Un negocio tiene uno o varios puntos (ej. Barona Centro, Barona Norte). Los datos actuales de Barona pasan a un primer punto.
- Cada venta queda marcada con su punto y con el cajero que la hizo.
- **Inventario por punto**: cada punto tiene su propio stock de insumos. Los productos, precios y recetas son del negocio (iguales en todos los puntos).

## Cómo entra el cajero
- El dueño deja un celular o tablet del punto **vinculado como caja** de ese punto. Esa caja solo puede ver y tocar ese punto, aunque alguien salga de la pantalla de PIN.
- Cada cajero entra con un **PIN de 4 números** (cambio de turno rápido). Las ventas y los cierres quedan a su nombre.
- El dueño crea los cajeros y sus PIN desde la web, y puede desactivarlos.

## Qué puede hacer el cajero (solo en su punto)
- Vender.
- Anular ventas.
- Ver las ventas del día.
- Hacer el cierre de caja (queda guardado).
- Registrar entradas de inventario (cuando llega el proveedor).
- NO puede: cambiar precios ni productos, ver reportes, ver otros puntos u otros días, ni administrar cajeros.

## Cierre de caja guardado
- Al cerrar se guarda: punto, cajero, fecha y hora, ventas por método, efectivo esperado, efectivo contado y diferencia (cuadra / sobra / falta), y una nota.
- El dueño ve todos los cierres en la web, por punto y por cajero.

## Diseño técnico propuesto (para construir)
- Tablas nuevas: `punto` (por negocio), `cajero` (nombre, PIN con hash, punto, activo), `cierre`, `stock_punto` (insumo × punto). `pedido` gana `punto_id` y `cajero_id`.
- Celular de caja = sesión **anónima** de Supabase vinculada a un punto con un código de un solo uso que genera el dueño (`vincular_caja(codigo)`). RLS: esa sesión solo ve su punto y solo puede llamar las funciones de la caja. Ojo: los anónimos tienen el rol `authenticated`, así que las políticas deben exigir el vínculo, nunca solo `to authenticated`.
- El PIN se verifica en la base de datos (hash con pgcrypto), con límite de intentos por caja.
- `registrar_venta` recibe el punto y el cajero, y descuenta el stock de ESE punto.

## Fases
1. **Puntos de venta**: crear puntos en la web; ventas e inventario por punto; reportes filtrables por punto.
2. **Cajeros y caja vinculada**: el dueño crea cajeros con PIN; vincula el celular con un código; pantalla de PIN en la caja; permisos del cajero.
3. **Cierres guardados y vista del dueño**: cierres en la base de datos y comparativos por punto y cajero.

## Cómo quedó construido (2026-11-07)
- Migración `app/supabase/migrations/20261107010603_cajeros_y_cierres.sql`. Tablas `cajero` (el PIN cifrado aparte, en `private.cajero_pin`), `caja` (celular vinculado = sesión anónima), `cierre`, `private.codigo_caja`; `pedido` ganó `cajero_id`, `anulado_en`, `anulado_por`.
- **Cambio frente al plan**: el cajero es del NEGOCIO, no de un punto (puede trabajar en Quintas o Restrepo); el punto lo pone el celular vinculado.
- La caja solo LEE (su negocio, su punto, ventas y cierres de hoy) y escribe por `caja_vender`, `caja_anular`, `caja_entrada`, `cerrar_caja` (security definer, exigen caja vinculada y cajero en turno).
- El cierre cubre desde el último cierre de hoy en ese punto (o la medianoche) hasta ahora; lo calcula la base de datos. Tras un cierre, el cajero ya no anula esas ventas.
- Una cuenta anónima nunca puede ser miembro de un negocio (trigger `miembro_no_anonimo`).
- Pendiente: registro de quién hizo cada entrada de inventario (hoy solo suma el stock), base de caja (sencillo) en el cierre, bloqueo automático por inactividad.
