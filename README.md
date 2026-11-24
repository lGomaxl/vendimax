# VendiMax

**Sistema de gestión de ventas e inteligencia comercial para negocios pequeños.** Reúne punto de venta, inventario, clientes, caja, reportes y un piloto de análisis predictivo en una aplicación web adaptable a celular. Está pensado para que el personal de una tienda pueda usarlo sin conocimientos técnicos.

> **Fuente de verdad del proyecto:** este README describe la arquitectura, el estado del código, cómo desarrollarlo y lo que todavía NO está habilitado. Fecha de revisión: **23 de noviembre de 2026 (CDMX)**. La implementación fue revisada y aceptada por el titular en [PR #3](https://github.com/lGomaxl/vendimax/pull/3), con destino `main`; el historial del PR confirma el merge. **Integrar código a `main` no demuestra que el sitio esté desplegado ni que el job nocturno esté activo.**

## 1. Qué construimos y para quién

VendiMax digitaliza la operación diaria de micro y pequeñas empresas (restaurantes, tiendas y otros comercios) y convierte sus registros en información que ayude a decidir. Los módulos operativos son de uso general; **la inteligencia automatizada avanzada se encuentra limitada al piloto** descrito más adelante. El objetivo de producto es evitar cargas manuales de archivos de pronóstico: la aplicación consulta directamente las tablas autorizadas de Supabase.

**Principios de experiencia:** prioridad a ventas y cifras legibles; navegación con etiquetas cotidianas; resultados acompañados de su periodo y procedencia; una sola selección de sucursal que actualice todas las gráficas; no mezclar soporte técnico con preguntas comerciales; no prometer predicciones cuando faltan datos; accesibilidad móvil, teclado y movimiento reducido.

## 2. Estado de los módulos

| Área | Qué existe en el repositorio | Límites actuales |
| --- | --- | --- |
| Autenticación y negocios | Login/registro, negocios, puntos de venta, empleados, sesiones y controles de acceso | La seguridad depende de políticas y funciones SQL de Supabase |
| Ventas | Caja web, caja móvil, cuentas abiertas, descuentos, formas de pago, sabores, cierres y recibos | Integraciones físicas requieren dispositivos y configuración específicos |
| Inventario | Catálogo, recetas, stock por punto, entradas desde egresos, solicitudes y plan de compras | No generar compras desde el pronóstico experimental |
| Clientes | Registro por QR, tarjetas de sellos, bonos y canjes | Reglas de privacidad y consentimiento según país |
| Finanzas y reportes | Ingresos, egresos, cuadre de caja, resúmenes, gráficas y rankings | Dependen de la calidad de lo registrado |
| Integraciones | Mercado Pago Point, impresión ESC/POS/WebUSB, Telegram operativo, WhatsApp en pedidos de inventario | Credenciales, permisos, hardware y eventos en servidores correspondientes |
| Intelligence | Snapshots por sucursal, demanda, consumo, FP-Growth, histogramas y asistente de consulta | Piloto exclusivo, investigación/validación; no activar acciones automáticas |
| Ayuda | Chat flotante y manual contextual de la aplicación, con IA y respaldo local | **Separado** del asistente de negocio de Intelligence |
| Suscripciones y panel | Configuración comercial y administración general, en evolución | Verificar flujos de alta, cobro y permisos antes de expansión comercial |

## 3. Arquitectura completa

```mermaid
flowchart TD
    U["Dueño / encargado / cajero"] --> W["App web / PWA React + TypeScript"]
    W --> S["Supabase Auth / Postgres con RLS"]
    W --> CF["Cloudflare Worker: /api/*"]
    CF --> A["Ayuda: manual y proveedores IA"]
    CF --> AG["Agente comercial de solo lectura"]
    AG --> AU["Verificación del JWT + consulta Supabase con RLS"]
    AG --> GEM["Gemini: clasificar intención (solo la pregunta)"]
    AG --> LOCAL["Clasificador local de respaldo"]
    AU --> RESP["Respuesta compuesta con datos autorizados"]
    GEM --> RESP
    LOCAL --> RESP
    RESP --> W
    S --> O["Ventas, SKU, recetas, inventario"]
    O --> J["Python: nightly / motor por sucursal"]
    J --> FC["Baseline / Prophet según evidencia"]
    J --> FP["Cestas + FP-Growth / consumo"]
    FC --> PUB["Validación + RPC intelligence_publish"]
    FP --> PUB
    PUB --> SNAP["public.intelligence_snapshot"]
    SNAP --> S
    S --> INT["Intelligence: KPIs, histogramas y análisis"]
    INT --> W
    S --> EF["Supabase Edge Functions"]
    EF --> EXT["Telegram operativo / Mercado Pago"]
```

### Tecnologías

| Capa | Tecnología | Ubicación |
| --- | --- | --- |
| Frontend | React 19, TypeScript, Vite, CSS responsive, PWA | `app/src/`, `app/public/` |
| Hosting / APIs | Cloudflare Workers + Wrangler | `app/worker/index.ts`, `app/wrangler.jsonc` |
| Datos, sesión y autorización | Supabase Postgres, Auth, RLS y RPC SQL | `app/supabase/migrations/` |
| Integraciones backend | Supabase Edge Functions | `app/supabase/functions/` |
| Forecasting / analítica | Python, pandas, modelos baseline, Prophet candidato, mlxtend FP-Growth | `prediccion/forecasting/` |
| CI y job futuro | GitHub Actions + Node 22 / Python 3.11 / PostgreSQL 16 | `.github/workflows/` |

**Fronteras importantes:** el navegador no tiene `service_role`; los secretos de Gemini, Telegram, Mercado Pago y el job nunca se exponen mediante `VITE_*`. Supabase RLS es el control de autorización, no los filtros visuales. El Worker valida sesión y vuelve a leer exclusivamente el snapshot permitido; no ejecuta SQL libre ni cambios comerciales.

## 4. Mapa de archivos: dónde modificar cada cosa

```text
vendimax/
├── README.md                                  ← fuente de verdad del equipo
├── CLAUDE.md                                  ← bitácora histórica, puede contener planes antiguos
├── app/
│   ├── src/
│   │   ├── App.tsx                            ← rutas y navegación
│   │   ├── paginas/                          ← Inicio, Ventas, Ingresos, Inventario, etc.
│   │   │   └── Inteligencia.tsx               ← composición y selección de sucursal
│   │   ├── componentes/
│   │   │   ├── PronosticoPiloto.tsx           ← KPIs, productos, stock, asociaciones
│   │   │   ├── HoraCaliente.tsx               ← histogramas históricos con procedencia
│   │   │   ├── AgenteInteligencia.tsx         ← asistente de negocio, independiente
│   │   │   ├── Ayuda.tsx                      ← soporte sobre el uso de la app
│   │   │   └── PlanCompras.tsx                ← plan operativo existente
│   │   ├── data/
│   │   │   ├── store.ts                       ← estado y carga de información
│   │   │   ├── nube.ts / conexion.ts          ← cliente Supabase y clave publicable
│   │   │   ├── forecastVisibility.ts         ← vigencia y día operativo
│   │   │   ├── pronosticoV2.ts                ← lector experimental, no es el piloto actual
│   │   │   └── ayuda.ts                       ← manual contextual
│   │   └── index.css                         ← diseño base y dashboard
│   ├── worker/index.ts                        ← endpoints de IA y QR
│   ├── supabase/migrations/                   ← esquema y políticas de base de datos
│   ├── supabase/functions/                    ← Mercado Pago, suscripciones, Telegram
│   ├── tests/intelligence/                    ← pruebas visuales con fixtures
│   ├── public/                               ← assets PWA
│   └── wrangler.jsonc                         ← Worker y límites de solicitudes
├── prediccion/
│   ├── forecasting/
│   │   ├── engine.py                         ← evaluación y predicción de tickets
│   │   ├── sku_recipes.py / sku_audit.py      ← demanda por producto y recetas
│   │   ├── pilot_insights.py                 ← FP-Growth y asociaciones
│   │   ├── pilot.py                          ← generación de informes
│   │   ├── nightly.py                        ← ejecución por país y publicación
│   │   ├── supabase_repository.py            ← lectura autenticada, tenant / punto
│   │   ├── replenishment.py                  ← escenarios experimentales, sin compra
│   │   └── ARQUITECTURA_INTELIGENCIA.md      ← detalle técnico del motor
│   ├── notebooks/                            ← auditorías, comparación y experimentos
│   ├── tests/                                ← Python y contratos SQL
│   └── DATOS.md                              ← procedencia de los registros del piloto
└── docs/                                     ← decisiones de roles, recetas y referencias
```

Otros módulos de `app/src/paginas/`: `CajaMovil`, `Caja`, `Egresos`, `Productos`, `Clientes`, `Reportes`, `Configuracion`, `Plataforma`, `PantallaCliente`, `Entrar`, `Registro` y páginas legales. En `app/src/componentes/` están Point, turnos, tickets, solicitudes y fidelización.

## 5. Intelligence: de la venta al dashboard

### 5.1 Flujo automático, sin subir JSON

1. Cada negocio registra ventas y existencias en tablas operativas de Supabase.
2. `forecasting.nightly` entra con **cuenta normal** y JWT para el país/sucursal autorizados, lee pedidos, catálogo, recetas y stock y excluye el día operativo aún abierto. No trata días sin registros como ceros.
3. El motor calcula promedios históricos, estimaciones si hay datos recientes, detalles por SKU, consumo referencial de ingredientes, y asociaciones de tickets con FP-Growth.
4. Antes de publicar se comprueban alcance, procedencia y vigencia. Restrepo se marca `research_only`.
5. Con `--publicar` **y** `VENDIMAX_JOB_WRITE_ENABLED=YES`, una cuenta con permiso explícito invoca `public.intelligence_publish`. La RPC es idempotente y guarda un informe por negocio/punto en `public.intelligence_snapshot`.
6. La vista consulta esta tabla con el JWT del usuario y **RLS**. Se refresca al volver al navegador, al recuperar conexión y periódicamente. El cliente no carga ni sube archivos de pronóstico.

**Contrato activo:** `vendimax-pilot-3`. `intelligence_snapshot` guarda `negocio_id`, `punto_id`, `generado_en`, `publicado_en` y el objeto `reporte` con `tickets`, `skus`, `ingredients`, `associations`, `summary`, fechas y restricciones. Está limitado a una fila vigente por sucursal; el historial versionado de snapshots no existe todavía.

**Migración aplicada para el piloto:** `app/supabase/migrations/20261124010000_intelligence_snapshot.sql`. La tabla de publicadores `private.intelligence_publishers` y las funciones con RLS delimitan quién publica y quién lee. No restaurar las tablas ni el Action de Prophet retirados previamente de `main`. Los contratos `forecast_run/forecast_value` de `prediccion/sql/forecast_v2_review_only.sql` son experimentales y **no forman parte de este flujo**.

### 5.2 Qué ve una persona sin formación técnica

- **Resumen principal:** pedidos estimados *únicamente si la predicción está vigente*; en caso contrario, promedio histórico claramente etiquetado, días observados, productos y número de pares.
- **Productos:** ranking por demanda histórica y, cuando procede, estimación por SKU. El inventario muestra consumo diario, stock y brechas *hipotéticas*.
- **Comprados juntos:** pares, coincidencias, confianza y lift explicados como asociaciones, no causalidad ni garantía de que una promoción funcione.
- **Actividad histórica:** histogramas visibles por día de la semana (promedio por jornada registrada); histograma de hora únicamente donde hay horarios verificables. Periodos fijos de 4 semanas, 3 meses o todo el historial.
- **Asistente de VendiMax:** tarjeta compacta en la franja **superior**, junto a la introducción y antes de los KPIs (sin superponerlos ni ser flotante). Presenta preguntas sugeridas; al pulsar una recomendación o «Abrir chat» aparece una conversación dedicada con flecha «Volver a Inteligencia». Conserva el hilo al regresar, sin operaciones de escritura.
- **Ayuda:** botón flotante para resolver dudas sobre el uso de VendiMax; **no contiene** el asistente comercial.
- **Acceso:** Inteligencia es el segundo elemento del menú del negocio, justo después de Inicio, con un símbolo discreto. Conserva el mismo enlace, roles y navegación.

La sucursal elegida en Intelligence actualiza las cuatro zonas. No hay paneles anidados de apertura manual ni vista previa de Telegram en Intelligence. La funcionalidad Telegram operativa existente en Configuración se conserva, pero **no se envían resúmenes predictivos automáticamente**.

### 5.3 Calidad, métodos y límites

- La jornada operativa comienza a las **06:00 hora local**. Para mostrar una predicción actual deben verificarse fecha de generación, última venta, cobertura reciente y procedencia.
- Baseline de hasta siete jornadas recientes para tickets/SKU; no se infieren ceros de días sin información. Prophet compite con el baseline sólo cuando existe muestra suficiente y mejora validada en backtesting. No se presenta intervalo de incertidumbre sin calibración.
- FP-Growth emplea `mlxtend`, mínimo **20 tickets**, **3 coocurrencias**, soporte **5%**, confianza **25%**, lift **1.05** y máximo **20 reglas**. Las cestas cuentan presencia de productos principales por ticket, sin duplicar sabores.
- Las recetas convierten unidades por producto en consumo estimado de ingredientes; la combinación futura de sabores y el reabastecimiento requieren validaciones independientes. No se compra ni se avisa por Telegram automáticamente.
- **Quintas:** 270 pedidos importados de Tiendana en octubre; el **día** es conocido, la **hora** es aproximada. En el histograma diario sí cuentan; en el horario no.
- **Restrepo:** 317 registros antiguos se reconstruyeron desde totales; **no** representan tickets, fechas u horas individuales comprobados. Se excluyen de histogramas históricos, y en el snapshot sólo aparecen resultados ilustrativos sin pronóstico operativo ni reglas. Los pedidos hechos realmente en VendiMax sí pueden describirse.
- **Principal, México:** muestra piloto pequeña. Nunca inferir recomendaciones firmes a partir de muy pocas jornadas.

Ver [procedencia](prediccion/DATOS.md), [arquitectura de Intelligence](prediccion/forecasting/ARQUITECTURA_INTELIGENCIA.md) y [checklist de aceptación](prediccion/forecasting/PRE_MERGE_CHECKLIST.md).

## 6. Asistente, Gemini y ayuda

`app/worker/index.ts` ofrece dos rutas **independientes**:

| Ruta | Propósito | Datos enviados |
| --- | --- | --- |
| `POST /api/ayuda` | Cómo usar la aplicación, con manual y proveedores IA de respaldo | Pregunta de soporte y contexto general de pantalla |
| `POST /api/inteligencia-agente` | Preguntas sobre ventas e informes del negocio seleccionado | JWT autenticado al Worker; a Google sólo preguntas protegidas, etiquetas anonimizadas y categorías, sin nombres ni valores comerciales exactos |

El endpoint de Intelligence verifica origen y sesión con Supabase, aplica límites, restringe sucursal y consulta con el **mismo JWT** mediante RLS. Gemini intenta clasificar la pregunta en: demanda, productos, inventario, asociaciones, calidad, resumen, recomendaciones o fuera de alcance. Si la intención es explícita (p. ej., «artículos comprados juntos»), una regla validada tiene prioridad sobre un posible error del modelo para impedir que responda con el ranking de productos. Las asociaciones incluyen soporte, confianza y lift y se explican como evidencia exploratoria, nunca como causalidad. El Worker construye primero los hechos verificados con el snapshot. Si Gemini clasifica correctamente, una **segunda llamada** puede redactar una explicación más natural a partir de evidencias enmascaradas (`[[VM_N1]]` y `[[VM_V1]]`). El Worker restaura nombres y cifras **después** de recibir la redacción y rechaza salidas con etiquetas desconocidas, números inventados o patrones no permitidos. La conversación incluye como contexto las últimas **3 preguntas**, nunca respuestas previas ni datos de otra sucursal. No convierte a Gemini en un agente con acceso a otras tablas o con capacidad de ejecutar operaciones. Si no hay API key, cuota, modelo disponible o conexión, realiza una clasificación local conservadora y presenta una advertencia visible de que no utilizó Gemini. Esto permite consultar los datos aunque el servicio de IA falle; **no significa que la integración con una clave real esté validada**.

**Límites del modo conversacional:** las preguntas y las evidencias se protegen antes de enviarse a Gemini: sin JWT, IDs, nombres de productos ni cantidades exactas. El modelo puede cambiar la redacción, explicar métricas y proponer pequeños experimentos reversibles, pero sus afirmaciones narrativas no se pueden demostrar correctas sólo con un filtro de tokens. La respuesta de respaldo no es una conversación generativa. El modo natural añade **una segunda solicitud** a Gemini, con mayor latencia y consumo de cuota. No introducir datos personales en las preguntas. Antes de usar información empresarial sensible, revisar los [términos de datos de Gemini API](https://ai.google.dev/gemini-api/terms), que distinguen usos gratuitos de pagos.

### Incidencia resuelta: TypeError al validar sesión (23/11)

En desarrollo local el agente respondía **HTTP 502** con `{"error":"backend","etapa":"autenticacion"}`. No era un error de permisos ni de Gemini: Cloudflare Workers **no implementa** `redirect: 'error'` en `fetch()` y lanza `TypeError` al construir la petición, antes de contactar con Supabase. Se cambió a `redirect: 'manual'` en **autenticación, lectura del informe y Gemini**, para evitar también que un 3xx reenvíe JWT o claves a otra ubicación. Todas las respuestas fuera de 2xx se siguen gestionando como error explícito o respaldo. Referencia: [documentación de Request de Cloudflare](https://developers.cloudflare.com/workers/runtime-apis/request/). Hay una regresión automatizada que impide volver a introducir ese modo.

Después de actualizar `feature/danielmalvaez`, detener y reiniciar `npm run dev` y repetir la consulta del chat. Esperado: **200 con `modo: "gemini"` o `modo: "respaldo"`** si la sesión y RLS son correctos. La corrección de compatibilidad no prueba por sí sola la clave de Google; si persiste un error diferente consultar sus campos `error` y `etapa`. No cambiar ningún permiso ni copiar tokens al chat como solución.

### Verificar el endpoint comercial (sin compartir credenciales)

1. En `app/`, iniciar el servidor con `npm run dev` y entrar con una **cuenta real autorizada del piloto**. Abrir **Inteligencia → Abrir chat**.
2. Abrir **Herramientas de desarrollo → Network/Red → Fetch/XHR** y consultar «¿Qué productos se venden más?».
3. Abrir el `POST /api/inteligencia-agente`: comprobar `Request URL`, método POST, estado HTTP y **Response**. **No copiar ni compartir el encabezado Authorization, JWT ni cookies**.
4. Una respuesta correcta es HTTP 200 con `texto` y `modo: "gemini" | "respaldo"`. `respaldo` demuestra que se pudo leer el snapshot, **no** que Google redactó la explicación. `gemini` indica que Google **redactó** una explicación que pasó la validación. La respuesta verificada permanece como respaldo si falla la clasificación o la redacción.
5. Diagnóstico sin datos sensibles:
   - **404, `sin-resultados`**: no hay fila visible con el JWT usado; revisar RLS, sucursal y snapshot.
   - **422, `informe-invalido`**: contrato del reporte antiguo o incorrecto; republicar con esquema `vendimax-pilot-3`.
   - **401 `sesion`**: login vencido o token rechazado; renovar sesión.
   - **403 `origen`/`acceso`**: origen o autorización, respectivamente.
   - **429 `limite`**: cuota de consultas del Worker.
   - **502 `backend`/`consulta`**: revisar `etapa` (`autenticacion`, `limite`, `peticion`, `informe` o `respuesta`) y **logs del Worker**. La UI comunica estado y etapa sin exponer la clave.
   - **HTML o 404 de Vite**: la ruta `/api/*` no está llegando al Worker; confirmar `@cloudflare/vite-plugin`, `wrangler.jsonc` y que no haya otro servidor en el puerto.
6. Sólo reportar al equipo **HTTP status, `error`, `etapa` y `modo`**. Nunca copiar la petición completa. Probar por separado el caso con `GEMINI_API_KEY` real y el caso de respaldo sin clave; no declarar Gemini validado basándose únicamente en el fallback.

Las pruebas automáticas de Playwright simulan el endpoint y cubren el flujo de UI; **no sustituyen** una solicitud real autenticada con el Worker y la clave de Google.

### Cómo configurar Gemini de forma segura

Para desarrollo local, crear `app/.dev.vars` (ignorado por Git):

```dotenv
GEMINI_API_KEY=TU_CLAVE_PRIVADA
GEMINI_MODELO=MODELO_GEMINI_DISPONIBLE_EN_TU_CUENTA
```

Reiniciar el servidor local. Para despliegue autorizado, establecer `GEMINI_API_KEY` como secreto de Cloudflare Wrangler y `GEMINI_MODELO` como configuración **del servidor**. Confirmar que el modelo seleccionado existe y admite `generateContent` para la clave. **Jamás** guardar la clave en Git, Supabase público ni usar `VITE_GEMINI_API_KEY`. En errores de cuota (429), permisos (401/403) o modelo no disponible (404), revisar los logs del Worker y la configuración; el frontend informa que está usando los datos directamente.

**Seguridad:** son consultas de lectura; no se ejecutan comandos del usuario ni herramientas mutables; prohibido escribir datos personales en preguntas. Gemini real sigue requiriendo prueba con credenciales operativas bajo autorización del titular.

## 7. Instalar y desarrollar

Requisitos: Node.js **22** recomendado para replicar CI, npm, Python **3.11** para el motor, y acceso autorizado a Supabase para pruebas con datos reales.

```bash
git clone https://github.com/lGomaxl/vendimax.git
cd vendimax
git switch feature/danielmalvaez

cd app
npm ci
npm run dev        # interfaz local; confirmar dirección que imprime Vite
npm run build      # TypeScript + bundle Vite
npm run lint
```

Para probar el Worker/servicio IA local, revisar `app/vite.config.ts` y `app/wrangler.jsonc`. **No ejecutar `npm run deploy`** sin aprobación del equipo; desplegar requiere credenciales Cloudflare y puede afectar producción.

```bash
cd ../prediccion
python -m pip install -r notebooks/requirements-forecast.txt
python -m unittest discover -s tests -p 'test_*.py' -v
python -m forecasting.nightly --pais CO --sin-prophet    # solo lectura (requiere login)
```

En `prediccion/.env` privado se requieren `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` para el job, más credenciales de la cuenta autorizada o inicio de sesión interactivo. No poner `service_role` ni contraseñas personales en workflows. **Publicación** exige permiso de publicador y opt-in explícito con `--publicar` + variable `VENDIMAX_JOB_WRITE_ENABLED=YES`.

### Pruebas automatizadas

`forecast-validation.yml` ejecuta: pruebas unitarias Python del motor; chequeos de vigencia; build TypeScript/Vite; QA de Intelligence en Chromium escritorio, Pixel 7 emulado y WebKit iPhone 13 emulado con datos simulados; y pruebas de RLS, SQL e idempotencia en PostgreSQL 16 desechable. **No despliega**. Los resultados de una ejecución deben consultarse en la pestaña Actions del repositorio: que el código esté en una rama no demuestra que CI esté verde.

Pruebas locales adicionales, desde `app/`, con Playwright configurado:

```bash
node --experimental-strip-types --test tests/forecastVisibility.test.mjs
./node_modules/.bin/vite --config tests/intelligence/vite.config.mjs --host 127.0.0.1 --port 4181
# En otra terminal, con playwright para Python instalado:
python tests/intelligence/browser.py
```

## 8. Ejecución programada, entornos y control de cambios

- **Integración:** PR #3 aprobado expresamente por el titular el 23/11/2026 para incorporarse a `main`. Los desarrollos posteriores deben continuar en PR independientes; consultar el estado final en GitHub.
- **Cron propuesto:** `.github/workflows/intelligence-nightly.yml`, 13:30 UTC diariamente, separado por CO/MX. GitHub schedule corre desde la rama predeterminada y el job exige `VENDIMAX_JOB_WRITE_ENABLED=YES`. Esta rama no habilita el cron.
- **Secrets para una ejecución autorizada:** `SUPABASE_PUBLISHABLE_KEY`, `VENDIMAX_JOB_EMAIL_CO/MX`, `VENDIMAX_JOB_PASSWORD_CO/MX`; variables `SUPABASE_URL` y `VENDIMAX_JOB_WRITE_ENABLED`. Usar cuentas dedicadas con RLS y allowlist de publicación.
- **Aprobaciones faltantes:** validar UI con dueños y cuentas del piloto; Gemini con clave real y modelo habilitado; PWA en teléfonos físicos; credenciales nocturnas; revisión de seguridad, costo, métricas y despliegue. Hasta entonces, no habilitar publicación automática, compras inteligentes ni resúmenes predictivos por Telegram.
- **Disciplina de datos:** toda migración es una operación de producción potencial; revisar políticas, dependencias, respaldo y plan de reversión por separado. Un `npm run build` correcto no prueba RLS real ni exactitud del forecast.

## 9. Diagnóstico habitual

| Síntoma | Verificación |
| --- | --- |
| Intelligence sin informe | Confirmar sucursal, sesión autenticada, RLS, fila en `intelligence_snapshot` y fecha del corte. El frontend no inventa datos. |
| No hay predicción mañana | Verificar última venta, mínimo de observaciones, fecha local y `research_only`. Un promedio histórico no es un pronóstico vigente. |
| No aparecen barras por hora en Quintas | Esperado: Tiendana no guardó la hora. Usar histograma **por día**. |
| Restrepo muestra menos tickets en el historial | Se excluyen 317 registros reconstruidos de la distribución temporal; esto es intencional y está documentado. |
| Gemini devuelve un error | Comprobar `GEMINI_API_KEY`, `GEMINI_MODELO`, permisos, cuota y logs de Cloudflare. El agente debería ofrecer una respuesta del snapshot con aviso de respaldo. |
| No corre el job nocturno | Verificar rama predeterminada, variable de activación, Secrets, membresía/allowlist y logs del workflow. No activarlo por accidente en la rama de trabajo. |
| Cambios no visibles en producción | Verificar que el entorno haya desplegado el SHA integrado en `main`; **el merge por sí solo no implica deploy**. |

## 10. Para nuevos integrantes del equipo

Comenzar por este README; ejecutar la app local; explorar caja, productos, inventario, reportes e Intelligence con una cuenta de pruebas; leer `app/src/data/store.ts` para entender cómo se carga el estado y `prediccion/forecasting/ARQUITECTURA_INTELIGENCIA.md` para el motor. Antes de modificar la base, revisar migraciones y RLS. Antes de ajustar un modelo, revisar `prediccion/DATOS.md` y los tests.

**Orden de prioridad actual:** (1) asegurar integridad de ventas y permisos; (2) validar el rediseño con usuarios no técnicos y la separación Ayuda/Asistente; (3) resolver configuración y prueba real de Gemini; (4) observar forecasting y explicar errores; (5) pilotar mejoras por SKU/abastecimiento sin acciones automáticas. La integración del PR #3 fue autorizada; los despliegues y la activación del job nocturno requieren controles y validación propios.

---

**Mantenimiento de esta fuente de verdad:** ante cada cambio relevante actualizar en el mismo PR la tabla de estado, el diagrama, rutas, variables de entorno, procedimientos de prueba, limitaciones de datos y pendientes. `CLAUDE.md` y los documentos de forecasting son referencias técnicas e históricas, **no** sustituyen el estado actualizado aquí.
