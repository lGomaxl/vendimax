# Datos para el modelo predictivo

Esta carpeta solo trae **los datos de ventas de Barona Pizza** para que el equipo arme su modelo predictivo en Google Colab. El modelo lo hace el equipo; aquí no hay modelo.

## Subir los datos a Colab
1. Abre un cuaderno nuevo en https://colab.research.google.com
2. En el panel de la izquierda, el ícono de la carpeta → **Subir** → elige los CSV de `datos/`.
3. Léelos con pandas, por ejemplo `pd.read_csv("ventas.csv")`.

Los archivos subidos a Colab se borran al cerrar la sesión: hay que volver a subirlos, o guardarlos en Google Drive.

## Qué trae cada archivo (`datos/`)
| Archivo | Una fila por… | Columnas |
|---|---|---|
| `ventas.csv` | venta | `pedido_id`, `punto_id`, `fecha_local` (hora de Colombia), `estado`, `origen`, `metodo` (pago), `total` (COP) |
| `lineas.csv` | producto dentro de una venta | `pedido_id`, `producto_id`, `nombre`, `cantidad`, `precio_unit` |
| `productos.csv` | producto del menú | `producto_id`, `nombre`, `categoria`, `precio`, `activo` |
| `recetas.csv` | insumo que lleva un producto | `producto_id`, `insumo_id`, `cantidad` (por unidad vendida) |
| `insumos.csv` | insumo | `insumo_id`, `nombre`, `unidad`, `costo_unit`, `stock_minimo` |
| `stock.csv` | insumo en un punto | `punto_id`, `insumo_id`, `cantidad` |
| `puntos.csv` | punto de venta | `punto_id`, `punto` (1 = Quintas, 5 = Restrepo), `activo` |

## Ojo antes de usarlos
- **Exportación histórica, no estado actual de Supabase.** Los CSV actualizados por Gomax figuran como `cargada` para 317 pedidos de Restrepo. `DATOS.md` documenta que fueron reconstruidos a partir de totales reportados, no tickets individuales comprobados. No usar esas coocurrencias ni patrones por SKU como evidencia de comportamiento observado. `cargada` también puede representar capturas manuales reales; la etiqueta sola no certifica procedencia. Consultar Supabase para el estado actual.
- Las fechas de las ventas de `tiendana` son **aproximadas**: se repartieron dentro de octubre al importarlas.
- `estado = anulado` son ventas que se anularon: normalmente se quitan.
- Las recetas tienen gramos estimados.

## Actualizar los datos
Baja las ventas de Supabase en modo solo lectura (no cambia nada):
```bash
cd ~/"Inteligencia artificial/Proyecto_VendiMax/prediccion"
.venv/bin/python exportar_datos.py      # negocio 1 = Barona Pizza
```
