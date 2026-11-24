import unittest
import pandas as pd
from forecasting.engine import TenantContext
from forecasting.pilot import build_pilot_report


class PilotTests(unittest.TestCase):
    def setUp(self):
        self.ctx = TenantContext(1, 5, "CO", "America/Bogota")
        self.now = pd.Timestamp("2026-11-23T18:00:00Z")
        self.products = [
            {"id": 11, "negocio_id": 1, "nombre": "Familiar", "receta": [],
             "sabores": {"max": 2, "porciones": 8, "opciones": [21,22,23]}, "activo": True},
            *[{"id": i, "negocio_id": 1, "nombre": f"Sabor {i}",
               "receta": [{"insumoId": 4, "cantidad": 10}], "sabores": None,
               "activo": True} for i in (21,22,23)],
        ]
        self.ingredients = [{"id":4,"negocio_id":1,"nombre":"Queso","unidad":"g",
                             "stock_minimo":20,"dias_entrega":2,"vida_util_dias":3}]
        self.stock = [{"insumo_id":4,"negocio_id":1,"punto_id":5,"cantidad":50}]
        self.orders = [
            {"id":i,"negocio_id":1,"punto_id":5,"fecha":f"2026-11-{d:02d}T20:00:00Z",
             "estado":"entregado","origen":"cargada","total":100,
             "items":[{"productoId":11,"cantidad":2,"sabores":[
                 {"productoId":a,"porciones":4},{"productoId":b,"porciones":4}]}]}
            for i,(d,a,b) in enumerate([(17,21,22),(19,22,23),(22,21,23)],1)
        ]

    def build(self, orders=None, **kwargs):
        return build_pilot_report(self.ctx, self.orders if orders is None else orders,
            self.products, self.ingredients, self.stock, now=self.now,
            project_host="test.supabase.co", include_prophet=False, **kwargs)

    def test_recent_sku_and_recipe_scenario(self):
        r = self.build()
        self.assertEqual(r["tickets"]["status"], "estimacion_preliminar")
        self.assertEqual(r["skus"][0]["values"][0]["expected"], 2)
        # Three distinct flavors across combinations; none violates max=2 per pizza.
        self.assertEqual(r["ingredients"][0]["daily"], 160)
        self.assertEqual(r["ingredients"][0]["gap"], 770)
        self.assertEqual(r["historical_sample_days"], 3)

    def test_stale_data_never_operational(self):
        orders = [dict(o, fecha=o["fecha"].replace("2026-11", "2026-10")) for o in self.orders]
        r = self.build(orders)
        self.assertEqual(r["tickets"]["values"], [])
        self.assertEqual(r["skus"][0]["values"], [])
        self.assertEqual(r["ingredients"][0]["daily"], 160)

    def test_one_day_no_ingredient_projection(self):
        r = self.build(self.orders[:1])
        self.assertEqual(r["tickets"]["values"], [])
        self.assertEqual(r["ingredients"], [])
        self.assertEqual(r["historical_sample_days"], 1)

    def test_incomplete_day_is_excluded(self):
        o = dict(self.orders[0],id=9,fecha="2026-11-23T15:00:00Z")
        self.assertEqual(self.build(self.orders+[o])["observed_days"],3)

    def test_missing_flavors_fail_closed(self):
        rows = list(self.orders)
        rows[0] = dict(rows[0],items=[{"productoId":11,"cantidad":2}])
        r = self.build(rows)
        self.assertEqual(r["ingredients"], [])
        self.assertIn("bloqueado", r["scenario_status"])

    def test_cross_tenant_and_branch_are_rejected(self):
        for row in (dict(self.orders[0],negocio_id=12),dict(self.orders[0],punto_id=1)):
            with self.assertRaises(PermissionError):
                self.build([row])
        self.stock[0]["punto_id"] = 1
        with self.assertRaises(PermissionError):
            self.build()

    def test_empty_history(self):
        r = self.build([])
        self.assertEqual(r["skus"], [])
        self.assertEqual(r["ingredients"], [])
        self.assertIsNone(r["historical_orders_daily"])


if __name__ == "__main__":
    unittest.main()
