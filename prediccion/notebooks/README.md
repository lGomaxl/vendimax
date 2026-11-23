# 01 · Auditoría de datos de VendiMax

Este notebook es la **primera iteración** del nuevo módulo predictivo: solo lectura de Supabase, inspección de esquema y exploración histórica. No entrena Prophet, no crea tablas, no publica resultados ni manda mensajes.

## Instalación local (Mac / Linux)

```bash
git fetch origin
git switch feature/danielmalvaez
cd prediccion
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r notebooks/requirements-auditoria.txt
python -m ipykernel install --user --name vendimax-auditoria --display-name "Python (VendiMax auditoría)"
jupyter lab notebooks/01_auditoria_datos.ipynb
```

En el notebook selecciona el kernel **Python (VendiMax auditoría)**. Ejecuta **Run All** con `VENDIMAX_MODO=demo`: no exige credenciales y utiliza datos ficticios.

## Conectar a Supabase con usuario autorizado

1. Crea `prediccion/.env` con la configuración de abajo. `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` deben pertenecer al mismo proyecto que la app VendiMax; no son credenciales privilegiadas.
2. Pon `VENDIMAX_MODO=supabase` y `VENDIMAX_NEGOCIO_ID=<ID_AUTORIZADO>`. **No** asumas que Barona siempre tiene ID 1: compruébalo con Andrés o en el panel.
3. Reinicia el kernel y ejecuta el notebook. Se pedirá correo y contraseña de tu cuenta normal de VendiMax usando entrada oculta. No utilices `service_role`, tokens de cron o credenciales de la base.
4. Revisa conteos, problemas de integridad y gráficos históricos. Nunca pegues contraseñas ni tokens en celdas.

```dotenv
SUPABASE_URL=https://<proyecto>.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_<clave>
VENDIMAX_MODO=supabase
VENDIMAX_NEGOCIO_ID=<ID_AUTORIZADO>
VENDIMAX_DIAS_HISTORIAL=90
VENDIMAX_LIMITE_FILAS=5000
VENDIMAX_HORA_CORTE=6
```

`abrir_sesion_usuario()` envía la clave publicable en `apikey` al iniciar sesión y consultar tablas. Supabase Auth devuelve el JWT del usuario, que se envía como `Authorization: Bearer <JWT>` en las consultas para aplicar RLS.

