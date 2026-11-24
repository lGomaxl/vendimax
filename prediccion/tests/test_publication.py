"""Contrato de publicación sin escritor: pruebas unitarias offline."""
import unittest

import numpy as np
import pandas as pd

from forecasting import ForecastingEngine, TenantContext
from forecasting.publication import prepare_forecast_payload


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.ctx = TenantContext(12, 11, "MX", "America/Mexico_City")
        self.dates = pd.date_range("2026-11-01", "2026-11-23")
        self.series = pd.Series(np.nan, index=self.dates)
        self.series.loc[pd.to_datetime([
            "2026-11-17", "2026-11-19", "2026-11-22",
        ])] = [10, 11, 12]
        self.engine = ForecastingEngine()

    def test_payload_is_stable_for_identical_forecast_values(self):
        evaluation = self.engine.evaluate(self.series, self.ctx, include_prophet=False)
        first = self.engine.forecast(self.series, self.ctx, evaluation=evaluation, as_of="2026-11-23")
        second = self.engine.forecast(self.series, self.ctx, evaluation=evaluation, as_of="2026-11-23")
        r1, v1 = prepare_forecast_payload(first, evaluation)
        r2, v2 = prepare_forecast_payload(second, evaluation)
        self.assertEqual(r1["run_key"], r2["run_key"])
        self.assertEqual(v1, v2)
        self.assertEqual(r1["negocio_id"], 12)
        self.assertEqual(r1["punto_id"], 11)
        self.assertEqual(r1["dias_muestra"], 3)
        self.assertEqual(r1["estado"], "estimacion_preliminar")
        self.assertEqual(v1[0]["dia"], "2026-11-24")
        self.assertIsNone(v1[0]["minimo"])

    def test_research_result_never_publishable(self):
        evaluation = self.engine.evaluate(self.series, self.ctx, include_prophet=False)
        result = self.engine.forecast(
            self.series, self.ctx, evaluation=evaluation,
            as_of="2026-12-15", research=True,
        )
        with self.assertRaisesRegex(ValueError, "investigación"):
            prepare_forecast_payload(result, evaluation)

    def test_rejects_evaluation_from_another_tenant(self):
        evaluation = self.engine.evaluate(self.series, self.ctx, include_prophet=False)
        result = self.engine.forecast(self.series, self.ctx, evaluation=evaluation, as_of="2026-11-23")
        other_ctx = TenantContext(1, 5, "CO", "America/Bogota")
        other_eval = self.engine.evaluate(self.series, other_ctx, include_prophet=False)
        with self.assertRaises(ValueError):
            prepare_forecast_payload(result, other_eval)

    def test_invalid_negative_forecast_not_publishable(self):
        evaluation = self.engine.evaluate(self.series, self.ctx, include_prophet=False)
        result = self.engine.forecast(self.series, self.ctx, evaluation=evaluation, as_of="2026-11-23")
        result.forecast.loc[0, "yhat"] = -3
        with self.assertRaises(ValueError):
            prepare_forecast_payload(result, evaluation)

    def test_old_last_sale_cannot_publish(self):
        evaluation = self.engine.evaluate(self.series, self.ctx, include_prophet=False)
        result = self.engine.forecast(self.series, self.ctx, evaluation=evaluation, as_of="2026-11-23")
        result.last_observed_day = pd.Timestamp("2026-11-01")
        with self.assertRaisesRegex(ValueError, "obsoleta"):
            prepare_forecast_payload(result, evaluation)

    def test_gap_in_horizon_cannot_publish(self):
        evaluation = self.engine.evaluate(self.series, self.ctx, include_prophet=False)
        result = self.engine.forecast(self.series, self.ctx, evaluation=evaluation, as_of="2026-11-23")
        result.forecast = result.forecast.drop(index=1)
        with self.assertRaisesRegex(ValueError, "consecutivo"):
            prepare_forecast_payload(result, evaluation)

    def test_half_interval_cannot_publish(self):
        evaluation = self.engine.evaluate(self.series, self.ctx, include_prophet=False)
        result = self.engine.forecast(self.series, self.ctx, evaluation=evaluation, as_of="2026-11-23")
        result.forecast.loc[0, "yhat_lower"] = 0
        with self.assertRaisesRegex(ValueError, "incompletos"):
            prepare_forecast_payload(result, evaluation)

    def test_blocked_series_cannot_publish(self):
        sparse = pd.Series(np.nan, index=self.dates)
        sparse.loc[pd.Timestamp("2026-11-22")] = 1
        evaluation = self.engine.evaluate(sparse, self.ctx, include_prophet=False)
        result = self.engine.forecast(sparse, self.ctx, evaluation=evaluation, as_of="2026-11-23")
        with self.assertRaises(ValueError):
            prepare_forecast_payload(result, evaluation)


if __name__ == "__main__":
    unittest.main()
