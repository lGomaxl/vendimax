"""SKU → recetas → insumos: paridad con private.consumo del MVP, sin BD."""
import unittest

import numpy as np
import pandas as pd

from forecasting.engine import TenantContext
from forecasting.sku_recipes import (
    SkuDemand, build_sku_daily_series, expand_sku_forecasts,
)
from forecasting.replenishment import StockPosition, review_replenishment


class SkuRecipeTests(unittest.TestCase):
    def setUp(self):
        self.ctx = TenantContext(12, 11, "MX", "America/Mexico_City")
        self.other = TenantContext(1, 5, "CO", "America/Bogota")
        self.catalog = [
            {
                "id": 30, "negocio_id": 12, "nombre": "Pizza familiar",
                "receta": [{"insumoId": 4, "cantidad": 10}],
                "sabores": {"max": 4, "porciones": 8, "opciones": [21, 22]},
            },
            {
                "id": 21, "negocio_id": 12, "nombre": "Sabor champiñones",
                "receta": [{"insumoId": 4, "cantidad": 30}],
                "sabores": None,
            },
            {
                "id": 22, "negocio_id": 12, "nombre": "Sabor jamón",
                "receta": [{"insumoId": 4, "cantidad": 50}],
                "sabores": None,
            },
            {
                "id": 12, "negocio_id": 12, "nombre": "Agua embotellada",
                "receta": [{"insumoId": 9, "cantidad": 1}],
                "sabores": None,
            },
        ]
        self.units = {4: "g", 9: "unidad"}

    def family(self, *, validated=True, mix=((21, 4.0), (22, 4.0))):
        return SkuDemand(
            self.ctx, 30, (2.0, 1.0, 0.0, 3.0, 1.0, 2.0, 1.0),
            validated=validated, flavor_portions=mix,
        )

    def test_family_pizza_recipe_parity_with_private_consumo(self):
        r = expand_sku_forecasts([self.family()], self.catalog, self.units)
        self.assertEqual(r.source, "sku_recipe")
        self.assertTrue(r.validated)
        self.assertEqual(len(r.ingredients), 1)
        ing = r.ingredients[0]
        # Receta propia: 10 g + champiñones 30*4 + jamón 50*4 = 330 g/pizza.
        self.assertEqual(ing.daily_expected[0], 660)
        self.assertEqual(ing.daily_expected[1], 330)
        self.assertEqual(ing.daily_expected[2], 0)
        self.assertEqual(len(r.catalog_fingerprint), 64)

    def test_multiple_products_aggregate_same_ingredient_and_units(self):
        other = SkuDemand(self.ctx, 12, (1, 2, 3, 4, 0, 0, 0), validated=True)
        r = expand_sku_forecasts([self.family(), other], self.catalog, self.units)
        self.assertEqual([(i.ingredient_id, i.unit) for i in r.ingredients],
                         [(4, "g"), (9, "unidad")])
        self.assertEqual(r.ingredients[1].daily_expected[:3], (1, 2, 3))

    def test_replenishment_only_accepts_validated_sku_recipe_demand(self):
        ingredients = expand_sku_forecasts([self.family()], self.catalog, self.units).ingredients
        position = StockPosition(
            context=self.ctx, ingredient_id=4, unit="g",
            on_hand=900, safety_stock=100, lead_time_days=2,
            coverage_days=3, purchase_multiple=100,
        )
        review = review_replenishment(ingredients[0], position)
        self.assertEqual(review.status, "revisar_con_dueno")
        self.assertTrue(review.requires_owner_approval)
        self.assertGreater(review.suggested_quantity, 0)

    def test_unvalidated_sku_demand_blocks_buy_recommendations(self):
        r = expand_sku_forecasts([self.family(validated=False)], self.catalog, self.units)
        self.assertFalse(r.validated)
        result = review_replenishment(
            r.ingredients[0],
            StockPosition(context=self.ctx, ingredient_id=4, unit="g",
                          on_hand=100, safety_stock=100, lead_time_days=1,
                          coverage_days=3),
        )
        self.assertEqual(result.status, "sin_modelo_validado")
        self.assertIsNone(result.suggested_quantity)

    def test_configurable_pizza_no_future_mix_is_not_guessed(self):
        with self.assertRaisesRegex(ValueError, "falta mezcla"):
            expand_sku_forecasts([self.family(mix=None)], self.catalog, self.units)

    def test_wrong_total_portions_blocked(self):
        with self.assertRaisesRegex(ValueError, "Porciones"):
            expand_sku_forecasts([self.family(mix=((21, 3), (22, 3)))],
                                 self.catalog, self.units)

    def test_flavor_not_in_parent_options_blocked(self):
        with self.assertRaisesRegex(ValueError, "Sabor ajeno"):
            expand_sku_forecasts([self.family(mix=((21, 4), (99, 4)))],
                                 self.catalog, self.units)

    def test_missing_catalog_recipe_blocked(self):
        with self.assertRaisesRegex(ValueError, "SKU sin receta"):
            cat = [{
                "id": 12, "negocio_id": 12, "receta": [], "sabores": None,
            }]
            expand_sku_forecasts(
                [SkuDemand(self.ctx, 12, (1, 1), validated=True)],
                cat, self.units)

    def test_cross_business_product_catalog_fails_closed(self):
        catalog = [dict(x) for x in self.catalog]
        catalog[2]["negocio_id"] = 1
        with self.assertRaises(PermissionError):
            expand_sku_forecasts([self.family()], catalog, self.units)

    def test_cross_business_sku_fails_closed(self):
        other = SkuDemand(self.other, 12, (1.0,) * 7, validated=True)
        with self.assertRaises(PermissionError):
            expand_sku_forecasts([self.family(), other], self.catalog, self.units)

    def test_duplicate_sku_or_mixed_horizons_fail(self):
        with self.assertRaisesRegex(ValueError, "SKU duplicado"):
            expand_sku_forecasts([self.family(), self.family()], self.catalog, self.units)
        with self.assertRaisesRegex(ValueError, "Horizontes SKU"):
            expand_sku_forecasts([self.family(),
                SkuDemand(self.ctx,12,(1.0,2.0),validated=True)],self.catalog,self.units)

    def test_sku_operational_day_and_no_double_count_of_flavor(self):
        rows = [{
            "id": 1, "negocio_id": 12, "punto_id": 11,
            "fecha": "2026-11-20T07:20:00Z", "estado": "entregado",
            "origen": "cargada",
            "items": [{"productoId": 30, "cantidad": 2, "sabores": [
                {"productoId": 21, "porciones": 4},
                {"productoId": 22, "porciones": 4},
            ]}],
        }, {
            "id": 2, "negocio_id": 12, "punto_id": 11,
            "fecha": "2026-11-22T19:00:00Z", "estado": "entregado",
            "origen": None,
            "items": [{"productoId": 12, "cantidad": 1}],
        }]
        series = build_sku_daily_series(rows, self.ctx)
        self.assertEqual(series.loc["2026-11-19", 30], 2.0)
        self.assertEqual(series.loc["2026-11-22", 30], 0.0)
        self.assertEqual(series.loc["2026-11-22", 12], 1.0)
        self.assertTrue(np.isnan(series.loc["2026-11-20", 30]))
        self.assertNotIn(21, series.columns)
        self.assertNotIn(22, series.columns)

    def test_unknown_or_legacy_origin_is_blocked(self):
        rows = [{
            "negocio_id": 12, "punto_id": 11, "fecha": "2026-11-20T10:00:00Z",
            "estado": "entregado", "origen": "estimado",
            "items": [{"productoId": 30, "cantidad": 1}],
        }]
        with self.assertRaisesRegex(ValueError, "Origen no verificado"):
            build_sku_daily_series(rows, self.ctx)

    def test_sku_history_rejects_other_tenant(self):
        rows = [{
            "negocio_id": 1, "punto_id": 5, "fecha": "2026-11-20T10:00:00Z",
            "estado": "entregado", "origen": "cargada",
            "items": [{"productoId": 30, "cantidad": 1}],
        }]
        with self.assertRaises(PermissionError):
            build_sku_daily_series(rows, self.ctx)


if __name__ == "__main__":
    unittest.main()
