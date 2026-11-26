"""Demanda por SKU y conversión segura a consumo futuro de ingredientes.

Paridad intencional con private.consumo de
app/supabase/migrations/20261112030000_sabores.sql:
receta propia × unidades + receta de cada sabor × porciones × unidades.

SOLO lectura/modelado local. No usa stock ni genera órdenes. Sin distribución
futura de sabores no se adivina qué ingredientes requiere una pizza familiar.
"""
from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
import json
from math import isfinite
from typing import Any, Mapping

import numpy as np
import pandas as pd

from .engine import NEGOCIOS_DEMO, TenantContext
from .replenishment import IngredientDemand


def _positive(value: Any, label: str, *, zero: bool = False) -> float:
    if isinstance(value, bool):
        raise ValueError(f"{label}: valor inválido")
    try:
        result = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label}: valor inválido") from exc
    if not isfinite(result) or (result < 0 if zero else result <= 0):
        raise ValueError(f"{label}: valor inválido")
    return result


def _identifier(value: Any, label: str) -> int:
    if isinstance(value, bool):
        raise ValueError(f"{label}: identificador inválido")
    try:
        n = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label}: identificador inválido") from exc
    if n <= 0 or str(value).strip() not in {str(n), f"{n}.0"}:
        raise ValueError(f"{label}: identificador inválido")
    return n


def build_sku_daily_series(
    orders: list[dict[str, Any]] | pd.DataFrame,
    context: TenantContext,
) -> pd.DataFrame:
    """Ventas registradas por producto, día operativo local y sucursal.

    Si hubo tickets en un día registrado pero ninguno de cierto SKU, su demanda
    de SKU es 0. Días sin tickets (apertura desconocida) quedan NaN.
    Los sabores NO se suman como unidades vendidas adicionales.
    """
    raw = pd.DataFrame(orders).copy()
    if raw.empty:
        return pd.DataFrame()
    required = {"negocio_id", "punto_id", "fecha", "estado", "items"}
    if not required.issubset(raw):
        raise ValueError(f"Campos de pedido faltantes: {sorted(required - set(raw))}")
    if raw["negocio_id"].isna().any() or not raw["negocio_id"].eq(context.negocio_id).all():
        raise PermissionError("Pedidos de otro negocio en la extracción")
    raw = raw[raw["punto_id"].eq(context.punto_id)].copy()
    if raw.empty:
        return pd.DataFrame()
    if "id" in raw and raw["id"].duplicated().any():
        raise ValueError("Pedidos duplicados")
    raw = raw[raw["estado"] != "anulado"].copy()
    if raw.empty:
        return pd.DataFrame()
    origins = raw["origen"] if "origen" in raw else pd.Series(None, index=raw.index)
    origins = origins.fillna("vendimax").astype(str).str.lower().str.strip().replace("", "vendimax")
    permitidas = {"cargada", "tiendana", "vendimax"}
    if context.negocio_id in NEGOCIOS_DEMO:
        permitidas.add("demo")  # empresa de prueba, ver engine.NEGOCIOS_DEMO
    if not set(origins).issubset(permitidas):
        raise ValueError("Origen no verificado; no usar en predicción SKU")
    utc = pd.to_datetime(raw["fecha"], utc=True, errors="coerce", format="mixed")
    if utc.isna().any():
        raise ValueError("Timestamp UTC inválido")
    local = utc.dt.tz_convert(context.timezone_name).dt.tz_localize(None)
    raw["operating_day"] = (local - pd.Timedelta(hours=context.cutoff_hour)).dt.normalize()
    values: list[tuple[pd.Timestamp, int, float]] = []
    active = set()
    for _, order in raw.iterrows():
        day = order["operating_day"]
        active.add(day)
        items = order["items"]
        if not isinstance(items, list) or not items:
            raise ValueError("Ticket sin artículos válidos para construir demanda SKU")
        for item in items:
            if not isinstance(item, dict):
                raise ValueError("Artículo inválido")
            sku = _identifier(item.get("productoId"), "productoId")
            qty = _positive(item.get("cantidad"), "cantidad")
            values.append((day, sku, qty))
    observed = pd.DataFrame(values, columns=["day", "sku", "qty"])
    pivot = observed.pivot_table(index="day", columns="sku", values="qty",
                                 aggfunc="sum", fill_value=0)
    pivot = pivot.reindex(sorted(active), fill_value=0).sort_index()
    pivot = pivot.reindex(pd.date_range(pivot.index.min(), pivot.index.max(), freq="D"))
    pivot.index.name = "dia_operativo"
    pivot.columns.name = "producto_id"
    return pivot.sort_index(axis=1).astype(float)


@dataclass(frozen=True)
class SkuDemand:
    context: TenantContext
    product_id: int
    daily_units: tuple[float, ...]
    validated: bool = False
    # Contrato EXPLÍCITO de mezcla futura: (producto sabor, porciones por unidad).
    # No se infiere un mix histórico como una certeza para compras.
    flavor_portions: tuple[tuple[int, float], ...] | None = None

    def __post_init__(self) -> None:
        if self.product_id <= 0 or not self.daily_units:
            raise ValueError("SKU o horizonte vacío")
        for x in self.daily_units:
            _positive(x, "demanda SKU", zero=True)
        if self.flavor_portions is not None:
            if not self.flavor_portions:
                raise ValueError("Mezcla de sabores vacía")
            keys = [x[0] for x in self.flavor_portions]
            if len(set(keys)) != len(keys):
                raise ValueError("Sabores duplicados")
            for product, portions in self.flavor_portions:
                _identifier(product, "sabor")
                _positive(portions, "porciones")


