# Predicción de ventas e inventario (Prophet)

Cuaderno para el informe de la clase. Diseño: `../docs/modelo-predictivo-prophet.pdf`.

## Abrirlo
```bash
cd ~/"Inteligencia artificial/Proyecto_VendiMax/prediccion"
.venv/bin/jupyter lab modelo_prophet.ipynb
```
Se abre en el navegador. Para correr todo: menú **Run → Run All Cells**.

## Actualizar los datos
```bash
.venv/bin/python exportar_datos.py      # lee Supabase en solo lectura → datos/*.csv
```

## Carpetas
- `datos/` CSV exportados de Supabase (ventas, líneas, productos, recetas, insumos, stock, puntos).
- `graficas/` PNG para pegar en el informe (los vuelve a crear el cuaderno).
- `resultados/` pronósticos y métricas en CSV (misma forma que las futuras tablas `pronostico_*`).
- `.venv/` Python con Prophet 1.5 y JupyterLab (no se sube a git).

## Exportar el cuaderno para entregarlo
```bash
.venv/bin/jupyter nbconvert --to html modelo_prophet.ipynb
```
