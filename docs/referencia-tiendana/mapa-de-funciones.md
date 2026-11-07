# Mapa de funciones de Tiendana

Análisis hecho el 2026-11-03 sobre `admin.tiendana.com` (cuenta de referencia "Barona Pizza", tipo Restaurante, plan Pyme vencido). Se recorrieron 46 pantallas. Es la base para decidir qué entra en VendiMax.

Leyenda de la columna **VendiMax**:
- **MVP**: entra en la primera versión.
- **Luego**: buena idea, segunda etapa.
- **No**: fuera de alcance (cobros, DIAN, integraciones de terceros) o demasiado complejo.

---

## 1. Arquitectura observada

| Pieza | Qué es |
|---|---|
| Panel admin | `admin.tiendana.com`, app Angular (cientos de chunks JS), tema oscuro/claro |
| API | `api.tiendana.com:5003`: REST (`/admin/...`) + GraphQL (`/api/graphql/v1/`) para listados con filtros |
| POS | App separada que se descarga (Android 6.0+, iOS, Windows y Web). Cada equipo queda registrado como "dispositivo" con ID y versión |
| KDS | "Pantallas de cocina", otra app que muestra comandas |
| Kiosko | Autoservicio (tercer tipo de app) |
| Tienda en línea | Subdominio por negocio: `<negocio>.tiendana.com` |
| Portal de cliente | `portal.tiendana.com/<negocio>/...` para que el cliente se registre (datos de facturación) |
| Archivos | CloudFront para imágenes e íconos |

Patrones de interfaz que se repiten en casi todas las pantallas:
- **Tarjetas KPI arriba** (totales del periodo).
- **Lista central** con "mantén presionado para seleccionar y eliminar" (selección múltiple).
- **Panel de filtros a la derecha**, con secciones plegables.
- **Selector de periodo**: Hoy / Ayer / Esta semana / Este mes / Este año / personalizado + rango de horas.
- **Selector de punto de venta** arriba ("Todos los puntos de venta").
- **Importar / Exportar** (Excel) en productos, clientes y proveedores.
- **Paleta de comandos** (botón "+" o Ctrl+K) con 33 acciones de "Crear …".

---

## 2. Módulos

### 2.1 Inicio (Dashboard) — `/v1/home`
- KPIs del periodo: **Ingresos** (n.º pedidos, por cobrar, ventas brutas), **Egresos** (gastos/compras, por pagar, pagado), **Balance** (ganancia neta, margen, transacciones), cada uno con "% vs periodo anterior".
- Enlaces a la tienda online y al registro de clientes (con QR y botón compartir).
- Descarga de apps, salud del sistema y banners comerciales.

**VendiMax:** MVP (los 3 KPIs + comparación con el periodo anterior).

### 2.2 Pedidos — `/v1/orders`
- KPIs: total de pedidos ($), pendiente por cobrar, conteo.
- Lista: canal (ícono), fecha y hora, número (`#ZFN-284`: prefijo + consecutivo), total, n.º de productos, cliente, método de pago, estado.
- **Detalle del pedido** (modal): líneas (producto, cantidad, precio, total), estado, "marcar como anulado", compartir, descargar orden de venta, ID de transacción, método de pago y total, **atendido por** (mesero o vendedor), **cajero**, canal de venta, punto de venta, **caja** (turno con hora de apertura y cierre), línea de tiempo de movimientos (creado → …).
- Estados del pedido: En espera-Comanda, Pendiente, Confirmado, Entregado, Pago rechazado/pendiente/en error, Pendiente por empacar, Esperando respuesta pago, **Fiado**, Anulado, **Cotización**, Devolución.
- Estados del domicilio: Despachado, En camino.
- Tipo de orden: Domicilio, Para llevar (y en mesa).
- Canales: Venta rápida, POS, Tienda en línea, Kiosko.
- Métodos de pago: Nequi, DaviPlata, Bre-B, Tarjeta crédito, Tarjeta débito, Efectivo, Otros. También **división de cuenta** e **incluye propina**.
- Filtros: número, estado, domicilio, tipo, factura, cliente, productos, atendido por, cajero, mesa, canal, dispositivo, método de pago.
- Exportar.

