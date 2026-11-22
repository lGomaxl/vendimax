# VendiMax

Plataforma de ventas para negocios pequeños: caja en computador y en celular, inventario con recetas, egresos, cuadre de caja, tarjeta de sellos por QR, reportes, pronóstico de ventas, bot de Telegram, datáfono Mercado Pago Point e impresora térmica.

- **App web:** React 19 + TypeScript + Vite, publicada en Cloudflare (Worker `vendimax`).
- **Base de datos y servidor:** Supabase (Postgres con RLS y Edge Functions).
- **Pronóstico:** Prophet en Python, corre cada noche en GitHub Actions.

El historial detallado de decisiones, pendientes y cómo se probó cada cosa está en [`CLAUDE.md`](CLAUDE.md).

## Dónde está cada cosa

```
.
├── app/            App web, servidor de Cloudflare y Supabase
├── prediccion/     Pronóstico de ventas con Prophet
├── docs/           Documentos de diseño y referencia
├── .github/        Trabajo nocturno del pronóstico
└── CLAUDE.md       Bitácora del proyecto
```

### Pantallas — `app/src/paginas/`

| Archivo | Qué es |
|---|---|
| `Inicio.tsx` | Resumen del negocio: ventas, egresos y balance |
| `Ingresos.tsx` | Caja del computador: abrir y cerrar caja, vender, cuentas abiertas e historial |
| `CajaMovil.tsx` | App del celular: caja registradora sencilla (Venta y Cierre de caja) |
| `Caja.tsx` | Cuadrar caja: cuánto debería haber en efectivo y en banco |
| `Egresos.tsx` | Gastos y compras de insumos (las compras suman al inventario) |
| `Productos.tsx` | Lo que se vende, con receta y sabores |
| `Inventario.tsx` | Insumos y stock por punto de venta |
| `Clientes.tsx` | QR de registro y tarjetas de sellos de los clientes |
| `Reportes.tsx` | Gráficos y rankings del periodo |
| `Configuracion.tsx` | Puntos de venta, cajeros, celulares de caja, impresora, datáfono y Telegram |
| `PantallaCliente.tsx` | Pantalla que ve el cliente (segundo monitor o pantalla trasera de la Sunmi D3) |
| `Plataforma.tsx` | Panel general de VendiMax con todos los negocios |
| `Entrar.tsx`, `CrearNegocio.tsx` | Iniciar sesión, crear cuenta y crear el negocio |
| `Registro.tsx`, `Privacidad.tsx`, `Terminos.tsx` | Páginas públicas del QR para el cliente final |

### Componentes — `app/src/componentes/`

| Archivo | Qué es |
|---|---|
| `CobroPoint.tsx` | Cobro con tarjeta en el datáfono Point (hook `useCobroPoint`) |
| `DatafonoPoint.tsx` | Configuración de la terminal Point de cada punto |
| `TurnoCaja.tsx`, `ResponsableCaja.tsx` | Turno de caja y responsable con PIN |
| `ElegirPago.tsx`, `ElegirDescuento.tsx`, `ElegirSabores.tsx` | Forma de pago, descuento y sabores al vender |
| `SolicitudesInventario.tsx`, `PedidoWhatsApp.tsx` | Pedidos de inventario: aprobación del jefe y pedido por WhatsApp |
| `Pronostico.tsx` | Muestra el pronóstico de ventas calculado cada noche |
| `TarjetaSellos.tsx` | Tarjeta de fidelidad |
| `Ayuda.tsx` | Botón flotante de Ayuda (chat con el manual) |
| `SelectorPunto.tsx`, `MarcaNegocio.tsx`, `FotoProducto.tsx`, `BotonTema.tsx`, `BotonInstalar.tsx`, `LogoVendiMax.tsx` | Piezas de interfaz |

### Datos y lógica — `app/src/data/` y `app/src/`

| Archivo | Qué es |
|---|---|
| `data/store.ts` | Almacén de la app conectado a Supabase |
| `data/nube.ts`, `data/conexion.ts` | Cliente de Supabase (URL y llave publicable) |
| `data/publico.ts`, `data/sellos.ts` | Funciones públicas para la página del QR |
| `data/tipos.ts` | Tipos y reglas por país (Colombia, México) |
| `data/ayuda.ts` | Manual del botón de Ayuda |
| `data/catalogo.ts`, `data/local.ts`, `data/pedidos-tiendana.json` | Catálogo de ejemplo y datos de la versión sin nube |
| `point.ts` | Llamadas de la app a la función `mercadopago` |
| `recibo.ts` | Recibo impreso (USB directo o ventana de imprimir) |
| `escpos.ts`, `impresoraUsb.ts` | Recibo y comanda en ESC/POS e impresión por WebUSB |
| `pantallaCliente.ts` | Sincroniza la caja con la pantalla del cliente |
| `pagos.ts`, `formato.ts`, `periodo.ts`, `pedidoInventario.ts` | Formas de pago, moneda, periodos y pedido de inventario |
| `color.ts`, `tema.ts`, `imagen.ts` | Color de marca, modo claro/oscuro y fotos |
| `App.tsx`, `main.tsx`, `RaizPublica.tsx`, `rutaPublica.ts` | Arranque y rutas (panel y links públicos) |

### Servidor

| Ruta | Qué es |
|---|---|
| `app/worker/index.ts` | Worker de Cloudflare: sirve la app y atiende `/api/*` (Ayuda con IA) y la vista previa del QR |
| `app/wrangler.jsonc` | Configuración del Worker |
| `app/supabase/functions/mercadopago/` | Datáfono Point Smart 2: cobrar, estado, cancelar, simular y webhook |
| `app/supabase/functions/telegram/` | Bot de Telegram: avisos al jefe y ventas por audio |
| `app/supabase/migrations/` | Esquema de la base: tablas, reglas RLS y funciones, en orden de fecha |
| `app/public/` | Íconos, manifiesto de la app instalable, service worker (`sw.js`) y cabeceras de seguridad (`_headers`) |
| `app/scripts/` | Importación de los pedidos de Tiendana |

### Pronóstico — `prediccion/`

| Ruta | Qué es |
|---|---|
| `pronostico_nocturno.py` | Entrena Prophet y guarda el pronóstico en Supabase (lo corre `.github/workflows/pronostico.yml` a las 4 a. m. de Colombia) |
| `modelo_prophet.ipynb` | Cuaderno del modelo para el informe de la clase |
| `exportar_datos.py` | Exporta las ventas de Supabase a `datos/` |
| `datos/`, `graficas/`, `resultados/` | CSV exportados, gráficas y pronósticos |
| `README.md` | Cómo abrir el cuaderno y actualizar los datos |

### Documentos — `docs/`

| Archivo | Qué es |
|---|---|
| `modelo-predictivo-prophet.pdf` | Diseño del modelo de pronóstico |
| `roles-y-puntos.md` | Roles (dueño, encargado, cajero) y puntos de venta |
| `recetas-barona.md` | Recetas del negocio piloto |
| `terminos-vendimax-borrador.md` | Borrador de términos de VendiMax |
| `referencia-tiendana/mapa-de-funciones.md` | Funciones de Tiendana que se tomaron de referencia |

## Comandos

```bash
cd app
npm install
npm run dev       # desarrollo en http://localhost:5173
npm run build     # revisa tipos y compila
npm run deploy    # compila y publica en Cloudflare
```

Las claves (Mercado Pago, Telegram, IA) viven en los secretos de Supabase y de Cloudflare, nunca en el repositorio. Los archivos `.env*` y `.dev.vars*` están en el `.gitignore`.
