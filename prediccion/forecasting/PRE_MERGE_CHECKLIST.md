# VendiMax · Checklist de aceptación previo a cualquier PR hacia main

**Fecha de revisión:** 23-11-2026. **Rama de implementación:** `feature/danielmalvaez`. **PR #3 autorizado explícitamente para merge a main tras aceptación de UX, clasificación, snapshots e histogramas.** No convertir CI/merge automáticamente en autorización para despliegue, alertas o escritura nocturna. Las verificaciones experimentales V2 a continuación tienen un alcance distinto al piloto `intelligence_snapshot`.

## Estado verificable

| Componente | Estado | Evidencia y siguiente puerta |
|---|---|---|
| `evaluate()`, `forecast()` y baseline progresivo | Código implementado; pruebas offline aprobadas | Aún requiere backtesting con datos reales completos |
| UTC → zona IANA → día operativo | Implementado y con tests | Confirmar hora de corte configurable por negocio y excepciones de madrugada |
| Multiempresa / sucursal (lector Python) | Filtros y tests unitarios | Validar con usuarios y permisos reales en Supabase staging |
| Contrato SQL `forecast_run/forecast_value` | Borrador probado en PostgreSQL desechable | NO migrado en Supabase staging ni producción |
| Escritor `staging_writer.py` | Implementado, desactivado por defecto | Probar con proyecto staging separado; exigir clave server-only, idempotencia y permisos |
| Frontend Inteligencia | Componente conectado detrás de `VITE_FORECAST_V2_ENABLED` | Activar solo en staging con datos V2 reales y RLS aprobado |
| Demanda por SKU | Serie diaria diferenciando ceros observados y faltantes | Revisar catálogo, calidad y volumen por producto |
| Recetas → consumo futuro | Adaptador determinista basado en `private.consumo` | Confirmar que snapshots de recetas y mix de sabores corresponden a ventas reales |
| Reabastecimiento | Módulo `review_replenishment()` aislado, requiere validación y aprobación | Sin órdenes, descuentos ni avisos automáticos; falta incorporar logística real |
| FP-Growth / promociones frontend / Telegram LLM | No implementados en este motor | Después de validar SKU, compras y errores |
| Dashboard de Inicio + landing regional | Código en rama y build CI | Revisión visual en móvil, dueño MX y dueño CO |
| SaaS B2B (onboarding, roles, suscripciones) | Avances de Gomax en main | Validar alta sin registrarse como negocio, límites, facturación y aislamiento |

## Antes de autorizar migración y escritor de staging

- [ ] Preparar proyecto **Supabase staging independiente**; confirmar URL, referencia y que no coincide con `SUPABASE_URL`.
- [ ] Aplicar primero el esquema vigente del negocio en staging (migraciones de `app/supabase/migrations/`), sin copiar ventas reales.
- [ ] Revisar `prediccion/sql/forecast_v2_review_only.sql`: claves, RLS, revocación de permisos y RPC solo para `service_role`.
- [ ] Aplicar **solo en staging** el SQL V2 tras revisión, y crear datos sintéticos para negocios 1/12 y puntos 1/5/11.
- [ ] Probar publicación idempotente con `python -m forecasting.staging_publish ... --publish --confirm-project-ref STAGING_REF`.
- [ ] Probar cuatro usuarios con `python -m forecasting.verify_staging_rls`: dueño 1, encargado solo punto 5, dueño 12, usuario ajeno.
- [ ] Verificar que ningún usuario autenticado pueda escribir `forecast_run`, `forecast_value` ni ejecutar `forecast_v2_guardar`.
- [ ] Probar reversión de transacción, rechazo de `research_only`, datos antiguos, claves repetidas con contenidos diferentes y límite de horizonte.
- [ ] Validar que una cuenta sin acceso obtiene cero filas, no únicamente un mensaje de UI.
- [ ] Activar `VITE_FORECAST_V2_ENABLED=true` exclusivamente en frontend staging para confirmar mensajes de baseline, MAE no garantizado, permisos, monedas y zona local.
- [ ] Decidir origen de la ejecución programada (cron server-side, secretos, retry, idempotencia, costo/monitorización). **No restituir Action anterior**.

## Antes de llamar al motor de reabastecimiento «predictivo»