**VendiMax:** MVP. Estados reducidos: *Pendiente, Confirmado, Entregado, Anulado, Fiado*. Tipos: *Mesa, Para llevar, Domicilio*. Métodos de pago como simple registro (sin pasarela). Luego: cotización, devolución, división de cuenta y propina.

### 2.3 Egresos — `/v1/expenditures`
- Dos tipos: **Compras** (a proveedor, suben inventario) y **Gastos**.
- Categorías de gasto: General, General del turno, Insumo, Alimentación, Arriendo, Comunicaciones, Nómina, Papelería, Publicidad, Servicios públicos, Transporte, Tributario, Otros, Mixto.
- Estados: En espera, Pagado, Por pagar, Anulado. Con o sin documento soporte.
- KPIs: total egresos, total gastos, total compras, cuentas por pagar.

**VendiMax:** MVP (gastos y compras con categoría, estado pagado/por pagar). Documento soporte DIAN: No.

### 2.4 Inventario
| Pantalla | Funciones | VendiMax |
|---|---|---|
| **Productos** `/inventory/product` | KPIs: referencias, unidades en stock, costo aprox. del stock, en alerta, agotados. Tarjetas con stock, precio y costo. Favoritos. Edición masiva, **asignación rápida** (cambiar un campo en muchos productos), importar/exportar. Filtros por stock, categoría, marca, descuento, canal, variaciones | MVP (sin edición masiva) |
| **Formulario de producto** `/product/form` | Pestañas: **Información básica** (imagen, nombre, categoría, marca, generar código de barras), **Stock** (SKU, vender sin stock, al granel, cantidad por punto de venta, stock mínimo con alerta), **Precios** (precio base, en descuento, hasta 2 impuestos, precio por punto de venta, reglas promocionales), **Costeo** (costo manual → margen), **Insumos-Receta**, **Modificadores** (adiciones), **Variaciones/atributos**, **Tienda en línea** (SEO, descripción corta) | MVP: básica, stock, precio, costo, impuesto. Luego: receta, modificadores, variaciones |
| **Insumos** `/inventory/supply` | Materia prima con unidad (g, unidades), stock y costo. Se asignan a productos (receta): vender una pizza descuenta masa, jamón… | Luego (muy útil para restaurantes) |
| **Listas de precios** | Globales o por producto, por canal | No |
| **Marcas** | CRUD simple | MVP (trivial) |
| **Categorías** | CRUD + subcategorías (en la cuenta: BEBIDAS, EMPANADAS, PIZZAS, PIZZAS DEL DIA) | MVP |
| **Traslado de inventario** | Entre puntos de venta (requiere ≥2) | Luego |
| **Movimientos de stock** | Kardex: tipo (venta, compra, manual, importación, merma, abastecimiento), aumenta/disminuye, pedido o compra asociada, usuario, dispositivo | MVP (se genera solo, es clave para cuadrar) |

### 2.5 Asociados
| Pantalla | Funciones | VendiMax |
|---|---|---|
| **Clientes** | Nombre, teléfono, correo, documento. Deuda (fiado). **Segmentación automática**: Comprador / Top / Élite y Activo / En riesgo / Durmiente / Inactivo / Sin compras. Importar/exportar | MVP: datos + deuda. Luego: segmentación |
| **Proveedores** | Nombre, contacto, teléfono, documento, correo | MVP |
| **Empleados** | Nombre, correo, rol, puntos de venta asignados, **PIN** para entrar al POS | MVP |
| **Roles** | Administrador (admin + dispositivos), Cajero (dispositivos), Contador (admin), Mesero (dispositivos), Vendedor (dispositivos). Permisos finos en plan premium | MVP con roles fijos: Dueño, Administrador, Cajero, Mesero |

### 2.6 Puntos de venta — `/point-of-sales`
- Datos: nombre, activo/inactivo, teléfono, correo, ciudad, dirección (con mapa), horario por día (L-D), opciones de tienda en línea y domicilios.

**VendiMax:** MVP con **un solo punto de venta** (pero el modelo de datos preparado para varios).

