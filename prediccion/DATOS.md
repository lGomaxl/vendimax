# Origen de los datos — Barona Pizza

Datos de ventas que usa el modelo predictivo (archivos en `datos/`, exportados de VendiMax el 23 de noviembre de 2026).

## Resumen

| Sede | Periodo | Ventas | Total | Origen |
|---|---|---|---|---|
| Quintas | Octubre 2026 | 270 | — | Importadas de Tiendana, el sistema que usaba el negocio antes de VendiMax. |
| Restrepo | 3 oct – 1 nov 2026 | 317 | — | Generadas a partir de los totales de venta que reportó el negocio (`origen = cargada`). |
| Restrepo | 17 – 23 nov 2026 | 3 | — | Ventas hechas directamente en VendiMax (`origen = vendimax`). |

En `ventas.csv`, Quintas es `punto_id = 1` y Restrepo es `punto_id = 5`.

## Quintas

- 270 pedidos exportados de Tiendana (`#ZFN-14` a `#ZFN-284`; falta el `#23`, que se eliminó en Tiendana).
- Tiendana solo daba el día de cada pedido, no la hora exacta. Por eso las fechas dentro de cada día son aproximadas.
- En `ventas.csv` tienen `origen = tiendana`.

## Restrepo 

- 317 pedidos (`RES-1` a `RES-317`) generados a partir de los totales que reportó el negocio: más venta los fines de semana de noche, por las discotecas de la zona.
- Los totales siguen lo reportado; cada pedido, su hora y su método de pago son generados.
- En `ventas.csv` tienen `origen = cargada`.


## Cómo filtrar

Para trabajar solo con los pedidos importados de Tiendana (Quintas):

```python
ventas = ventas[ventas["origen"] == "tiendana"]
```

Para incluir Restrepo:

```python
ventas = ventas[ventas["origen"].isin(["tiendana", "cargada"])]
```
