"""Auditoría SKU local sin Supabase."""
import unittest

import pandas as pd

from forecasting.sku_audit import inspect_catalog


class SkuAuditTests(unittest.TestCase):
    def test_identifies_missing_recipes_and_configurable_skus(self):
        days = pd.date_range("2026-11-01", periods=3, freq="D")
        rows = pd.DataFrame({
            30: [1.0, float("nan"), 2.0],
            12: [0.0, float("nan"), 1.0],
            17: [3.0, float("nan"), 0.0],
        }, index=days)
        catalog = [
            {"id":30,"receta":[],"sabores":{"max":4,"porciones":8,"opciones":[21,22]}},
            {"id":12,"receta":[{"insumoId":9,"cantidad":1}],"sabores":None},
        ]
        ingredients = [{"id":9,"unidad":"unidad"}]
        result = inspect_catalog(rows,catalog,ingredients)
        self.assertEqual(result["recorded_skus"],3)
        self.assertEqual(result["observed_days"],2)
        self.assertEqual(result["skus_not_in_catalog"],[17])
        self.assertEqual(result["configurable_skus_needing_flavor_mix"],[30])
        self.assertEqual(result["skus_without_recipe"],[])

    def test_missing_ingredient_catalog_is_reported(self):
        rows = pd.DataFrame({12:[2.0]}, index=pd.to_datetime(["2026-11-22"]))
        catalog = [{
            "id":12,"receta":[{"insumoId":99,"cantidad":5}],"sabores":None,
        }]
        result=inspect_catalog(rows,catalog,[{"id":9,"unidad":"g"}])
        self.assertEqual(result["missing_ingredient_ids"],[99])

    def test_sku_with_no_recipe_is_reported(self):
        rows = pd.DataFrame({12:[2.0]}, index=pd.to_datetime(["2026-11-22"]))
        catalog = [{"id":12,"receta":[],"sabores":None}]
        result=inspect_catalog(rows,catalog,[{"id":9,"unidad":"g"}])
        self.assertEqual(result["skus_without_recipe"],[12])


if __name__ == "__main__":
    unittest.main()
