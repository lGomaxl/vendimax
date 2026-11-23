# VendiMax — ForecastingEngine (iteración 04)

Motor experimental de demanda en Python desacoplado de Cloudflare y Telegram. Hay adaptador Supabase de solo lectura y vista de Inteligencia desactivada por bandera; no hay escrituras ni despliegues. El `main` del 23-11 retiró el Action nocturno previo y sus tablas: **no deben restaurarse**.

## API

| Función | Responsabilidad | ¿Fit? |
|---|---|---|
| **build_daily_series(orders, context)** | Supabase UTC → hora local IANA → día operativo, solo negocio y sucursal solicitados; incluye ventas manuales | No |
| **ForecastingEngine.evaluate(series, context)** | Backtesting de cortes históricos y métricas MAE/WAPE/sesgo; devuelve hash de datos | Sí, Prophet ajusta desde cero en cada corte elegible |
| **ForecastingEngine.forecast(series, context, evaluation=...)** | Valida tenant y hash; selecciona baseline o Prophet y genera proyección diaria | Si gana Prophet, hace un fit final; si gana baseline, calcula estadísticas |
| **forecast(..., research=True)** | Proyección experimental anclada a última venta registrada | Puede entrenar; nunca representa una alerta vigente |

Ninguna función usa aprendizaje incremental ni comparte datos empresariales. Todos los modelos se construyen para una sola pareja negocio_id/punto_id y una única variable objetivo. Se usa la corrección de conversión de fechas del notebook 02: primero UTC→zona local, luego etiqueta de día operativo. Cuando una venta ocurre a las 01:20 de Ciudad de México, con corte 06:00 pertenece al día operativo anterior.

## Ejecución local

