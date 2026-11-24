# Arquitectura de Inteligencia · VendiMax (MVP Barona)

## 1. Arquitectura

```mermaid
flowchart TD
    A["Ventas, catálogo, recetas y stock de la sucursal"] --> B["Job diario después del corte local"]
    B --> C["Demanda y consumo de insumos"]
    B --> D["Pares de productos con FP-Growth"]
    C --> E["Verificar vigencia y procedencia"]
    D --> E
    E --> F["Publicar informe en Supabase"]
    F --> G["Inteligencia: KPIs e histogramas"]
    F --> H["Asistente separado en Intelligence"]
    H --> I["Gemini clasifica la pregunta, con ruta local de respaldo"]
```

El usuario no carga archivos. El job reevalúa y reajusta el modelo cuando corre, lee 180 días por sucursal, excluye jornada en curso y pendientes/anulados, no supone cero en días sin registros. Prophet solo se considera para tickets; los SKU usan baseline de hasta 7 jornadas observadas de los últimos 14 días. La política exige mínimo tres jornadas recientes y última venta de hasta siete días. Los umbrales de Prophet requieren evidencia suficiente y mejora sobre baseline; ver engine.py. No se entrena un modelo global entre países.

El job diario corre 13:30 UTC (07:30 CDMX, 08:30 Bogotá), después del corte de las 06:00. GitHub programa desde main únicamente, requiere variable VENDIMAX_JOB_WRITE_ENABLED=YES. No tiene permisos de GitHub para desplegar. Cada país usa una cuenta normal y una lista de sucursales. El comando de consola funciona antes del merge. El job no usa service_role.

## 2. Persistencia y seguridad

`app/supabase/migrations/20261124010000_intelligence_snapshot.sql` crea `public.intelligence_snapshot` (una fila por negocio/sucursal; generado_en, publicado_en, reporte jsonb) y una tabla privada de publicadores. Los agregados están en JSONB dentro de PostgreSQL, no en archivos subidos al frontend. El formato incluye tickets, skus, ingredients, associations, summary y notas de procedencia. Sólo el último snapshot se conserva; histórico versionado y tablas analíticas normalizadas son V2. El contrato V2 anterior de forecast_run/value sigue como borrador y NO se aplica para este piloto.

RLS reproduce permisos de dueño/encargado. RPC security definer con search_path vacío, allowlist por UUID y sucursal, verificación de membresía, límite de payload, alcance Barona, ventana temporal, transacción e idempotencia. No modifica ventas, inventario, catálogo ni plan_compras. La autorización del job es distinta del rol de dueño. **Una cuenta normal miembro puede tener otros permisos operativos existentes**; usa cuentas dedicadas, no contraseñas personales en CI. La migración se verificó en el proyecto VendiMax y en PostgreSQL desechable. En el proyecto se comprobaron la política de lectura, los permisos, el rechazo de publicadores sin autorización y la lectura por sucursal con pruebas revertidas.

La procedencia importa: DATOS.md de Gomax documenta 317 pedidos de Restrepo reconstruidos a partir de totales del negocio. Por tanto, en publicación 1/5 es research_only, se retiran previsiones operativas y asociaciones; los demás agregados se etiquetan ilustrativos. No se afirma que sus cestas sean observadas. Para levantar esta restricción necesitamos IDs/fechas/tickets originales verificables.

## 3. FP-Growth (paso a paso)

Archivo `forecasting/pilot_insights.py`, función `mine_baskets()`. Librerías: pandas, collections.Counter y `mlxtend.frequent_patterns.fpgrowth` (mlxtend>=0.23.4,<0.24).
1. Separar pedidos elegibles por negocio y sucursal, excluir pendientes/anulados y jornada parcial.
2. Construir una cesta (set de productoId principal) por ticket: cantidades y sabores no duplican presencia. Verificar catálogo y duplicados.
3. Crear matriz booleana tickets × SKU. Mínimo 20 tickets; máximo 20k tickets y 200 SKU para piloto.
4. FP-Growth busca itemsets frecuentes de longitud <=2 con soporte mínimo de 5% y al menos tres coincidencias.
5. Para cada par A,B se evalúan las dos direcciones. Soporte = n(A∩B)/N; confianza A→B = n(A∩B)/n(A); lift = confianza / (n(B)/N). Se exige confianza >=0.25 y lift >=1.05. Orden por lift, coincidencias, confianza; máximo 20 reglas.
6. Guardar `reporte->'associations'->'rules'` en intelligence_snapshot; la vista muestra los pares y métricas en secciones fijas. Los umbrales son exploratorios, no validación causal ni prueba de utilidad de promociones. En Restrepo, se suprimen reglas por procedencia.

## 4. Configurar Supabase y ejecutar primera actualización

La migración `20261124010000` ya está registrada en VendiMax. El 23 de noviembre de 2026 (hora local) se publicaron los tres primeros informes. El motor Python leyó los campos analíticos del proyecto y generó los resultados con el mismo corte temporal. Para la carga inicial, una transacción administrativa cambió al rol SQL `authenticated` con el UUID designado por el titular y llamó a `intelligence_publish` para cada punto. Las tres escrituras se confirmaron juntas. Esto probó la RPC y su autorización. El inicio de sesión por contraseña del workflow se valida en su primera ejecución configurada.

Para sustituir la cuenta inicial, identifica en Authentication el UUID designado por el titular de cada negocio. Comprueba que ya ve las sucursales correspondientes, agrega sus permisos de publicación y prueba la nueva cuenta. Retira las filas de la cuenta anterior por UUID, negocio y punto. Para Principal (México), en la primera publicación no había filas en `miembro` para el negocio 12. La cuenta designada tenía acceso como integrante del equipo VendiMax. La lista de publicadores por sí sola no otorga membresía.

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

