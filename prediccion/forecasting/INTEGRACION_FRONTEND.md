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

## Discrepancia importante: `origen='estimado'`

El dueño del proyecto describió 317 ventas como transcripciones de un cuaderno. Sin embargo, la nueva documentación de main las llama **inventadas** y las excluye de `HoraCaliente.tsx`, `private.actualizar_consumo()` y `telegram_plan_diario()`. Son afirmaciones incompatibles que afectan forecast y stock.

**Acción previa a decisiones comerciales:** verificar con Andrés una muestra con fecha, monto y origen; separar `manual_real`, `importado`, `simulado` si coexistieran; registrar procedencia explícita y prevenir doble conteo. Hasta entonces, el motor experimental sigue la instrucción de incluir las ventas manuales, pero **no se sincronizan automáticamente las reglas de plan_compras ni se reescribe SQL productivo**.

## Lo siguiente, en orden de aceptación

1. **Pruebas y validación local:** los 29 tests anteriores del motor pasaron en la Mac del usuario; los nuevos tests del adaptador y la serialización están preparados pero aún no fueron ejecutados. Correr `test_*.py` y `npm run build`.
2. **Revisar contrato SQL y RLS en staging:** probar owner del negocio 1, owner del 12, encargado limitado a su sucursal, rol soporte y usuario sin acceso. No aprobar el contrato solo porque funciona como admin.
3. **Implementar escritor server-side idempotente:** no usar publishable key/anon para escribir; preferir un job autorizado con credenciales server-only y validaciones, sin restaurar el Action antiguo. Guardar hashes, MAE y límites de frescura; rechazar research-only y no-current.
4. **Semilla de datos y frontend staging:** generar un forecast desde `engine.forecast`, serializarlo, comprobar 7 días y disclaimer por punto; habilitar la bandera en staging; revisar accesibilidad.
5. **Reconciliar origen de ventas** y horarios reales/lag de captura.
6. **Modelo por SKU y receta configurable:** pizza familiar requiere sabores/porciones por ticket; no convertir una pizza en múltiples tickets.
7. **Reabastecimiento predictivo:** integrar con el actual plan de compras, lead time y vida útil, con gating más estricto que las estimaciones descriptivas.
8. **Promociones desde frontend, FP-Growth, Telegram con LLM**, con aprobaciones, límites y auditoría.
9. **MVP B2B:** separar definitivamente onboarding de equipo VendiMax y negocios, seguridad multiempresa, billing y métricas por tenant.

**Regla de Git:** todo en `feature/danielmalvaez`; nunca merge a `main` sin autorización explícita.