Desde la carpeta **prediccion/** con el entorno del notebook 02 activado:

1. Instalar dependencias: python -m pip install -r notebooks/requirements-forecast.txt
2. Probar módulo sin Supabase: python -m unittest discover -s tests -p 'test_forecasting_engine.py' -v
3. Ejecutar notebook: jupyter lab notebooks/04_evaluate_forecast_engine.ipynb

El notebook 04 vuelve a ejecutar el 02 para leer Supabase usando usuario normal y RLS. Usa las variables VENDIMAX_MODO=supabase, VENDIMAX_NEGOCIOS=1,12, VENDIMAX_OBJETIVO=tickets y VENDIMAX_EVALUAR_PROPHET=1. Si la sucursal está desactualizada, VENDIMAX_MODO_INVESTIGACION=1 genera una proyección histórica, **no** una recomendación vigente.

Las promociones privadas son opcionales en prediccion/notebooks/privado/eventos.csv, con columnas: negocio_id,punto_id,inicio,fin,nombre,conocido_desde. Solo se considera una promoción conocida antes del corte de entrenamiento. La carpeta está ignorada por Git. No se implica causalidad.

## Reglas de seguridad estadística

- Con menos de 3 jornadas recientes con ventas registradas: solo descriptivos (sin estimación operativa). Con 3–6 observaciones de los últimos 14 días se muestra **estimación preliminar**; con al menos 7, se promedian las últimas 7 jornadas observadas de esa ventana. Los huecos siguen siendo NaN, nunca ceros supuestos. Los 14 días mínimos originales se conservan para backtesting de modelos, no para el promedio preliminar.
- Prophet puede probarse con 18 observaciones, pero su elección automática exige ≥56 días observados en total, **al menos siete jornadas recientes** en la ventana de 14 días, ≥3 cortes comparables y reducción de MAE de ≥10% respecto al promedio reciente.
- Si la última venta tiene más de 7 días o existen menos de **3 jornadas observadas en los últimos 14 días**, forecast() bloquea una estimación operativa; estos valores son provisionales y configurables según el negocio. El modo research=True permite proyecciones históricas, etiquetadas como **no vigentes**, únicamente para investigación.
- El hash de la serie impide usar una evaluación antigua después de cambiar los datos. Cuando entren ventas manuales nuevas, volver a evaluar y luego pronosticar.
- Los baselines no proporcionan intervalos estadísticos calibrados: sus límites se reportan como NaN. Prophet tampoco tiene cobertura de intervalos validada en este proyecto.
- Productos configurables como pizza familiar se cuentan como artículo principal; sabores y porciones alimentarán un motor de ingredientes en otra fase.
- No se suman ingresos COP y MXN. Tampoco se mezclan negocios, aun si comparten productos o nombres.

## Checklist para seguir (del MVP a un SaaS B2B)

| Área | Estado | Pendiente |
|---|---|---|
| UTC a hora local y día operativo | Implementado | Confirmación operativa de hora de corte y DST |
| Lectura aislada negocio/sucursal | Implementada en notebook 02 | Pruebas adversariales de RLS entre clientes |
| Ventas manuales `cargada` e importadas `tiendana` | Incluidas; fuentes desconocidas se rechazan | Verificar duplicados, fechas y estados de pedidos |
| evaluate() y métricas temporales | Implementado | Ejecutar pruebas locales y validar más folds |
| forecast() con promedio de 3–7 observaciones, frescura y mensajes | Implementado experimental | Validar salidas y umbrales con cada negocio; conectar frontend después de pruebas |
| Selección baseline/Prophet | Prophet requiere evidencia robusta, si no pasa se usa media7 reciente | Validación temporal y de calidad por sucursal |
| Calendario nacional | Festivos CO/MX en Prophet | Festivos locales, cierres y eventos |
| Promociones/cupones | CSV privado opcional | Migración con RLS y editor en frontend |
| Versionado | Hash, payload y RPC idempotente probados en CI | Aplicar y probar en proyecto Supabase staging independiente |
| Demanda por SKU / FP-Growth | Serie diaria por SKU y conversión a recetas; FP-Growth pendiente | Pronóstico SKU validado, mezcla de sabores y reglas de asociación |
| Motor de abastecimiento | Prototipo conservador aislado; no compra ni notifica | Stock comprometido, entradas con fecha, merma, lotes y riesgo |
| Alertas Telegram + explicaciones LLM | Pendiente | Mensajes trazables, consentimiento, límites |
| Onboarding SaaS + panel VendiMax | Pendiente | Invitaciones del equipo, roles y consultas paginadas |
| Suscripciones y observabilidad | Pendiente | Cobro de plan, logs, costo por cliente |
| CI y entorno staging | 92 pruebas Python + build frontend + RLS PostgreSQL aprobados | Validar contra Supabase staging con cuatro identidades |

**Antes de activar predicción en producción:** ejecutar las pruebas del adapter y la API, validar RLS con dos negocios, aprobar la migración propuesta bajo `prediccion/sql/` y diseñar un escritor idempotente server-side. El antiguo Action ya se eliminó de `main`; no reinstalarlo. No modificar `main` sin autorización.

## Estimación progresiva para el dashboard (diseño, aún no conectado)

**Objetivo de producto:** mostrar valor desde las primeras ventas, sin aparentar que un algoritmo complejo ya está validado. La proyección es **diaria**, no intradiaria, y el promedio no distingue aún los sábados de los lunes.

| Evidencia reciente | Respuesta del motor | Mensaje correcto |
| --- | --- | --- |
| 0–2 días con ventas observadas en 14 días | `solo_descriptivos` o `bloqueado_por_cobertura` | Aún no hay información suficiente: registrar más ventas |
| 3–6 días observados en 14 días, venta reciente | `estimacion_preliminar`, método `media7` | Mostrar promedio de N jornadas observadas; aviso de muestra limitada |
| ≥7 días observados en 14 días, venta reciente | `calculado_no_publicado`, método `media7` | Mostrar promedio de las 7 jornadas registradas más recientes de esa ventana |
| ≥56 observaciones históricas, ≥7 jornadas recientes y ≥3 folds comparables; Prophet mejora MAE ≥10% | Prophet candidato a selección | Mostrar pronóstico Prophet, junto con metodología y límites de incertidumbre |
| Sin ventas en más de 7 días | `bloqueado_por_antiguedad` | No presentar un estimado como vigente |

**Ejemplo completamente ficticio (NO es un resultado de Barona):**

> **Pedidos estimados para mañana: aproximadamente 12.**
>
> Promedio de las últimas 7 jornadas con ventas registradas en los últimos 14 días. MAE histórico: 3 pedidos, evaluado en 4 bloques.
>
> *Esta es una estimación inicial, no una garantía de ventas. Conforme registres ventas de forma constante, VendiMax podrá evaluar mejor el error histórico y personalizar las estimaciones.*

El MAE se muestra **solo si existen al menos 3 bloques de evaluación del método utilizado** y, en el caso del promedio reciente, si hay las siete jornadas observadas que corresponden al método evaluado. No significa que los pedidos de mañana estarán entre 9 y 15. Si no existe un MAE defendible, no se muestra ningún valor de error en lugar de inventarlo. `baseline_sample_days`, `baseline_window_days`, `method_description`, `disclaimer`, `display_message`, `historical_mae` y `historical_mae_folds` son los campos nuevos que podrá consumir el frontend.

**Importante para inventario:** una estimación preliminar puede mostrarse en el dashboard, pero todavía no habilita recomendaciones automáticas de compra ni notificaciones operativas. Esto requiere validación específica del motor de abastecimiento y del riesgo de faltantes.

### Cómo se calcula el promedio reciente

Se toma la **media aritmética** de hasta siete valores diarios con ventas registradas, siempre dentro de una ventana de los últimos catorce días operativos. Con 3–6 valores se promedia únicamente lo disponible y se advierte que la muestra es limitada. Un día sin transacciones **registradas** permanece sin observación y no se rellena como cero, ya que Barona no siempre registra todas las operaciones de manera continua.

El backtesting de `media7` usa la misma ventana retrospectiva y el mismo mínimo de observaciones que `forecast()`, para que su MAE describa el método que efectivamente se presenta. Los umbrales de onboarding son hipótesis iniciales: habrá que revisarlos cuando tengamos más datos de panaderías y negocios con diferentes horarios.

## Integración con el nuevo main (23-11-2026)

La landing, el panel `/admin`, **Inteligencia**, Happy Hour y el plan de compras llegaron a esta rama mediante [PR #1: main → feature/danielmalvaez](https://github.com/lGomaxl/vendimax/pull/1). El flujo viejo de Prophet fue eliminado en main y **no se restaura**.

**Ya preparados, aún sin desplegar:**

- `supabase_repository.py`: adaptador **solo lectura** con JWT normal/RLS, filtros de negocio+sucursal y paginación.
- `publication.py`: payload de resultados versionados con `run_key` determinista; no realiza escrituras.
- `preview.py`: ejecutar `python -m forecasting.preview --negocio 1 --punto 5 --research --sin-prophet`, desde `prediccion/` (solicita credenciales; no escribe).
- `../sql/forecast_v2_review_only.sql`: contrato **propuesto** de `forecast_run` y `forecast_value`, no está en migrations ni se ha aplicado.
- `app/src/data/pronosticoV2.ts`, `app/src/componentes/PronosticoAdaptativo.tsx`, `app/src/paginas/Inteligencia.tsx`: lector y vista B2B desactivados por defecto. Solo considerar `VITE_FORECAST_V2_ENABLED=true` en **staging** después de aplicar un contrato validado.

La última verificación de CI completada incluye **92 pruebas Python aprobadas**, compilación TypeScript/Vite y contrato RLS SQL en PostgreSQL desechable, sin despliegue ni acceso a Supabase producción. La prueba real de Supabase staging sigue pendiente.

[Guía de integración, origen de datos normalizado y backlog actualizado](INTEGRACION_FRONTEND.md).

## Dashboard editorial en Inicio (rama feature)

La nueva vista `app/src/paginas/Inicio.tsx` tiene encabezado editorial, KPIs tipo bento y selector accesible para saltar a Ventas/Productos, Compras e Inventario o Pedidos a Proveedores. Los cálculos del MVP y los componentes de compras, solicitudes y WhatsApp **no se alteran**. Los estilos están en `app/src/index.css`, con responsive y `prefers-reduced-motion`.

La vista `Inteligencia` seguirá mostrando **En construcción** de forma predeterminada; la predicción V2 necesita migración SQL revisada, pruebas RLS, escritor server-side e integración en staging antes de activarse. No se simula un pronóstico para impresionar al usuario.

**Control de fuente:** el usuario confirmó que no quedan filas de `origen='estimado'` en Supabase (23-11-2026); las transcripciones reales están en `cargada` y las importaciones en `tiendana`. `ventas.csv` conserva 317 etiquetas antiguas como **snapshot**, no como estado vigente. Si esa etiqueta reaparece, la API de predicción detiene su ingesta hasta confirmar procedencia. Consultas auditables: `prediccion/sql/auditoria_origen_pedido.sql`.

## Siguiente bloque: demanda SKU, receta y abastecimiento sin compras automáticas

Esta iteración agrega tres archivos (más pruebas):

- [`sku_recipes.py`](sku_recipes.py): genera una matriz diaria por producto desde pedidos reales; en un día **con tickets registrados**, un SKU no vendido tiene valor **0**. Un día completo sin tickets registrados se mantiene **NaN** porque no sabemos si el negocio abrió. Las pizzas configurables no cuentan sus sabores como unidades adicionales.
- [`sku_audit.py`](sku_audit.py): comando de solo lectura para inspeccionar catálogo, insumos, productos sin receta, sabores configurables y SKU vendidos ausentes del catálogo.
- [`supabase_repository.py`](supabase_repository.py): ahora puede leer productos/recetas, unidades de insumo y stock de una sola sucursal con filtros de negocio y RLS. Sigue sin escribir a la BD.

En `expand_sku_forecasts()` la conversión de producto a ingrediente reproduce la función SQL `private.consumo` del MVP: **receta propia × unidades + Σ(receta de sabor × porciones del sabor × unidades)**. Una pizza familiar con 2 o 4 sabores sigue siendo **una pizza comercial**. No se infiere una mezcla futura de sabores: hay que suministrar una hipótesis explícita y verificar la suma de porciones, el catálogo y sus unidades. Sin mezcla, la función falla antes de recomendar un insumo.

El `review_replenishment()` existente permanece **experimental**. Las demandas SKU no evaluadas se marcan `backtested=False`, por lo que **no se habilita una compra**. El porcentaje de error, los inventarios comprometidos y las entradas pendientes con fecha no están validados todavía. Tampoco se manda ningún Telegram automático desde estos módulos.

Prueba local con el usuario normal que ya utilizaste para el notebook:

```bash
cd prediccion
python -m unittest discover -s tests -p 'test_*.py' -v
python -m forecasting.sku_audit --negocio 1 --punto 5
python -m forecasting.sku_audit --negocio 12 --punto 11
```

Para revisar todo lo que falta antes de integrar a producción y de un PR de merge hacia main, utiliza el [checklist de aceptación](PRE_MERGE_CHECKLIST.md) y la [guía de staging](STAGING.md). **No se ha creado un pipeline que entrene cada SKU, ni se aplica ninguna migración en producción.**