Gemini: el botón flotante Ayuda ya estaba disponible en todas las pantallas del negocio para soporte. El agente comercial ahora es una sección independiente de Intelligence por sucursal que verifica JWT en Worker y lee snapshot con RLS. Gemini clasifica la pregunta en una de las herramientas permitidas; el servidor compone hechos verificables. No es agente de escritura ni recibe tickets, JWT, nombres de productos o cifras del informe. La pregunta sí se envía a Google con aviso explícito. No introducir datos personales. Si falla, el Worker clasifica localmente la consulta y usa los mismos hechos del informe autorizado; el frontend etiqueta explícitamente este respaldo. Una clave real no se ha probado. Configurar en `app/.dev.vars` (ignorado por Git):
```dotenv
GEMINI_API_KEY=tu_clave
GEMINI_MODELO=gemini-3.5-flash-lite
```
Reiniciar npm run dev. Para despliegue futuro, `npx wrangler secret put GEMINI_API_KEY` (no ejecutarlo hasta autorización). Configuración del modelo es variable server-side; elegir modelo disponible en tu cuenta. No usar VITE_GEMINI_API_KEY.

Telegram: se eliminó la vista previa de Intelligence. El campo de resumen sigue en el snapshot por compatibilidad interna, sin mostrarse ni enviarse. El bot de Gomax y su plan de compras se conservan. Envío real requiere opt-in del dueño, vínculo de chat, verificación de frescura e idempotencia; no se activa en esta entrega. 

## 6. Validación del piloto

| Sucursal | Tickets elegibles | Jornadas con ventas | Resultado del primer informe |
| --- | ---: | ---: | --- |
| Quintas | 270 | 29 | Última jornada el 31 de octubre. Promedio histórico, 34 insumos en el escenario y tres reglas exploratorias. |
| Restrepo | 318 | 11 | Historial parcialmente reconstruido. Sólo cifras ilustrativas. |
| Principal, México | 4 | 1 | Información descriptiva. Hace falta registrar más jornadas. |

Inteligencia muestra una sola sucursal y el promedio de la muestra o la estimación fechada disponible. Productos, consumo, stock y reglas permanecen visibles en tarjetas y tablas sin desplegables. La vista por hora excluye los pedidos de Tiendana con horas aproximadas en Quintas y las cargas de Restrepo. El asistente de Intelligence consulta el informe de la sucursal elegida; el botón flotante de Ayuda está reservado a soporte de la app. La tarjeta y el agente comprueban el corte local de las 06:00 y la antigüedad de las ventas antes de mostrar una previsión. La pestaña actualiza los resultados al volver al primer plano, al recuperar conexión y cada quince minutos mientras esté visible.

**Telegram.** El dueño puede abrir **Configuración → Avisos y chatbot por Telegram → Conectar Telegram** y seguir el vínculo del bot. El cajero tiene su propio flujo en **Caja móvil → Menú → Conectar mi Telegram**. La nueva interfaz de Intelligence no muestra vista previa del resumen predictivo de Telegram. El bot operativo previo continúa en Configuración; no activar envíos predictivos. El negocio colombiano ya tenía avisos vinculados al bot operativo. El de México aún podía vincular su primer chat.

**Ejemplo del primer informe.** En Quintas, Coca-Cola 400 ml y Hawaiana aparecen juntas en 23 de 270 tickets (soporte 8.5%). De los tickets con esa Coca-Cola, 57.5% incluyó Hawaiana. El lift de 1.65 compara esa frecuencia con la de Hawaiana en el conjunto de tickets. Esta asociación permite plantear una prueba de combo.

## 7. Checklist de aceptación

- [x] Validar el motor, los permisos en PostgreSQL, TypeScript y el build de la web y el Worker.
- [x] Aplicar sólo migración de snapshot; confirmar tablas, grants, allowlist y RPC en Supabase.
- [x] Publicar tres sucursales, verificar RLS real y denegación de publicador ajeno.
- [x] Verificar escritorio, Pixel 7 emulado (Chromium) e iPhone 13 emulado (WebKit) con informes de prueba. Se comprobó el selector, el diseño sin desbordamiento horizontal, movimiento reducido, las métricas fijas, los histogramas y el asistente independiente, después de ejecutar de nuevo CI.
- [ ] Validar en sesión real con el dueño y probar la PWA instalada en dispositivos físicos.
- [x] Verificar el Worker con respuestas simuladas de Gemini y el estado del bot desplegado.
- [ ] Probar el agente con una clave real de Google y ejecutar el job con los secretos de Actions tras aprobar el merge.
- [ ] Revisar PR y autorizar merge; después habilitar workflow explícitamente.


## 8. Cambios de UX en la rama feature (23-11-2026)

La fuente de verdad de producto y operación es el [README raíz](../../README.md). El selector de sucursal es único para las tarjetas, gráficos históricos y asistente; se eliminaron los desplegables de resultados y la vista previa de Telegram. La vista histórica distingue días importados con hora aproximada (Quintas) de tickets reconstruidos (Restrepo), que no se usan en distribuciones temporales. El Worker no envía cifras de negocio a Gemini: si el clasificador falla o no hay clave, utiliza categorías locales y avisa al usuario. La implementación fue aprobada para integrarse mediante PR #3; consultar el PR para verificar el merge y el entorno para verificar el despliegue.
