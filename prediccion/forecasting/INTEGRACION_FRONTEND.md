# Integración VendiMax Inteligencia + ForecastingEngine (23 nov 2026)

## Estado de las ramas

- El 23-11 se incorporó **main → feature/danielmalvaez** por [PR #1](https://github.com/lGomaxl/vendimax/pull/1). La dirección fue hacia la rama de trabajo; **main NO recibió nuestro motor**.
- Se preservaron la landing, `/admin`, `/inteligencia`, Happy Hour, plan de compras y sus migraciones.
- La migración de main `20261123000000_quitar_pronostico.sql` elimina el token, las tablas y el Action del pronóstico anterior. El nuevo motor NO reutiliza esas funciones ni el token eliminado.
- El nuevo frontend experimental está en `app/src/componentes/PronosticoAdaptativo.tsx` y se consume desde `app/src/paginas/Inteligencia.tsx`, con la bandera `VITE_FORECAST_V2_ENABLED` **desactivada por defecto**.

## Capas implementadas en esta iteración

| Capa | Archivo | Qué hace | ¿Escribe en producción? |
| --- | --- | --- | --- |
| Extracción Python | `forecasting/supabase_repository.py` | Lectura de negocio/punto/pedido con JWT de usuario, filtros, paginación y RLS | NO |
| Evaluación y proyección | `forecasting/engine.py` | `evaluate()` y `forecast()`, con backtesting y baseline progresivo | NO |
| Serialización | `forecasting/publication.py` | Construye un payload con `run_key` determinista, `forecast_run` y `forecast_value` | NO |
| CLI | `forecasting/preview.py` | Ejecuta Supabase→evaluate→forecast sin notebooks | NO |
| BD propuesta | `sql/forecast_v2_review_only.sql` | Borrador de tablas/RLS, FUERA de migraciones; no aplicado | NO |
| Frontend data | `app/src/data/pronosticoV2.ts` | Lector Supabase separado por negocio/punto; fallback si no existen tablas | NO |
| Frontend UI | `app/src/componentes/PronosticoAdaptativo.tsx` | Demanda diaria, sample size, disclaimer, MAE si hay evidencia | NO |
| Sección | `app/src/paginas/Inteligencia.tsx` | Feature flag para sustituir placeholder, preservando Happy Hour | NO |
| Pruebas | `tests/test_supabase_repository.py`, `tests/test_publication.py` | Aislamiento, filtros, paginación, no publicar investigación y claves estables | NO |

**Actualmente no existen pronósticos V2 persistidos ni escritor server-side.** El lector React mostrará “En construcción” hasta que se apruebe e instale el contrato, se implemente un escritor controlado y se valide el pipeline. Esto es intencional: no se deben fabricar números en el cliente.

## Pruebas locales

Desde `prediccion/`:

```bash
source .venv/bin/activate
python -m pip install -r notebooks/requirements-forecast.txt
python -m unittest discover -s tests -p 'test_*.py' -v
python -m forecasting.preview --negocio 1 --punto 5 --sin-prophet --research
```

La CLI pide una contraseña de usuario normal, nunca un token de servicio. Puedes eliminar `--research` para verificar por qué una predicción no se emitiría operacionalmente; `--ver-contrato` muestra un JSON local solo si el resultado es publicable, **sin enviar datos a la base**.

Para probar que la interfaz no se rompe en el estado actual:

```bash
cd ../app
npm install
npm run build
npm run dev
```

Por defecto, **no configures `VITE_FORECAST_V2_ENABLED`**. La nueva ruta Inteligencia conserva el aviso “En construcción”. En un staging con migración aprobada, datos V2 válidos y RLS revisado, se puede probar `VITE_FORECAST_V2_ENABLED=true`. No activar en producción aún.

## Consumo de inventario: aprovechar el trabajo de Gomax

El nuevo `plan_compras` de main **ya resuelve**:

- `insumo.dias_entrega` (lead time de proveedor), `insumo.vida_util_dias`, `stock.ultima_entrada`.
- `stock.consumo_dia` basado en historial de ventas y recetas en los últimos 28 días.
- Fecha límite de compra, mínimo, volumen sugerido basado en ritmo pasado y riesgo de perecederos.
- Avisos existentes de Telegram; no confundir con un análisis predictivo validado.

**No duplicar ni reemplazar esa capa.** En iteraciones siguientes introducir `ForecastConsumption` por insumo, calcular consumo esperado durante lead time+cobertura, combinarlo con inventario y pedidos en tránsito y proponer ajustes con niveles de evidencia. No permitir que un promedio preliminar dispare compras ni mensajes automáticamente.

## Auditoría de origen completada (23-11-2026)

- El equipo ejecutó en Supabase la consulta `SELECT ... FROM public.pedido WHERE LOWER(TRIM(origen))='estimado'` y **no obtuvo filas**.
- Gomax normalizó las ventas históricas manuales como `cargada` y mantuvo las importadas como `tiendana`. Los pedidos de VendiMax pueden no tener origen explícito (`NULL`) o declararlo como `vendimax`.
- `prediccion/datos/ventas.csv` sigue conteniendo 317 valores `estimado`: es una exportación histórica obsoleta. **No reimportar ni usar para certificar el estado actual.**
- `build_daily_series()` del engine valida fuentes: acepta `cargada`, `tiendana`, `vendimax` y NULL. Si en el futuro reaparece `estimado` u otra etiqueta desconocida, falla con un error de calidad de datos hasta verificar procedencia. No elimina filas silenciosamente.
- Las migraciones operativas de plan de compras todavía contienen `<> 'estimado'`; **no requieren cambios retroactivos ahora que no existen esas filas**. No editamos migraciones ya aplicadas.
- SQL de auditoría reutilizable, solo lectura: [`prediccion/sql/auditoria_origen_pedido.sql`](../sql/auditoria_origen_pedido.sql).

## UI y nueva sincronización de main

- `main` se sincronizó nuevamente **hacia** `feature/danielmalvaez` mediante [PR #2](https://github.com/lGomaxl/vendimax/pull/2), sin publicar nuestro motor a main. Incluye la nueva arquitectura de suscripciones, términos y privacidad, **todavía pendiente de configuración y validación** por parte de Gomax.
- Rediseño de `app/src/paginas/Inicio.tsx` y estilos `app/src/index.css`: hero editorial, selector de secciones, tarjetas KPI tipo bento, agrupación de ventas/productos, compras y pedidos al proveedor. Se conservan `SolicitudesInventario`, `PlanCompras`, `PedidoWhatsApp`, selección de sucursales y mes.
- La nueva vista de predicción sigue únicamente en **Inteligencia** y detrás de `VITE_FORECAST_V2_ENABLED=false` por defecto; no se muestran modelos ni datos ficticios.
- El borrador RLS de `forecast_run/forecast_value` ahora comprueba `private.negocios_enteros_ver()` o `private.puntos_encargado()` además del aislamiento por negocio, para respetar el rol de encargado.

## Lo siguiente, en orden de aceptación

1. **Pruebas y validación local:** el usuario confirmó **44 pruebas aprobadas** (29 del motor y 15 de adaptador/publicación). Después añadimos 4 pruebas de fuente de ventas, por lo que la suite actual tiene **48 casos que requieren volver a ejecutarse**. Ejecutar `test_*.py` y `npm run build` tras el rediseño.
2. **Revisar contrato SQL y RLS en staging:** probar owner del negocio 1, owner del 12, encargado limitado a su sucursal, rol soporte y usuario sin acceso. No aprobar el contrato solo porque funciona como admin.
3. **Implementar escritor server-side idempotente:** no usar publishable key/anon para escribir; preferir un job autorizado con credenciales server-only y validaciones, sin restaurar el Action antiguo. Guardar hashes, MAE y límites de frescura; rechazar research-only y no-current.
4. **Semilla de datos y frontend staging:** generar un forecast desde `engine.forecast`, serializarlo, comprobar 7 días y disclaimer por punto; habilitar la bandera en staging; revisar accesibilidad.
5. **Procedencia ya normalizada en la BD:** verificar nuevas cargas y horarios reales/lag de captura; no utilizar CSV histórico como si fuera estado vigente.
6. **Modelo por SKU y receta configurable:** pizza familiar requiere sabores/porciones por ticket; no convertir una pizza en múltiples tickets.
7. **Reabastecimiento predictivo:** integrar con el actual plan de compras, lead time y vida útil, con gating más estricto que las estimaciones descriptivas.
8. **Promociones desde frontend, FP-Growth, Telegram con LLM**, con aprobaciones, límites y auditoría.
9. **MVP B2B:** separar definitivamente onboarding de equipo VendiMax y negocios, seguridad multiempresa, billing y métricas por tenant.

**Regla de Git:** todo en `feature/danielmalvaez`; nunca merge a `main` sin autorización explícita.