### 2.7 POS (configuración)
| Pantalla | Funciones | VendiMax |
|---|---|---|
| **Dispositivos registrados** | Cada equipo con ID, versión, plataforma, estado de uso, caja abierta/cerrada | Luego (en web basta con sesiones) |
| **Pantallas de cocina (KDS)** | Comandas en cocina | Luego (ideal para pizzería) |
| **Plantillas de impresión** | Recibo de 80 mm / 58 mm: encabezado, pie, logo en blanco y negro, desglose de IVA/impuestos, cliente, tipo de pago | MVP (recibo imprimible simple) |
| **Tarifas de envío** | Por canal | Luego |
| **Medios de pago** | 7 por defecto, activables por canal | MVP (lista fija editable) |
| **Datáfonos** (Bold, Credibanco), **Bre-B y Nequi** (vía Wompi) | Cobro integrado | No (cobros) |

### 2.8 Tienda en línea — `/e-commerce/*`
- Activar/desactivar y subdominio, editor de tema (colores, tipografía, diseño), puntos de venta disponibles online con modos de entrega (domicilio, en local, para llevar) y horario, tarifas de envío (gratis, plana, por ciudad, zonas), checkout normal o **por WhatsApp**, medios y pagos en línea, SEO, tracking y redes sociales.

**VendiMax:** Luego. La versión más sencilla que vale la pena: **catálogo público + pedido por WhatsApp** (sin pasarela).

### 2.9 Reportes — `/reports/*`
| Reporte | Contenido | VendiMax |
|---|---|---|
| **Ventas** | Ventas brutas, netas, costos, ganancia, margen. Gráfica línea o barras, agrupada por día. Cálculo de costo: al momento de la venta / fijo / promedio | MVP |
| **Movimientos de caja** | Cierres de turno con descuadre / superávit | MVP (ver "Caja") |
| **Egresos** | Gastos vs compras en el tiempo | MVP |
| **Productos** y **Categorías** | Más vendidos: cantidad, ventas, ganancia | MVP |
| **Horarios y tendencias** | Hora pico, día más fuerte, pedido promedio, mapa de calor hora×día, productos por franja (mañana, almuerzo, tarde, noche) | Luego (muy vistoso) |
| **Impuestos** y **Retenciones** | Consolidado DIAN | No |
| **Cartera por cobrar** | Quién me debe, antigüedad 0-30 / 31-60 / 61-90 / >90 días | MVP (fiados) |
| **Cartera por pagar** | A quién le debo (proveedores) | Luego |

### 2.10 Sistema
| Pantalla | Funciones | VendiMax |
|---|---|---|
| **Información** | Logo, NIT, nombre comercial, país, celular, correo, tipo de negocio | MVP |
| **Parámetros generales** | Permitir SKU/EAN repetidos, inventario negativo, cambiar precio si es cero, cuándo descontar inventario, FE obligatoria… | MVP (3-4 interruptores) |
| **Impuestos** | IVA (0-27%), Impuesto al consumo (0-20%), ICL, IBUA, con valor por defecto | MVP: IVA e Impuesto al consumo |
| **Auditoría: Actividad** | Log: fecha, acción (crear, actualizar, eliminar, inicio de sesión…), registro afectado, usuario, origen (admin o dispositivo) | Luego (fácil con triggers en Postgres) |
| **Auditoría: Anomalías** | Eventos sospechosos de turno: venta sin caja, movimientos después del cierre | Luego |
| **Pedidos/Egresos eliminados** | Papelera con restaurar | MVP (borrado lógico) |
| **Asignaciones rápidas** | Historial de cambios masivos con revertir | No |
| **Facturación electrónica** | Habilitación, numeraciones, resoluciones DIAN | No (después) |
| **Integraciones** | Wompi, ePayco, Bold, Credibanco, Dialtu, Rappi, DiDi Food, Siigo | No |
| **Eliminación masiva** | Reset de datos | No |
| **Suscripción / Saldo AI** | Cobro del SaaS | No |

---

## 3. Modelo de datos inferido (borrador para VendiMax)