- [ ] Ejecutar la auditoría de catálogo real: `python -m forecasting.sku_audit --negocio 1 --punto 5` y repetir para 12/11.
- [ ] Resolver artículos sin `productoId`, recetas faltantes, unidades, ingredientes inexistentes y productos configurables.
- [ ] Definir si una pizza familiar utiliza un **mix futuro de sabores explícito y validado** o un escenario; sin él, bloquear cálculo de ingredientes.
- [ ] Construir/evaluar pronósticos **por SKU**, no reutilizar totales agregados de tickets como cantidades de insumo.
- [ ] Verificar la regla de receta en `private.consumo`: receta propia × cantidad + receta de cada sabor × porciones × cantidad. Los sabores no son ventas SKU adicionales.
- [ ] Guardar versión del catálogo usada para proyectar consumos; una receta vigente no demuestra cuál fue la receta de una venta pasada.
- [ ] Confirmar días de operación real (sin tickets ≠ cero ventas), estados de pedido elegibles y retraso de carga manual.
- [ ] Vincular `stock` por punto, seguridad, lead time, presentaciones de compra, recepciones confirmadas por fecha, stock comprometido, merma, lotes y vida útil.
- [ ] Comparar el plan del motor con el actual `plan_compras` de Gomax en varios escenarios; los desacuerdos requieren revisión del dueño y agrónomo/operador, según el negocio.
- [ ] Establecer criterios de error y límites de riesgo antes de permitir sugerencias de compra; sin calidad suficiente mostrar solo descriptivos.
- [ ] Mantener **compras/Telegram predictivo desactivados** hasta aprobación específica. No activar alertas a partir de tres ventas.

## Comandos de revisión local

Desde `prediccion/`:

```bash
python -m unittest discover -s tests -p 'test_*.py' -v
python -m forecasting.sku_audit --negocio 1 --punto 5
python -m forecasting.sku_audit --negocio 12 --punto 11
```

La auditoría usa una cuenta normal de Supabase, **solo lee** negocio/sucursal/pedido/producto/insumo y no genera compras, reabastecimiento automático ni registros V2.

Para React, desde `app/`:

```bash
npm ci
npm run build
npm run dev
```

Para staging, seguir [STAGING.md](STAGING.md). No configurar `VITE_FORECAST_V2_ENABLED=true` en producción.

## Estado de Git previo al merge

Al revisar se detectaron **2 commits recientes de main todavía no incorporados** en `feature/danielmalvaez` (cambios de documentación y datos de procedencia). Algunas rutas compartidas con nuestras ediciones incluyen `HoraCaliente.tsx` y `tipos.ts`. **No sincronizar ni resolver conflictos a ciegas**; comparar los cambios de ambos lados y reejecutar CI después.

**Criterio de go/no-go:** CI verde + pruebas RLS en Supabase staging + UI real con datos ficticios + revisión de origen/operación + revisión de seguridad del escritor y de los resultados. El reabastecimiento requiere un pase independiente. La decisión final de merge a main queda explícitamente a cargo del usuario.


## Actualización: alcance piloto académico Barona

- [x] P0.1: aislamiento de consulta/UI, frescura, privilegios y escritor de staging reforzados; 97 pruebas Python + 3 de frontend + SQL y build aprobados en CI `45302363158`.
- [x] P0.2: motor por SKU, mezcla empírica y escenarios de reabastecimiento de solo lectura, vista local Inteligencia; CI `45302751613` aprobado. Sigue pendiente ejecutar el informe sobre datos reales y verificar la pantalla.
- P1 implementado en código: FP-Growth de pares, resumen de hechos verificables, priorización opcional con Gemini y vista previa local de Telegram (no envío). Validación CI de este commit pendiente; Gemini real no probado.
- NO publicar pronósticos históricos como vigentes. No habilitar escrituras, migraciones ni Telegram predictivo en producción. La aceptación SaaS multiempresa/staging sigue pendiente para la versión comercial.
- La configuración de la demo se documenta en `PILOTO_BARONA.md`.


## Actualización post-aceptación local

El usuario confirmó 110 pruebas, tres informes, demanda/consumo, FP-Growth y revisión visual. Se reemplazó la carga manual por snapshot Supabase y job programado; falta aplicar migración real, autorizar cuentas, probar UI y agente con credencial, revisar PR y habilitar cron después del merge autorizado. El historial reconstruido de Restrepo queda explícitamente exploratorio. Guía: [ARQUITECTURA_INTELIGENCIA.md](ARQUITECTURA_INTELIGENCIA.md).