No hacen falta más variables para este flujo. `SUPABASE_SECRET_KEY` es una clave privilegiada que permite omitir RLS y no se usa en este notebook. `SUPABASE_JWKS_URL` permite verificar firmas JWT en un backend; no inicia sesión ni sustituye el JWT del usuario. Consulta la documentación de [claves API](https://supabase.com/docs/guides/api/api-keys) y [verificación JWT](https://supabase.com/docs/guides/auth/jwts).

Si falla el login, el notebook muestra el HTTP y el código de Auth sin imprimir credenciales. `invalid_credentials` indica que el correo o la contraseña no son válidos para ese proyecto: usa la cuenta con la que entras en **VendiMax**, no la del panel de Supabase. `email_not_confirmed` requiere confirmar el correo. Otros códigos se pueden consultar en [errores de Auth](https://supabase.com/docs/guides/auth/debugging/error-codes) y en los logs de Supabase Auth. Un fallo de Auth ocurre antes de consultar tablas: no lo resuelve cambiar RLS ni `VENDIMAX_NEGOCIO_ID`.

Después de editar `.env`, reinicia el kernel y ejecuta todas las celdas. `load_dotenv` no sobrescribe variables que ya existen en el proceso, incluidas las cargadas en una ejecución anterior; si las exportaste en la terminal, actualízalas también antes de iniciar Jupyter.

**Qué se consulta:** nueve tablas por GET (seis operacionales y tres de pronósticos; las últimas son opcionales si no se aplicó su migración), siempre filtradas al negocio elegido, con paginación y tope de filas. El único POST es el inicio de sesión ante Supabase Auth. Los resultados de pronóstico se inspeccionan por GET; NO se invoca `pronostico_guardar`. RLS sigue aplicando. Los resultados no se guardan ni exportan automáticamente.

**Limitaciones:** el notebook no demuestra por sí solo aislamiento frente a otros tenants; eso requiere pruebas con dos usuarios de distintos negocios. Si hay más registros que el límite, se avisa; no entrenar modelos con series truncadas. Stock y recetas representan el estado actual. Las fechas se convierten a la zona del negocio y usan una hora configurable de inicio del día operativo.

## Para ejecutar la app web local por separado

```bash
cd app
npm install
npm run dev
```

Esto arranca Vite y el navegador, pero **no** publica cambios ni aplica migraciones. Las integraciones remotas pueden seguir apuntando al Supabase existente: evita ventas ficticias con cuentas reales. Antes de probar escrituras, crea un entorno de prueba separado.

## Próxima decisión (todavía no implementada)

Evaluar el contrato de datos y las migraciones mínimas para promociones, horarios de operación, cambios de receta, proveedores y trazabilidad de pronósticos. Luego baseline diario de Barona → backtesting → Prophet → reabastecimiento → FP-Growth → alertas Telegram.

**Rama de trabajo:** `feature/danielmalvaez`. No se modifica `main`.


## 02 · Calidad de datos y baselines (negocios 1 y 12)

Notebook: [02_calidad_datos_y_baselines.ipynb](02_calidad_datos_y_baselines.ipynb)

Ejecuta desde la misma carpeta y el mismo entorno utilizado para el notebook 01:

```bash
git fetch origin
git switch feature/danielmalvaez
git pull --ff-only origin feature/danielmalvaez
cd prediccion
source .venv/bin/activate
jupyter lab notebooks/02_calidad_datos_y_baselines.ipynb
```

En tu archivo `prediccion/.env` configura estos parámetros adicionales (no se sube al repositorio):

```dotenv
VENDIMAX_MODO=supabase
VENDIMAX_NEGOCIOS=1,12
VENDIMAX_DIAS_HISTORIAL=180
VENDIMAX_LIMITE_FILAS=20000
VENDIMAX_HORA_CORTE=6
VENDIMAX_INCLUIR_TIENDANA=1
```

Se conservan `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` y el acceso con tu cuenta normal de VendiMax del notebook anterior. Si no tienes autorización para uno de los negocios, se omite; no se consultan datos de otra cuenta ni se copia información entre tenants.

Para comenzar sin Supabase usa `VENDIMAX_MODO=demo`: genera datos ficticios separados para 1 y 12, con pizzas configurables y ventas pasadas de medianoche. **No uses una clave secreta/service_role**. Este notebook únicamente usa GET para tablas y POST para el inicio de sesión Auth; no escribe en Supabase. Si el volumen alcanza el máximo de filas configurado, marca datos incompletos y no evalúa esos negocios.

### Interpretación

- Las ventas de Colombia y México se procesan por separado y nunca se suman valores monetarios de monedas distintas.
- `origen=estimado` **se incluye**: en Barona corresponde a ventas reales registradas manualmente desde el cuaderno. `origen=tiendana` también puede incluirse como historial observado, pero ninguna de estas etiquetas acredita movimientos reales de inventario; para excluir importaciones de Tiendana fija `VENDIMAX_INCLUIR_TIENDANA=0`. Se excluyen pedidos anulados o con datos inválidos.
- Cero tickets registrados no prueba un cierre; días sin capturas quedan como desconocidos (NaN), no ceros.
- La pizza familiar es un producto configurable: el ticket guarda el producto contenedor y `sabores` con porciones. El notebook analiza la composición pero no debe reconstruir consumos históricos definitivos a partir de recetas actuales.
- El análisis horario tiene dos cortes explícitos: últimos 30 días desde hoy y ventana histórica desde la última venta si no existe actividad reciente. Los tickets a la 01:00–02:00 se asignan al día anterior si la hora de corte es 06:00; esto se debe validar con Barona.
- Los baselines se comparan con backtesting expansivo de siete días por negocio y sucursal. No entrenamos Prophet y no publicamos pronósticos al dashboard.
- Si ambos negocios contienen ventas clonadas, NO deben considerarse dos muestras independientes para evaluar modelos.

### Migración 1 → 12: decisión separada del notebook

No actualices la PK de `negocio` directamente ni cambies `pais='MX'` sobre ventas históricas en COP. El ID está referenciado por `pedido`, `punto`, `insumo`, `stock`, `miembro` y otras tablas.

Primero inspecciona si el negocio 12 ya existe y cuál es su origen. Para crear una instancia mexicana independiente, usar un proceso transaccional de migración de catálogos/configuración con **nuevos IDs** y mapas de equivalencias (puntos, productos, insumos, recetas y miembros autorizados), corregir precios de forma explícita y preservar la procedencia original. **No trasladar ventas históricas colombianas como si fueran mexicanas reales**. La eventual migración requiere respaldo, entorno de staging, verificación de conteos/RLS y plan de reversión. No hay SQL de migración ni cambios en producción en esta fase.

### Protección de información

Antes de hacer commit de un notebook ejecutado utiliza **Kernel → Restart & Clear Outputs** (o `Clear All Outputs`) y guarda el archivo. El usuario debe revisar cuidadosamente que `.env`, contraseñas, tokens y salidas comerciales no se publiquen. La rama de trabajo es `feature/danielmalvaez`; no hacer merge a `main` sin autorización.


## 03 · Investigación de Prophet frente a baselines

[Ver 03_prophet_experimental.ipynb](03_prophet_experimental.ipynb).

**Prerrequisito:** el notebook 03 ejecuta otra vez el 02 desde el mismo entorno, con tus variables `VENDIMAX_NEGOCIOS=1,12` y un usuario de Supabase autorizado. Esto permite incorporar ventas manuales nuevas con su fecha de transacción al volver a ejecutar el análisis. **El pipeline nocturno en producción no se cambia.**

Desde la raíz del repositorio:

```bash
git fetch origin
git switch feature/danielmalvaez
git pull --ff-only origin feature/danielmalvaez
cd prediccion
source .venv/bin/activate
python -m pip install -r notebooks/requirements-forecast.txt
jupyter lab notebooks/03_prophet_experimental.ipynb
```

Opcional en `prediccion/.env`:
```dotenv
VENDIMAX_OBJETIVO=tickets
```

Las variables también aceptadas son `VENDIMAX_OBJETIVO=unidades` e `ingresos` (en moneda original por negocio). **No mezcles ni sumes COP y MXN**. Todos los métodos se comparan en los mismos cortes de prueba; Prophet usa festividades del país del negocio y únicamente datos históricos de esa empresa y sucursal. El mínimo de datos para intentar Prophet en esta investigación es inferior al mínimo recomendado para tomar decisiones; con solo un bloque de evaluación **no hay conclusiones robustas**.

### Promociones de prueba

Opcionalmente crea un archivo local **no versionado** `prediccion/notebooks/privado/eventos.csv` con encabezados:

```csv
negocio_id,punto_id,inicio,fin,nombre,conocido_desde
```

`punto_id` vacío significa promoción de todas las sucursales de ese negocio. Las fechas son locales `YYYY-MM-DD`. No asignes fechas `conocido_desde` ficticias: son imprescindibles para evitar fuga temporal al evaluar campañas programadas.

### Atención con la privacidad

El notebook 02 está sin outputs; el notebook 03 actualmente conserva salidas de una ejecución que subió el equipo, por lo que deben revisarse y limpiarse antes de compartir o abrir Pull Request. Cada vez que ejecutes uno con datos comerciales, limpia las salidas antes de subirlo a GitHub. No cambies el antiguo Action nocturno ni la base de producción durante este experimento. Si un negocio carece de historial suficiente, verás «Solo descriptivos» o baselines exploratorios en lugar de una predicción automática inventada.


## Pipeline real del notebook 03 (versión experimental)

> **Respuesta breve:** **sí ejecuta Prophet y realiza un entrenamiento nuevo mediante `modelo.fit(df)`**, seguido de `modelo.predict(...)`. Pero las fechas predichas en el notebook 03 son **fechas históricas reservadas para evaluación**, no pronósticos operativos para mañana. **No se guarda un modelo entrenado ni resultados en Supabase.** Cada ejecución del notebook comienza con una nueva consulta de datos; no implementa `partial_fit` ni aprendizaje incremental.

### Esquema de extremo a extremo

```text
Supabase (lectura con usuario autenticado, RLS)
 ├── negocio (id, país, zona horaria)
 ├── punto (sucursal física)
 └── pedido (fecha, punto_id, estado, origen, total, items)
        |
        v
Notebook 03 ejecuta el notebook 02 con %run
        |
        v
Filtrar por negocio_id → por punto_id
Validar registros; excluir anulados e inválidos
INCLUIR estimado (ventas reales de cuaderno), tiendana y vendimax
Convertir timestamp UTC a zona horaria del negocio
Asignar día operativo (por defecto inicia a las 06:00 local)
Agrupar por fecha y sucursal: tickets / unidades / ingresos
Días sin tickets → NaN (apertura/desempeño desconocido)
        |
        v
SERIES[negocio_id][punto_id] → serie pandas indexada por día
        |
        v
Backtesting de ventanas históricas de 7 días
    ├── train: solo fechas anteriores al corte
    ├── test: fechas reservadas, reales ocultos al modelo
    ├── baselines: último, media7, media4_semanal
    └── Prophet: construir → fit(train) → predict(test)
                 país CO/MX + promociones conocidas al corte
        |
        v
EVAL03 → TABLA03: MAE, WAPE, sesgo y número de bloques
        |
        v
Gráficas y semáforo experimental en memoria (NO persistidos)
```

### Paso 1. ¿Cómo se le entrega la data a Prophet?

El notebook 03 llama `get_ipython().run_line_magic("run", str(nb02))`: **se ejecutan todas las celdas del notebook 02**, no se importan modelos preentrenados. El notebook 02 autentica la sesión normal de VendiMax en Supabase y realiza consultas GET por `negocio_id` (con RLS). Obtiene `negocio`, `punto`, `pedido`, `producto`, `insumo` y `stock`. Para el entrenamiento diario utiliza sobre todo `pedido` y su relación con `negocio` y `punto`; productos, insumos y stock no entran en Prophet en esta versión.

La transformación principal del notebook 02 genera:

- `SERIES[1][1]`: serie diaria de la sucursal 1 del negocio colombiano.
- `SERIES[1][5]`: serie de su segunda sucursal.
- `SERIES[12][11]`: serie de la sucursal del negocio mexicano, si tiene acceso.
- Cada serie contiene columnas `tickets`, `unidades` e `ingresos`, con índice de días **operativos** en el huso del negocio. El target lo define `VENDIMAX_OBJETIVO` (por defecto `tickets`).
- `origen=estimado` **no se excluye**: son ventas históricas reales transcritas manualmente. También se incluyen `tiendana` y `vendimax`, salvo que explícitamente configures `VENDIMAX_INCLUIR_TIENDANA=0`.
- No se imputan ceros en días sin pedidos; quedan `NaN`, pues faltan registros de apertura/cierre. Esto reduce la muestra y puede sesgarla hacia días con ventas.
- `unidades` suma la cantidad de artículos principales de `items`. Los sabores de pizza familiar no se contabilizan como tickets ni productos adicionales en esta etapa.
- `ingresos` está expresado en la moneda del negocio; no se mezclan COP y MXN.

En cada corte temporal, la función `predecir_prophet(...)` convierte la serie de entrenamiento a las dos columnas que Prophet exige:

```python
hist = entrenamiento.dropna().astype(float)
df = pd.DataFrame({"ds": hist.index, "y": hist.to_numpy()})
# ds = fecha operativa local (sin timezone); y = variable objetivo
```

Si `VENDIMAX_OBJETIVO=tickets`, entonces `y` son **tickets por día**, no ingresos ni consumo de ingredientes. Cambiar `VENDIMAX_OBJETIVO` cambia el target y requiere volver a ejecutar el notebook.

### Paso 2. ¿Cuándo se entrena y cuándo se pronostica?

En cada sucursal se generan **hasta tres** cortes históricos, espaciados siete días. En cada corte:

1. `train = y.iloc[:corte]` contiene solamente el pasado.
2. `test = y.iloc[corte:corte+7].dropna()` contiene **hasta siete fechas observadas** (si faltan capturas puede haber menos). Se piden al menos 14 observaciones de entrenamiento y 3 fechas válidas de prueba para evaluar los baselines.
3. Se calculan pronósticos sencillos con los datos de `train`.
4. **Si Prophet está instalado**, hay al menos 18 fechas de entrenamiento observadas y la serie tiene variación, se crea **un objeto nuevo** `Prophet(...)`.
5. Se configura `growth="flat"`, estacionalidad semanal solo con ≥21 observaciones, sin estacionalidad anual ni diaria; `add_country_holidays(country_name=pais)` usa CO/MX. El intervalo de incertidumbre configurado es del 80%, pero este notebook **solo conserva `yhat`** (no evalúa límites de intervalo).
6. Opcionalmente `add_regressor("promocion")` usa un indicador para eventos de **ese mismo negocio y sucursal** si hay tanto días con promoción como sin ella en entrenamiento. Requiere un CSV local privado, con fechas de programación `conocido_desde` anteriores al corte; si no existe, no se agrega el regresor.
7. `modelo.fit(df)` **estima los parámetros desde cero** sobre `train`.
8. `modelo.predict(futuro)` pronostica solo las fechas de `test`, usando **sus fechas**, no sus valores reales. Se recortan valores negativos de `yhat` a cero.
9. Se compara con la venta real mediante MAE, WAPE y sesgo; se registra el número de días y cortes y se visualizan resultados.
10. El objeto `modelo` no se serializa ni se guarda. La siguiente ejecución vuelve a entrenar los cortes, no «continúa» el entrenamiento anterior.

El notebook **no realiza** al final `fit()` con todo el historial disponible seguido de `predict()` para los próximos 7/14 días. Tampoco genera pronósticos de unidades **por producto** ni recomendaciones de compra.

### Paso 3. Interpretar la ejecución de noviembre de 2026

Al revisar la ejecución guardada el **23 de noviembre de 2026**, se observó:

| Clave | Resultado |
| --- | --- |
| `negocio_id` / `punto_id` que pudo evaluarse | 1 / 1 (Barona Colombia, sucursal 1) |
| Variable modelada | `tickets` diarios |
| Bloques de prueba disponibles | 1 |
| Días observados de prueba | 6 |
| Ajustes `fit()` de Prophet registrados | 1 (`cmdstanpy` completó el proceso) |
| Pronósticos individuales de prueba | 24 (6 días × 4 métodos) |
| MAE promedio 7 | 3.17 tickets |
| MAE Prophet | 3.48 tickets |
| WAPE promedio 7 / Prophet | 44.19% / 48.62% |
| Sucursal 5 del negocio 1 | Solo 11 días observados; sin backtest válido |
| Negocio 12, sucursal 11 | Un día observado; sin backtest válido |
| Promociones | CSV no encontrado: no se ajustó regresor |
| Resultados o modelos guardados en Supabase | Ninguno desde el notebook 03 |

**Conclusión:** Prophet **sí fue entrenado y evaluado**, pero no superó a `media7` en este único bloque. Con seis observaciones de test y una sola ventana no podemos generalizar su desempeño ni autorizarlo para alertas de inventario.

### ¿Qué ocurre cuando ingresamos nuevas ventas manuales?

El notebook **solo** incorpora nuevas filas de Supabase **al volverlo a ejecutar**. La extracción del notebook 02 se repite, la serie se reconstruye, los cortes se recalculan y Prophet se vuelve a ajustar desde cero si cumple los mínimos.

No existen todavía en este notebook un disparador ante cada venta, reentrenamiento continuo, versionado del modelo, una predicción futura persistida, ni escritura de `ForecastRun`. Esas piezas pertenecen al motor definitivo.

### Diferencia con el Action nocturno de Andrés

Son **dos pipelines independientes**:

| Aspecto | Notebook 03 (investigación) | `.github/workflows/pronostico.yml` existente |
| --- | --- | --- |
| Ejecución | Manual, en Jupyter local | Programada: cron `0 9 * * *` UTC y ejecución manual posible |
| Extracción | GET por negocio/sucursal con JWT del usuario + RLS | RPC `pronostico_datos` con token específico |
| Fecha y festivos | Zona por negocio, CO o MX | Convenciones de Colombia y festivos CO codificados |
| Ajuste Prophet | `fit()` por corte de backtesting | `fit()` al generar cada pronóstico |
| Horizonte | Fechas de prueba históricas (hasta 7 días por corte) | 14 días futuros |
| Stock refill | No | Aproximación por recetas/stock actual |
| Persistencia | Ninguna | Llama a `pronostico_guardar` en Supabase |
| Estado | Experimental y validable | Implementación anterior, **no reemplazada** |

El Action está **configurado** para correr cada madrugada, pero este README **no certifica su ejecución exitosa**: verificar con la pestaña GitHub Actions y sus logs. Al guardar el Action, su RPC actual sustituye resultados por sucursal; no es el sistema de versionado y seguimiento que planeamos construir.

**No confundas los resultados del Action con los del notebook**: ejecutar el notebook 03 no actualiza el dashboard actual, no publica recomendaciones ni modifica el trabajo nocturno de Andrés.

### Próximo desarrollo recomendado

1. Confirmar calidad de fechas, días realmente abiertos/cerrados y estabilidad del historial; ampliar backtesting antes de comparar Prophet.
2. Entrenar un **modelo final por sucursal** con todos los datos utilizables y generar 7/14 días futuros, **aún en entorno de prueba**; guardar métricas y versionado antes de habilitar persistencia.
3. Separar demanda diaria por **producto** y el consumo de ingredientes de pizzas configurables, respetando el aislamiento entre clientes.
4. Diseñar el **motor de reabastecimiento** y sus supuestos (stock de seguridad, compras pendientes, tiempo de entrega, lotes/mermas).
5. Integrar posteriormente promociones desde frontend, alertas de Telegram y FP-Growth, sin sustituir el Action existente ni realizar merge a `main` sin revisión.


## 04 · ForecastingEngine: evaluate() separado de forecast()

**Archivos:**
- Notebook: [04_evaluate_forecast_engine.ipynb](04_evaluate_forecast_engine.ipynb)
- API: [../forecasting/engine.py](../forecasting/engine.py)
- Especificación, límites y checklist: [../forecasting/README.md](../forecasting/README.md)
- Tests offline: [../tests/test_forecasting_engine.py](../tests/test_forecasting_engine.py)

Desde la carpeta prediccion/ y el entorno de Python usado para los notebooks 02 y 03:

```bash
python -m pip install -r notebooks/requirements-forecast.txt
python -m unittest discover -s tests -p 'test_forecasting_engine.py' -v
jupyter lab notebooks/04_evaluate_forecast_engine.ipynb
```

El notebook 04 ejecuta el notebook 02 para recargar los datos más recientes. Después llama a dos operaciones explícitas:

1. **evaluate()**: backtesting independiente por negocio y sucursal, con MAE/WAPE/sesgo. Es un entrenamiento nuevo por corte temporal de Prophet cuando cumple condiciones; si falta historial, solo baselines. Devuelve hash/version de los datos usados.
2. **forecast()**: comprueba que el negocio/sucursal/objetivo y la versión de datos coincidan, selecciona un método conservador y genera proyecciones diarias. Si selecciona Prophet hace un fit final con los datos históricos disponibles; si selecciona un baseline no requiere fit de Prophet. **No escribe en Supabase**.

**Política progresiva:** con 3–6 jornadas observadas en los últimos 14 días, se permite un promedio **preliminar** de esos valores, si la última venta no tiene más de 7 días; con ≥7 se usan las últimas 7 jornadas registradas en esa ventana. Con <3 días recientes, o información obsoleta, se bloquea el estimado operativo. El mínimo de 14 observaciones sigue aplicando al backtesting, no al promedio inicial. Con `VENDIMAX_MODO_INVESTIGACION=1`, una sucursal desactualizada puede generar una proyección HISTÓRICA claramente etiquetada. Prophet solo se elige con ≥56 observaciones, ≥3 folds emparejados y mejora MAE ≥10%; todos los umbrales son provisionales y configurables.

**Promociones:** se puede leer un CSV privado del mismo negocio (`prediccion/notebooks/privado/eventos.csv`), evitando fuga futura con `conocido_desde`. No está implementado todavía el formulario en frontend.

**Nuevo formato de salida:** `ForecastResult` incluye `display_message`, `method_description`, `disclaimer`, `baseline_sample_days`, `historical_mae` y `historical_mae_folds`. El MAE solo se muestra cuando existen ≥3 bloques de evaluación del método y, para el baseline, una muestra actual de siete jornadas (nunca es un intervalo garantizado). El notebook 04 imprime estos campos para evaluar la futura experiencia del cliente. La estimación preliminar no dispara compras ni Telegram.

**Importante:** el job nocturno anterior de Andrés continúa independiente y SIN cambios. El módulo nuevo no lo sustituye, no desplegó nada y no hizo merge a main. Después de probar este notebook localmente revisaremos si conviene añadir un adapter Supabase y crear las tablas de versionado, antes de conectar nada a producción.
