"""Exporta de Supabase (solo lectura) los datos que usa el notebook de predicción.

Uso (desde la carpeta prediccion/):
    .venv/bin/python exportar_datos.py            # negocio 1 = Barona Pizza
    .venv/bin/python exportar_datos.py --negocio 3

Usa la CLI de Supabase ya enlazada en ../app con `--read-only`, así que no
necesita ninguna llave en este computador ni puede cambiar datos.
Deja los CSV en datos/.
"""
import argparse, csv, json, subprocess
from pathlib import Path

AQUI = Path(__file__).resolve().parent
APP = AQUI.parent / "app"
DATOS = AQUI / "datos"

CONSULTAS = {
    "puntos": """
        select id as punto_id, nombre as punto, activo
        from punto where negocio_id = {n} order by id""",
    # Una fila por venta. fecha_local en hora de Colombia.
    "ventas": """
        select p.id as pedido_id, p.punto_id,
               to_char(p.fecha at time zone 'America/Bogota', 'YYYY-MM-DD HH24:MI:SS') as fecha_local,
               p.estado::text as estado, coalesce(p.origen, 'vendimax') as origen,
               p.metodo::text as metodo, p.total
        from pedido p where p.negocio_id = {n} order by p.fecha""",
    # Una fila por producto vendido dentro de cada venta.
    "lineas": """
        select p.id as pedido_id, (i->>'productoId')::bigint as producto_id,
               i->>'nombre' as nombre, (i->>'cantidad')::numeric as cantidad,
               (i->>'precioUnit')::numeric as precio_unit
        from pedido p, jsonb_array_elements(p.items) i
        where p.negocio_id = {n} order by p.id""",
    "productos": """
        select id as producto_id, nombre, categoria, precio, activo
        from producto where negocio_id = {n} order by id""",
    # Gramos / ml / unidades de cada insumo por UNA unidad del producto.
    "recetas": """
        select pr.id as producto_id, (r->>'insumoId')::bigint as insumo_id,
               (r->>'cantidad')::numeric as cantidad
        from producto pr, jsonb_array_elements(pr.receta) r
        where pr.negocio_id = {n} order by 1, 2""",
    "insumos": """
        select id as insumo_id, nombre, unidad::text as unidad, stock_minimo, costo_unit
        from insumo where negocio_id = {n} order by id""",
    "stock": """
        select s.punto_id, s.insumo_id, s.cantidad
        from stock s where s.negocio_id = {n} order by 1, 2""",
}


def consultar(sql: str) -> list[dict]:
    r = subprocess.run(
        ["npx", "supabase", "db", "query", "--remote", "--read-only",
         "--output-format", "json", sql],
        cwd=APP, capture_output=True, text=True, check=True)
    return json.loads(r.stdout[r.stdout.index("{"):])["rows"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--negocio", type=int, default=1)
    n = ap.parse_args().negocio
    DATOS.mkdir(exist_ok=True)
    for nombre, sql in CONSULTAS.items():
        filas = consultar(sql.format(n=n))
        ruta = DATOS / f"{nombre}.csv"
        with ruta.open("w", newline="", encoding="utf-8") as f:
            if filas:
                w = csv.DictWriter(f, fieldnames=list(filas[0].keys()))
                w.writeheader(); w.writerows(filas)
        print(f"{ruta.name:15} {len(filas):5} filas")


if __name__ == "__main__":
    main()
