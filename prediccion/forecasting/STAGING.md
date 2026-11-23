# Validación de pronósticos V2 en staging · VendiMax

**Estado:** código preparado y pruebas PostgreSQL desechables automatizadas. **NO se ha aplicado ninguna migración a la base real ni a Supabase staging.** El objetivo es verificar la instalación real antes de integrar a producción.

## 1. Preparar un proyecto de staging independiente

Crea un proyecto Supabase diferente al que usa VendiMax hoy, con URL y referencia propias. No copies secretos de producción. Configura primero el esquema vigente (incluyendo `private.mis_negocios()`, `private.negocios_enteros_ver()`, `private.puntos_encargado()`, `public.punto` y sus claves foráneas).

Utiliza **datos ficticios, no información personal ni transacciones de clientes reales**. Para la matriz de aceptación, prepara:

| Perfil | Negocio | Sucursal que debe poder consultar |
| --- | --- | --- |
| Dueño A | 1 | 1 y 5 |
| Encargado A | 1 | Solo 5 |
| Dueño B | 12 | Solo 11 |
| Usuario ajeno | Ninguno | Ninguna |

Cada una de esas sucursales requiere al menos un pronóstico operativo publicado por la RPC. Crea ventas sintéticas con fechas recientes (mínimo 3 días con registros en los últimos 14) para obtener el baseline preliminar. No reutilices ventas colombianas como ventas mexicanas.

## 2. Revisar el contrato SQL antes de aplicarlo

Archivo: `prediccion/sql/forecast_v2_review_only.sql`.

Contiene dos tablas (`forecast_run`, `forecast_value`), índices, RLS y la RPC `forecast_v2_guardar(jsonb,jsonb)`. Las tablas se leen por `authenticated` de acuerdo con los permisos de negocio/sucursal. La RPC es **SECURITY INVOKER** y su ejecución está autorizada únicamente a `service_role`. El navegador no puede invocarla y el escritor no comparte secretos con React.

**Este SQL está intencionalmente fuera de `app/supabase/migrations/`. No lo ejecutes en el proyecto productivo.** Antes de aplicarlo en staging, inspecciona las políticas SQL actuales y los permisos de los roles. Si se cambia el esquema de `punto` o `miembro`, revisa primero las claves/funciones de la RPC.

## 3. Prueba automática sin Supabase ni secretos

Desde `prediccion/`:

```bash
python -m unittest discover -s tests -p 'test_*.py' -v
```

Además, GitHub Actions ejecuta `tests/sql/staging_fixture.sql` + el borrador V2 + `tests/sql/assert_forecast_v2.sql` en PostgreSQL 16 desechable. Comprueba identidad y sucursal, ausencia de acceso anónimo, restricciones de inserción, idempotencia, horizontes válidos y rechazos. **Esto no sustituye las pruebas reales de Supabase Auth/PostgREST/RLS.**

## 4. Configurar secretos de staging solo en el backend local

Usa un archivo `prediccion/.env` **no versionado** y confirma que apunte a otro proyecto:

```dotenv
SUPABASE_URL=https://PRODUCTION_REF.supabase.co
SUPABASE_STAGING_URL=https://STAGING_REF.supabase.co
VENDIMAX_STAGING_PROJECT_REF=STAGING_REF
SUPABASE_STAGING_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_STAGING_SECRET_KEY=sb_secret_...
VENDIMAX_STAGING_EMAIL=dueno-staging@example.test
VENDIMAX_STAGING_WRITE_ENABLED=NO
```

La clave `sb_secret_` **nunca se guarda en Vite, `VITE_*`, GitHub, un screenshot o el frontend**. Una clave de `service_role` ignora RLS y puede acceder a todo el proyecto, por eso el escritor solo debe correr en un entorno backend controlado. La nueva clave opaca va en el header `apikey`, no como JWT de usuario.

## 5. Ejecutar evaluate() → forecast() → payload (solo lectura)

Desde `prediccion/`:

```bash
python -m forecasting.staging_publish --negocio 1 --punto 5 --sin-prophet
```

El comando abre sesión como usuario normal del **proyecto staging**, evalúa datos recientes, prepara `forecast_run` + `forecast_value`, pero **no escribe nada** sin `--publish`.

Cuando el SQL esté instalado en staging y el perfil de dueño haya sido comprobado, activa localmente `VENDIMAX_STAGING_WRITE_ENABLED=YES` y ejecuta:

```bash
python -m forecasting.staging_publish \
  --negocio 1 --punto 5 --sin-prophet \
  --publish --confirm-project-ref STAGING_REF
```

Repite con negocio 1/punto 1 y negocio 12/punto 11. Para evitar hacerlo accidentalmente en producción, el escritor exige que el hostname corresponda exactamente a `STAGING_REF` y bloquea un URL igual a `SUPABASE_URL`.

La RPC verifica horizonte diario consecutivo, datos no negativos, frescura, relación negocio/punto, no publicar investigación y run_key idempotente. **No se implementó ningún cron que lo ejecute automáticamente.**

## 6. Verificar RLS real de staging con cuatro cuentas

Configura solamente correos ficticios o de prueba en el `.env`:

```dotenv
VENDIMAX_STAGING_OWNER1_EMAIL=owner-a@example.test
VENDIMAX_STAGING_MANAGER5_EMAIL=manager-5@example.test
VENDIMAX_STAGING_OWNER12_EMAIL=owner-b@example.test
VENDIMAX_STAGING_OUTSIDER_EMAIL=unrelated@example.test
```

Después:

```bash
python -m forecasting.verify_staging_rls
```

Solicita las contraseñas por consola y comprueba filas visibles en `forecast_run` y `forecast_value`, sin consultar ni modificar producción.

**Criterios de aceptación:** negocio 1 ve 1+5, el encargado ve solo 5, negocio 12 ve solo 11, usuario ajeno ve cero. Si cualquiera recibe filas fuera de su alcance, detener la integración.

## 7. Revisar Inteligencia en la app (solo staging)

El frontend ya contiene `PronosticoAdaptativo` y el lector de datos V2. Con staging poblado y RLS aprobado, configura en el **frontend de staging**:

```dotenv
VITE_FORECAST_V2_ENABLED=true
```

La aplicación deberá estar conectada al proyecto staging mediante sus variables públicas. Verifica mensajes de baseline preliminar, días observados, MAE cuando corresponda, fechas locales, bloqueo de datos viejos y vista vacía.

**No habilitar la bandera en producción mientras falten pruebas de usuarios reales, observabilidad, backtesting y aprobación del equipo.**

## 8. Decisión de salida y próximos módulos

Solo cuando staging supere todas las pruebas y exista revisión del SQL podemos preparar una migración permanente. Los siguientes componentes son demanda por producto/SKU, recetas configurables y reabastecimiento que aproveche `plan_compras`, `dias_entrega`, `vida_util_dias` y stock por punto. No disparar compras ni Telegram a partir de tres ventas preliminares.

Todo se trabaja en `feature/danielmalvaez`. **Nunca merge a main sin autorización explícita.**
