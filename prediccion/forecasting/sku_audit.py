"""Auditoría local de recetas y demanda SKU, sin writes ni compras.

Ejemplo: python -m forecasting.sku_audit --negocio 1 --punto 5
Se autentica con usuario normal y consulta SOLO ese negocio y punto de venta.
"""
from __future__ import annotations

import argparse
from getpass import getpass
import os
from pathlib import Path

from dotenv import load_dotenv
import pandas as pd

from .sku_recipes import build_sku_daily_series
from .supabase_repository import SupabaseConfig, SupabaseReadRepository


def inspect_catalog(
    rows: pd.DataFrame, products: list[dict], ingredients: list[dict]
) -> dict[str, object]:
    observed = {int(id) for id in rows.columns}
    product_map = {int(p["id"]): p for p in products}
    ingr_ids = {int(i["id"]) for i in ingredients}
    unknown = sorted(observed - set(product_map))
    without_recipes = sorted(id for id in observed if id in product_map
                             and not product_map[id].get("receta")
                             and not product_map[id].get("sabores"))
    configurable = sorted(id for id in observed if id in product_map
                          and product_map[id].get("sabores"))
    missing_ingredients = sorted({
        int(part["insumoId"])
        for p in products
        for part in (p.get("receta") or [])
        if isinstance(part, dict) and "insumoId" in part
        and int(part["insumoId"]) not in ingr_ids
    })
    return {
        "product_count": len(products),
        "ingredient_count": len(ingredients),
        "recorded_skus": len(observed),
        "skus_not_in_catalog": unknown,
        "skus_without_recipe": without_recipes,
        "configurable_skus_needing_flavor_mix": configurable,
        "missing_ingredient_ids": missing_ingredients,
        "observed_days": int(rows.notna().any(axis=1).sum()),
        "calendar_days": len(rows),
    }


def main() -> None:
    p = argparse.ArgumentParser(description="Auditoría SKU/recetas sin escrituras")
    p.add_argument("--negocio", type=int, required=True)
    p.add_argument("--punto", type=int, required=True)
    p.add_argument("--dias", type=int, default=180)
    args = p.parse_args()
    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    config = SupabaseConfig(os.environ["SUPABASE_URL"],
                            os.environ["SUPABASE_PUBLISHABLE_KEY"])
    email = os.getenv("VENDIMAX_EMAIL") or input("Correo usuario normal: ").strip()
    password = getpass("Contraseña (no se guarda): ")
    repo = SupabaseReadRepository.sign_in(config, email, password)
    del password
    try:
        context = repo.context(args.negocio, args.punto, target="unidades")
        orders = repo.orders(context, days=args.dias)
        products = repo.products(context)
        ingredients = repo.ingredients(context)
        daily = build_sku_daily_series(orders, context)
    finally:
        repo.close()
    stats = inspect_catalog(daily, products, ingredients)
    print("AUDITORÍA SKU: solo lectura / sin pronósticos ni órdenes")
    print("Negocio:",context.negocio_id," · sucursal:",context.punto_id,
          " · zona:",context.timezone_name)
    for k,v in stats.items():
        print(f"{k}: {v}")
    if not daily.empty:
        total = daily.sum(axis=0).sort_values(ascending=False)
        print("Unidades principales más vendidas en los días registrados:")
        print(total.head(10).to_string())
    if (stats["skus_not_in_catalog"] or stats["skus_without_recipe"]
            or stats["configurable_skus_needing_flavor_mix"]
            or stats["missing_ingredient_ids"]):
        print(
            "Hay pendientes de catálogo/mezcla. NO generar compras basadas "
            "en este análisis hasta resolverlos."
        )
    print("Terminó sin modificar Supabase, Telegram o la app.")


if __name__ == "__main__":
    main()
