# VendiMax — ForecastingEngine (iteración 04)

Motor experimental de demanda en Python desacoplado de Supabase, Cloudflare, GitHub Actions y Telegram. No hay escrituras ni despliegues. El job nocturno anterior de Andrés permanece intacto.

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

- Menos de 14 días observados: solo descriptivos. Fechas sin tickets se conservan como NaN, no se finge que estuvo cerrado.
- Prophet puede probarse con 18 observaciones, pero su elección automática exige ≥56 días observados, ≥3 cortes comparables, y reducción de MAE de ≥10% respecto al mejor baseline.
- Si la última venta tiene más de siete días, forecast() bloquea su uso operativo. También exige al menos **4 días con observaciones en los últimos 14 días** para evitar que una venta aislada reactive alertas sobre un historial incompleto (umbral configurable por tipo de negocio). El modo research=True permite solamente proyecciones históricas claramente etiquetadas.
- El hash de la serie impide usar una evaluación antigua después de cambiar los datos. Cuando entren ventas manuales nuevas, volver a evaluar y luego pronosticar.
- Los baselines no proporcionan intervalos estadísticos calibrados: sus límites se reportan como NaN. Prophet tampoco tiene cobertura de intervalos validada en este proyecto.
- Productos configurables como pizza familiar se cuentan como artículo principal; sabores y porciones alimentarán un motor de ingredientes en otra fase.
- No se suman ingresos COP y MXN. Tampoco se mezclan negocios, aun si comparten productos o nombres.

## Checklist para seguir (del MVP a un SaaS B2B)

| Área | Estado | Pendiente |
|---|---|---|
| UTC a hora local y día operativo | Implementado | Confirmación operativa de hora de corte y DST |
| Lectura aislada negocio/sucursal | Implementada en notebook 02 | Pruebas adversariales de RLS entre clientes |
| Ventas manuales estimadas | Incluidas | Comprobar duplicados al combinar fuentes |
| evaluate() y métricas temporales | Implementado | Ejecutar pruebas locales y validar más folds |
| forecast() futuro y bloqueo por frescura | Implementado experimental | Evaluar resultados reales del notebook 04 |
| Selección baseline/Prophet | Política conservadora implementada | Validación con historia suficiente |
| Calendario nacional | Festivos CO/MX en Prophet | Festivos locales, cierres y eventos |
| Promociones/cupones | CSV privado opcional | Migración con RLS y editor en frontend |
| Versionado | Hash y run_id en memoria | forecast_run/forecast_value persistidos e idempotencia |
| Pronóstico por SKU / FP-Growth | Pendiente | Tickets normalizados, reglas de asociación |
| Motor de abastecimiento | Pendiente | Recetas, stock, safety stock, lead time, merma y vida útil |
| Alertas Telegram + explicaciones LLM | Pendiente | Mensajes trazables, consentimiento, límites |
| Onboarding SaaS + panel VendiMax | Pendiente | Invitaciones del equipo, roles y consultas paginadas |
| Suscripciones y observabilidad | Pendiente | Cobro de plan, logs, costo por cliente |
| CI y entorno staging | Pendiente | Tests automáticos y migraciones seguras |

**Antes de actualizar el Action nocturno:** ejecutar pruebas locales, revisar el notebook 04, separar la lectura Supabase como adapter con RLS, diseñar tablas históricas de pronósticos, validar backtests y pedir aprobación. No modificar main sin autorización.