@dataclass(frozen=True)
class RecipeExpansion:
    context: TenantContext
    ingredients: tuple[IngredientDemand, ...]
    catalog_fingerprint: str
    source: str
    validated: bool


def expand_sku_forecasts(
    forecasts: list[SkuDemand],
    catalog: list[dict[str, Any]],
    ingredient_units: Mapping[int, str],
) -> RecipeExpansion:
    """Exigir recetas de todos los productos; fallar cerrado si falta un insumo.

    El catálogo debe ser un snapshot del mismo negocio. Actualizar una receta
    cambia la interpretación del consumo FUTURO, no el stock ya descontado.
    """
    if not forecasts:
        raise ValueError("Sin pronósticos por producto")
    context = forecasts[0].context
    if any(f.context != context for f in forecasts):
        raise PermissionError("SKU de diferentes negocios o sucursales")
    if len({f.product_id for f in forecasts}) != len(forecasts):
        raise ValueError("SKU duplicado")
    n_days = len(forecasts[0].daily_units)
    if any(len(f.daily_units) != n_days for f in forecasts):
        raise ValueError("Horizontes SKU diferentes")
    if not catalog or not ingredient_units:
        raise ValueError("Catálogo de productos o insumos vacío")
    recipes: dict[int, dict[str, Any]] = {}
    units = {int(k): v for k,v in ingredient_units.items()}
    if any(k <= 0 or v not in ("g", "ml", "unidad") for k, v in units.items()):
        raise ValueError("Unidades de insumo inválidas")
    for product in catalog:
        if not isinstance(product, dict) or product.get("negocio_id") != context.negocio_id:
            raise PermissionError("Catálogo contiene productos de otro negocio")
        pid = _identifier(product.get("id"), "producto")
        if pid in recipes:
            raise ValueError("Producto duplicado en catálogo")
        recipe = product.get("receta")
        if not isinstance(recipe, list):
            raise ValueError("Receta inválida")
        per_unit: dict[int, float] = {}
        for part in recipe:
            if not isinstance(part, dict):
                raise ValueError("Ingrediente de receta inválido")
            iid = _identifier(part.get("insumoId"), "insumo")
            qty = _positive(part.get("cantidad"), "cantidad de receta")
            if iid not in units:
                raise ValueError(f"Unidad o insumo {iid} ausente del catálogo")
            per_unit[iid] = per_unit.get(iid, 0) + qty
        settings = product.get("sabores")
        if settings is not None and (
            not isinstance(settings, dict) or not isinstance(settings.get("opciones"), list)
            or not settings.get("opciones")
        ):
            raise ValueError("Configuración de sabores inválida")
        recipes[pid] = {"recipe": per_unit, "flavors": settings}
    totals: dict[int, list[float]] = {}
    for demand in forecasts:
        if demand.product_id not in recipes:
            raise ValueError(f"SKU {demand.product_id} ausente del catálogo")
        product = recipes[demand.product_id]
        flavors = product["flavors"]
        if flavors is not None:
            # Nunca extrapolar qué sabor se venderá mañana sin una hipótesis explícita.
            mix = demand.flavor_portions
            if mix is None:
                raise ValueError(
                    f"SKU configurable {demand.product_id}: falta mezcla futura validada"
                )
            if len(mix) > int(flavors.get("max", 0)):
                raise ValueError("Número de sabores excede el máximo")
            allowed = {_identifier(x, "sabor permitido") for x in flavors["opciones"]}
            if any(sid not in allowed for sid, _ in mix):
                raise ValueError("Sabor ajeno a las opciones autorizadas")
            total = _positive(flavors.get("porciones"), "porciones del producto")
            if abs(sum(p for _, p in mix) - total) > 1e-5:
                raise ValueError("Porciones de sabores no coinciden con el producto")
        elif demand.flavor_portions is not None:
            raise ValueError("Producto sin sabores tiene mezcla declarada")
        if not product["recipe"] and flavors is None and any(x > 0 for x in demand.daily_units):
            raise ValueError("SKU sin receta no permite estimar consumo")
        uses: dict[int, float] = dict(product["recipe"])
        if flavors is not None:
            for flavor_id, portions in demand.flavor_portions or ():
                flavor = recipes.get(flavor_id)
                if flavor is None or flavor["flavors"] is not None:
                    raise ValueError("Sabor no existe, pertenece a otra empresa o es configurable")
                if not flavor["recipe"]:
                    raise ValueError("Sabor sin receta")
                for iid, qty in flavor["recipe"].items():
                    uses[iid] = uses.get(iid, 0) + qty * portions
        for iid, qty in uses.items():
            amounts = totals.setdefault(iid, [0.0] * n_days)
            for day, sold in enumerate(demand.daily_units):
                amounts[day] += sold * qty
    if not totals:
        raise ValueError("No hay recetas que permitan estimar insumos")
    trusted = all(f.validated for f in forecasts)
    ingredients = tuple(IngredientDemand(
        context=context, ingredient_id=iid, unit=units[iid],
        daily_expected=tuple(amounts),
        source="sku_recipe", backtested=trusted,
    ) for iid, amounts in sorted(totals.items()))
    snapshot = {"products": sorted(catalog, key=lambda x:x["id"]),
                "units": sorted(units.items())}
    fingerprint = sha256(json.dumps(snapshot, sort_keys=True, separators=(",",":"),
                                    ensure_ascii=False).encode()).hexdigest()
    return RecipeExpansion(context, ingredients, fingerprint,
                           "sku_recipe", trusted)


__all__ = [
    "SkuDemand", "RecipeExpansion", "build_sku_daily_series", "expand_sku_forecasts",
]
