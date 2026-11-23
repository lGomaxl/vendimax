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

Los notebooks 02 y 03 están almacenados sin outputs en esta rama. Cada vez que ejecutes uno con datos comerciales, limpia las salidas antes de subirlo a GitHub. No cambies el antiguo Action nocturno ni la base de producción durante este experimento. Si un negocio carece de historial suficiente, verás «Solo descriptivos» o baselines exploratorios en lugar de una predicción automática inventada.
