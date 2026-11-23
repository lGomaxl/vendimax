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
