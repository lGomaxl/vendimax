"""Cálculo exploratorio de reabastecimiento; no reemplaza plan_compras.

Necesita pronóstico diario de CONSUMO DE INSUMO derivado de SKU + recetas.
No convierte tickets agregados en gramos. Ninguna salida autoriza compras,
descuentos, notificaciones o modificaciones a stock en producción.
"""
from __future__ import annotations

from dataclasses import dataclass
from math import ceil, isfinite

from .engine import TenantContext


@dataclass(frozen=True)
class IngredientDemand:
    context: TenantContext
    ingredient_id: int
    unit: str
    daily_expected: tuple[float, ...]
    source: str  # 'sku_recipe' o 'aggregate_tickets' no permitido para compras
    backtested: bool = False

    def __post_init__(self) -> None:
        if self.ingredient_id <= 0 or self.unit not in ("g", "ml", "unidad"):
            raise ValueError("Insumo o unidad inválida")
        if not self.daily_expected or any(
            not isfinite(v) or v < 0 for v in self.daily_expected
        ):
            raise ValueError("Consumo futuro negativo, infinito o vacío")


@dataclass(frozen=True)
class StockPosition:
    context: TenantContext
    ingredient_id: int
    unit: str
    on_hand: float
    safety_stock: float
    lead_time_days: int
    coverage_days: int
    incoming_confirmed: float = 0.0
    committed_stock: float = 0.0
    purchase_multiple: float = 1.0
    perishable: bool = False
    shelf_life_days: int | None = None

    def __post_init__(self) -> None:
        if self.ingredient_id <= 0 or self.unit not in ("g","ml","unidad"):
            raise ValueError("Posición de stock inválida")
        if (self.lead_time_days < 0 or self.coverage_days < 1
                or self.lead_time_days > 60 or self.coverage_days > 30):
            raise ValueError("Lead time o cobertura fuera de límites")
        if self.shelf_life_days is not None and self.shelf_life_days < 1:
            raise ValueError("Vida útil inválida")
        for v in (self.on_hand, self.safety_stock, self.incoming_confirmed,
                  self.committed_stock, self.purchase_multiple):
            if not isfinite(v) or v < 0:
                raise ValueError("Stock, pedidos o presentación no pueden ser negativos")
        if self.purchase_multiple <= 0:
            raise ValueError("La presentación de compra debe ser positiva")


@dataclass(frozen=True)
class ReplenishmentReview:
    context: TenantContext
    ingredient_id: int
    unit: str
    status: str
    expected_demand_during_coverage: float | None
    suggested_quantity: float | None
    availability_after_lead: float | None
    reason: str
    requires_owner_approval: bool = True


def review_replenishment(
    demand: IngredientDemand, stock: StockPosition
) -> ReplenishmentReview:
    """Plan exploratorio por insumo. Nunca ejecuta una orden de compra."""
    if demand.context != stock.context:
        raise PermissionError("Consumo y stock corresponden a otra sucursal/negocio")
    if demand.ingredient_id != stock.ingredient_id or demand.unit != stock.unit:
        raise ValueError("Identidad o unidad de insumo incompatible")
    horizon = stock.lead_time_days + stock.coverage_days
    if len(demand.daily_expected) < horizon:
        return ReplenishmentReview(
            demand.context,demand.ingredient_id,demand.unit,
            "sin_horizonte",None,None,None,
            "Pronóstico más corto que la cobertura requerida")
    if demand.source != "sku_recipe" or not demand.backtested:
        return ReplenishmentReview(
            demand.context,demand.ingredient_id,demand.unit,
            "sin_modelo_validado",None,None,None,
            "Los tickets agregados o un promedio preliminar no justifican comprar insumos")
    if stock.perishable and (
        stock.shelf_life_days is None or stock.shelf_life_days < horizon
    ):
        return ReplenishmentReview(
            demand.context,demand.ingredient_id,demand.unit,
            "vida_util_sin_validar",None,None,None,
            "Perecedero: revisar lotes y vencimientos antes de recomendar compra")
    needed = sum(demand.daily_expected[:horizon])
    until_delivery = sum(demand.daily_expected[:stock.lead_time_days])
    available_now = max(0.0, stock.on_hand - stock.committed_stock)
    effective = available_now + stock.incoming_confirmed
    shortage = max(0.0, needed + stock.safety_stock - effective)
    quantity = ceil((shortage - 1e-9) / stock.purchase_multiple) * stock.purchase_multiple
    return ReplenishmentReview(
        demand.context,demand.ingredient_id,demand.unit,
        "revisar_con_dueno",
        round(needed,3),round(max(0.0,quantity),3),
        round(effective - until_delivery,3),
        "Cálculo de cobertura + seguridad - stock disponible - entradas confirmadas; "
        "es una propuesta revisable, no una compra automática ni riesgo calibrado")


__all__ = [
    "IngredientDemand", "StockPosition", "ReplenishmentReview", "review_replenishment",
]
