# Arquitectura de Inteligencia · VendiMax (MVP Barona)

## 1. Arquitectura

```mermaid
flowchart LR
    A["Supabase: pedidos, productos, recetas, insumos y stock"] --> B["Job Python 13:30 UTC"]
    B --> C["Calidad, zona local y corte 06:00"]
    C --> D["evaluate / forecast: baseline y Prophet"]
    C --> E["Demanda por SKU + mezcla de sabores"]
    C --> F["FP-Growth: pares de productos"]
    E --> G["Escenario de consumo y reabastecimiento"]
    D --> H["RPC intelligence_publish"]
    F --> H
    G --> H
    H --> I["intelligence_snapshot (RLS)"]
    I --> J["Inteligencia web/PWA"]
    I --> K["Agente de lectura en Worker"]
    K --> L["Gemini: selección de herramienta"]
    I --> M["Vista previa Telegram (sin envío)"]
```

El usuario no carga archivos. El job reevalúa y reajusta el modelo cuando corre, lee 180 días por sucursal, excluye jornada en curso y pendientes/anulados, no supone cero en días sin registros. Prophet solo se considera para tickets; los SKU usan baseline de hasta 7 jornadas observadas de los últimos 14 días. La política exige mínimo tres jornadas recientes y última venta de hasta siete días. Los umbrales de Prophet requieren evidencia suficiente y mejora sobre baseline; ver engine.py. No se entrena un modelo global entre países.

El job diario corre 13:30 UTC (07:30 CDMX, 08:30 Bogotá), después del corte de las 06:00. GitHub programa desde main únicamente, requiere variable VENDIMAX_JOB_WRITE_ENABLED=YES. No tiene permisos de GitHub para desplegar. Cada país usa una cuenta normal y una lista de sucursales. El comando de consola funciona antes del merge. El job no usa service_role.

## 2. Persistencia y seguridad

`app/supabase/migrations/20261124010000_intelligence_snapshot.sql` crea `public.intelligence_snapshot` (una fila por negocio/sucursal; generado_en, publicado_en, reporte jsonb) y una tabla privada de publicadores. Los agregados están en JSONB dentro de PostgreSQL, no en archivos subidos al frontend. El formato incluye tickets, skus, ingredients, associations, summary y notas de procedencia. Sólo el último snapshot se conserva; histórico versionado y tablas analíticas normalizadas son V2. El contrato V2 anterior de forecast_run/value sigue como borrador y NO se aplica para este piloto.

RLS reproduce permisos de dueño/encargado. RPC security definer con search_path vacío, allowlist por UUID y sucursal, verificación de membresía, límite de payload, alcance Barona, ventana temporal, transacción e idempotencia. No modifica ventas, inventario, catálogo ni plan_compras. La autorización del job es distinta del rol de dueño. **Una cuenta normal miembro puede tener otros permisos operativos existentes**; usa cuentas dedicadas, no contraseñas personales en CI. La prueba real de Supabase queda pendiente; CI usa PostgreSQL desechable.

La procedencia importa: DATOS.md de Gomax documenta 317 pedidos de Restrepo reconstruidos a partir de totales del negocio. Por tanto, en publicación 1/5 es research_only, se retiran previsiones operativas y asociaciones; los demás agregados se etiquetan ilustrativos. No se afirma que sus cestas sean observadas. Para levantar esta restricción necesitamos IDs/fechas/tickets originales verificables.

## 3. FP-Growth (paso a paso)

Archivo `forecasting/pilot_insights.py`, función `mine_baskets()`. Librerías: pandas, collections.Counter y `mlxtend.frequent_patterns.fpgrowth` (mlxtend>=0.23.4,<0.24).
1. Separar pedidos elegibles por negocio y sucursal, excluir pendientes/anulados y jornada parcial.
2. Construir una cesta (set de productoId principal) por ticket: cantidades y sabores no duplican presencia. Verificar catálogo y duplicados.
3. Crear matriz booleana tickets × SKU. Mínimo 20 tickets; máximo 20k tickets y 200 SKU para piloto.
4. FP-Growth busca itemsets frecuentes de longitud <=2 con soporte mínimo de 5% y al menos tres coincidencias.
5. Para cada par A,B se evalúan las dos direcciones. Soporte = n(A∩B)/N; confianza A→B = n(A∩B)/n(A); lift = confianza / (n(B)/N). Se exige confianza >=0.25 y lift >=1.05. Orden por lift, coincidencias, confianza; máximo 20 reglas.
6. Guardar `reporte->'associations'->'rules'` en intelligence_snapshot; la vista muestra el par destacado y abre las métricas al desplegar. Los umbrales son exploratorios, no validación causal ni prueba de utilidad de promociones. En Restrepo, se suprimen reglas por procedencia.