```
negocio (id, nombre, nit, logo, tipo, pais, celular, correo, prefijo_pedido)
punto_venta (id, negocio_id, nombre, direccion, ciudad, telefono, horario jsonb, activo)
usuario/empleado (id, negocio_id, nombre, correo, rol, pin_hash, puntos_venta[])
categoria (id, negocio_id, nombre, padre_id)
marca (id, negocio_id, nombre)
impuesto (id, negocio_id, tipo [IVA|INC], porcentaje, por_defecto)
producto (id, negocio_id, nombre, sku, codigo_barras, categoria_id, marca_id, imagen,
          precio, precio_descuento, costo, impuesto_ids[], controla_stock, vender_sin_stock,
          al_granel, stock_minimo, favorito, activo, eliminado_en)
stock (producto_id, punto_venta_id, cantidad)
movimiento_stock (id, producto_id, punto_venta_id, tipo [venta|compra|manual|merma],
                  cantidad (+/-), pedido_id?, egreso_id?, usuario_id, creado_en)
cliente (id, negocio_id, nombre, documento, telefono, correo)
proveedor (id, negocio_id, nombre, contacto, documento, telefono, correo)
caja/turno (id, punto_venta_id, abierta_por, abierta_en, base_inicial,
            cerrada_por, cerrada_en, efectivo_contado, descuadre)
pedido (id, negocio_id, punto_venta_id, numero, canal, tipo [mesa|llevar|domicilio], mesa,
        cliente_id?, atendido_por, cajero_id, turno_id, estado, subtotal, impuestos,
        descuento, total, nota, creado_en, eliminado_en)
pedido_item (id, pedido_id, producto_id, nombre, cantidad, precio_unit, costo_unit, impuesto, total)
pago (id, pedido_id, metodo, monto, creado_en)          ← permite pago mixto y abonos de fiado
egreso (id, negocio_id, tipo [gasto|compra], categoria, proveedor_id?, estado, total, nota, creado_en)
egreso_item (id, egreso_id, producto_id?, cantidad, costo_unit)   ← compras suben stock
pedido_evento (id, pedido_id, estado, usuario_id, creado_en)      ← línea de tiempo
```

Notas:
- Guardar **nombre, precio y costo copiados en `pedido_item`** (como hace Tiendana): así los reportes no cambian si después editas el producto. Con eso sale el cálculo de "costo al momento de la venta".
- El **número de pedido** = prefijo del negocio + consecutivo por negocio (`#VDM-1`).
- Fiado = pedido con estado *Fiado* y `sum(pagos) < total`. La cartera por cobrar sale de ahí.
- Multi-negocio desde el día uno (`negocio_id` + RLS en Supabase), por si VendiMax se ofrece a otros negocios.

---

## 4. Propuesta de alcance para el MVP de VendiMax

1. **Acceso**: login del dueño (correo) y empleados con PIN, con roles fijos.
2. **Configuración**: datos del negocio, un punto de venta, impuestos, medios de pago.
3. **Inventario**: categorías, marcas, productos (precio, costo, stock, stock mínimo, imagen), kardex automático.
4. **POS (pantalla de venta)**: cuadrícula de productos por categoría, buscador o lector de código de barras, carrito, cliente opcional, tipo de orden y mesa, cobro con uno o varios métodos, cambio, recibo imprimible de 58/80 mm.
5. **Caja**: abrir turno con base, cerrar con conteo de efectivo y descuadre.
6. **Pedidos**: lista con filtros y periodo, detalle, cambio de estado, anular (borrado lógico), fiados y abonos.
7. **Egresos**: gastos y compras (las compras suben stock), proveedores.
8. **Clientes**: CRUD y deuda.
9. **Reportes**: dashboard (ingresos, egresos, balance), ventas por día, productos/categorías más vendidos, cartera por cobrar, cierres de caja.

**Segunda etapa:** insumos/recetas, modificadores, pantalla de cocina, horarios y tendencias, catálogo online con pedido por WhatsApp, auditoría, varios puntos de venta.

**Fuera:** pasarelas de pago, datáfonos, facturación electrónica DIAN, Rappi/DiDi, Siigo, suscripciones.
