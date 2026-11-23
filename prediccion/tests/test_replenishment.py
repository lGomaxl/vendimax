"""Tests offline del reabastecimiento experimental: sin llamadas a Supabase."""
import unittest

from forecasting.engine import TenantContext
from forecasting.replenishment import (
    IngredientDemand, StockPosition, review_replenishment,
)


class ReplenishmentTests(unittest.TestCase):
    def setUp(self):
        self.mx = TenantContext(12, 11, "MX", "America/Mexico_City")
        self.co = TenantContext(1, 5, "CO", "America/Bogota")

    def demand(self, context=None, source="sku_recipe", backtested=True, days=None):
        return IngredientDemand(
            context or self.mx, 8, "g",
            tuple(days if days is not None else [100.0] * 7),
            source=source, backtested=backtested,
        )

    def stock(self, context=None, **kwargs):
        config = dict(
            context=context or self.mx, ingredient_id=8,
            unit="g", on_hand=300.0, safety_stock=200.0,
            lead_time_days=2, coverage_days=3,
            purchase_multiple=100.0,
        )
        config.update(kwargs)
        return StockPosition(**config)

    def test_calculates_coverage_plus_safety_minus_stock(self):
        result = review_replenishment(self.demand(), self.stock())
        self.assertEqual(result.status, "revisar_con_dueno")
        self.assertEqual(result.expected_demand_during_coverage, 500)
        self.assertEqual(result.suggested_quantity, 400)
        self.assertEqual(result.availability_after_lead, 100)
        self.assertTrue(result.requires_owner_approval)

    def test_rounds_up_to_purchase_pack(self):
        result = review_replenishment(self.demand(days=[81.0]*7),
                                      self.stock(purchase_multiple=250))
        # 405 + 200 - 300 = 305 => 2 packs de 250
        self.assertEqual(result.suggested_quantity, 500)

    def test_pending_delivery_requires_confirmed_quantity(self):
        result = review_replenishment(self.demand(),
                                      self.stock(incoming_confirmed=200))
        self.assertEqual(result.suggested_quantity, 200)

    def test_committed_stock_reduces_available(self):
        result = review_replenishment(self.demand(),
                                      self.stock(committed_stock=250))
        self.assertEqual(result.suggested_quantity, 700)

    def test_unvalidated_model_has_no_buy_recommendation(self):
        result = review_replenishment(self.demand(backtested=False), self.stock())
        self.assertEqual(result.status, "sin_modelo_validado")
        self.assertIsNone(result.suggested_quantity)

    def test_aggregate_ticket_forecast_cannot_be_consumption(self):
        result = review_replenishment(self.demand(source="aggregate_tickets"),self.stock())
        self.assertEqual(result.status, "sin_modelo_validado")
        self.assertIsNone(result.expected_demand_during_coverage)

    def test_perishable_without_lot_information_blocks_purchase(self):
        result = review_replenishment(self.demand(),
                                      self.stock(perishable=True, shelf_life_days=3))
        self.assertEqual(result.status, "vida_util_sin_validar")
        self.assertIsNone(result.suggested_quantity)

    def test_short_horizon_blocks_purchase(self):
        result = review_replenishment(self.demand(days=[100,100]),
                                      self.stock())
        self.assertEqual(result.status, "sin_horizonte")
        self.assertIsNone(result.suggested_quantity)

    def test_cross_tenant_rejected(self):
        with self.assertRaises(PermissionError):
            review_replenishment(self.demand(self.co), self.stock())

    def test_wrong_unit_rejected(self):
        with self.assertRaises(ValueError):
            review_replenishment(self.demand(), self.stock(unit="ml"))

    def test_no_shortage_means_no_purchase(self):
        result = review_replenishment(self.demand(), self.stock(on_hand=1500))
        self.assertEqual(result.suggested_quantity, 0)


if __name__ == "__main__":
    unittest.main()