## 4. Configurar Supabase y ejecutar primera actualización

**No se ha aplicado esta migración a la base real desde ChatGPT.** Verifica proyecto y respaldo, revisa CI, ejecuta SOLO el archivo SQL mencionado (no db push de todas las migraciones). Para el primer ensayo, usa una cuenta normal existente con acceso a cada sucursal; concede explícitamente el permiso de publicación desde SQL Editor, sustituyendo los UUID por los de Authentication. No conceder service_role ni compartir contraseñas.

```sql
-- Reemplazar UUID y autorizar únicamente sucursales de las que es miembro.
insert into private.intelligence_publishers(usuario_id,negocio_id,punto_id)
values ('UUID_CO',1,1),('UUID_CO',1,5),('UUID_MX',12,11)
on conflict do nothing;
```

Desde prediccion/ con .env actual y entorno instalado:

```bash
python -m forecasting.nightly --pais CO --sin-prophet
VENDIMAX_JOB_WRITE_ENABLED=YES python -m forecasting.nightly --pais CO --publicar
VENDIMAX_JOB_WRITE_ENABLED=YES python -m forecasting.nightly --pais MX --publicar
```

Se pide contraseña local si no está configurada. No se genera JSON local. Abre Inteligencia con npm run dev y sesión normal; se consulta automáticamente. Si falla la publicación el snapshot previo no se reemplaza; la UI evita llamarlo vigente cuando caduca. Para desactivar publicación retirar permiso en private.intelligence_publishers y poner la variable NO.

## 5. Programación y Gemini

En GitHub Settings → Secrets and variables → Actions, Variables: SUPABASE_URL, VENDIMAX_JOB_WRITE_ENABLED=NO (activar YES sólo después de probar manualmente y merge autorizado). Secrets: SUPABASE_PUBLISHABLE_KEY, VENDIMAX_JOB_EMAIL_CO, VENDIMAX_JOB_PASSWORD_CO, VENDIMAX_JOB_EMAIL_MX, VENDIMAX_JOB_PASSWORD_MX. Utilizar cuentas dedicadas con permisos mínimos. El workflow `.github/workflows/intelligence-nightly.yml` está preparado pero no se ejecuta en la rama feature. No se activa cron antes de main y configuración.

Gemini: el botón flotante Ayuda ya estaba disponible en todas las pantallas del negocio. Añadimos un modo agente de consulta por sucursal que verifica JWT en Worker y lee snapshot con RLS. Gemini clasifica la pregunta en una de las herramientas permitidas; el servidor compone hechos verificables. No es agente de escritura ni recibe tickets, JWT, nombres de productos o cifras del informe. La pregunta sí se envía a Google con aviso explícito. No introducir datos personales. Si falla, se indica indisponibilidad. Configurar en `app/.dev.vars` (ignorado por Git):
```dotenv
GEMINI_API_KEY=tu_clave
GEMINI_MODELO=gemini-3.5-flash-lite
```
Reiniciar npm run dev. Para despliegue futuro, `npx wrangler secret put GEMINI_API_KEY` (no ejecutarlo hasta autorización). Configuración del modelo es variable server-side; elegir modelo disponible en tu cuenta. No usar VITE_GEMINI_API_KEY.

Telegram: detalle desplegable en Inteligencia, texto de resumen al corte, no enviado. El bot de Gomax y su plan de compras se conservan. Envío real requiere opt-in del dueño, vínculo de chat, verificación de frescura e idempotencia; no se activa en esta entrega. 

## 6. Checklist de aceptación

- [ ] CI Python, RLS y frontend/Worker aprobados para la última revisión.
- [ ] Aplicar sólo migración de snapshot; confirmar tablas, grants, allowlist y RPC en Supabase.
- [ ] Publicar tres sucursales, verificar RLS real y denegación de publicador ajeno.
- [ ] Abrir Inteligencia sin importación; probar cambio de cuenta/negocio/sucursal, vista móvil iOS/Android PWA, caducidad y datos escasos.
- [ ] Probar agente con clave real y preguntas de ejemplo. Revisar vista previa Telegram.
- [ ] Revisar PR y autorizar merge; después habilitar workflow explícitamente.
