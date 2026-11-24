"""Pruebas locales sin Supabase ni internet. Ejecutar desde prediccion/:

python -m unittest discover -s tests -p 'test_forecasting_engine.py' -v
"""
import importlib.util
import unittest

import numpy as np
import pandas as pd

from forecasting import (
    ForecastingEngine,
    ForecastPolicy,
    TenantContext,
    build_daily_series,
)


class ForecastEngineTests(unittest.TestCase):
    def setUp(self):
        self.mx = TenantContext(12, 11, "MX", "America/Mexico_City", "tickets", 6)
        self.co = TenantContext(1, 5, "CO", "America/Bogota", "tickets", 6)
        self.engine = ForecastingEngine()

    @staticmethod
    def orders(tid, pid, timestamp="2026-11-20T07:20:00+00:00", origin="cargada"):
        return [{
            "id": 901, "negocio_id": tid, "punto_id": pid, "fecha": timestamp,
            "estado": "entregado", "origen": origin, "total": 250,
            "items": [{"productoId": 30, "cantidad": 2, "sabores": [
                {"productoId": 21, "porciones": 4}, {"productoId": 22, "porciones": 4}
            ]}],
        }]

    def test_utc_to_mexico_operational_day_midnight(self):
        s = build_daily_series(self.orders(12, 11), self.mx)
        self.assertEqual(s.index[0], pd.Timestamp("2026-11-19"))
        self.assertEqual(s.iloc[0], 1)
        self.assertEqual(len(s), 1)

    def test_utc_to_bogota_uses_different_local_day(self):
        s = build_daily_series(self.orders(1, 5, "2026-11-20T10:00:00Z"), self.co)
        self.assertEqual(s.index[0], pd.Timestamp("2026-11-19"))
        self.assertEqual(s.iloc[0], 1)

    def test_manual_cargada_sale_is_included(self):
        s = build_daily_series(self.orders(12, 11, origin="cargada"), self.mx)
        self.assertEqual(s.sum(), 1)

    def test_legacy_estimado_source_is_quarantined(self):
        with self.assertRaisesRegex(ValueError, "Origen de pedido no verificado"):
            build_daily_series(self.orders(12, 11, origin="estimado"), self.mx)

    def test_unknown_order_source_is_quarantined(self):
        with self.assertRaisesRegex(ValueError, "Origen de pedido no verificado"):
            build_daily_series(self.orders(12, 11, origin="prueba-importada"), self.mx)

    def test_null_source_counts_as_vendimax(self):
        records = self.orders(12, 11, origin="cargada")
        records[0]["origen"] = None
        s = build_daily_series(records, self.mx)
        self.assertEqual(s.sum(), 1)

    def test_tiendana_source_is_included(self):
        s = build_daily_series(self.orders(12, 11, origin="tiendana"), self.mx)
        self.assertEqual(s.sum(), 1)

    def test_family_pizza_counts_one_unit_not_eight_slices(self):
        context = TenantContext(12, 11, "MX", "America/Mexico_City", "unidades")
        s = build_daily_series(self.orders(12, 11), context)
        self.assertEqual(s.iloc[0], 2)
        self.assertNotEqual(s.iloc[0], 16)

    def test_mixed_tenants_raise_instead_of_silent_combination(self):
        mixed = self.orders(12, 11) + self.orders(1, 5)
        with self.assertRaises(PermissionError):
            build_daily_series(mixed, self.mx)

    def test_same_business_separate_branch(self):
        orders = self.orders(12, 11)
        extra = dict(orders[0], id=902, punto_id=12)
        s = build_daily_series(orders + [extra], self.mx)
        self.assertEqual(s.sum(), 1)

    def test_missing_day_not_equal_to_zero_demand(self):
        old = self.orders(12, 11, "2026-11-19T20:00:00Z")
        new = self.orders(12, 11, "2026-11-21T20:00:00Z")
        new[0]["id"] = 902
        s = build_daily_series(old + new, self.mx)
        self.assertEqual(len(s), 3)
        self.assertTrue(np.isnan(s.iloc[1]))

    def test_duplicate_order_is_rejected(self):
        duplicated = self.orders(12, 11) * 2
        with self.assertRaises(ValueError):
            build_daily_series(duplicated, self.mx)

    def test_time_zone_index_must_be_local_day_label(self):
        s = pd.Series([1, 2], index=pd.date_range("2026-11-01", periods=2, tz="UTC"))
        with self.assertRaises(ValueError):
            self.engine.evaluate(s, self.mx, include_prophet=False)

    def test_evaluate_does_not_leak_test_future(self):
        dates = pd.date_range("2026-08-01", periods=40, freq="D")
        original = pd.Series([10.0] * 40, index=dates)
        altered = original.copy()
        altered.iloc[31:35] = 9999.0
        policy = ForecastPolicy(horizon=7, max_folds=2)
        engine = ForecastingEngine(policy)
        one = engine.evaluate(original, self.mx, include_prophet=False)
        two = engine.evaluate(altered, self.mx, include_prophet=False)
        base = one.predictions[(one.predictions["metodo"] == "media7")]
        mod = two.predictions[(two.predictions["metodo"] == "media7")]
        # Entrenamientos anteriores al último bloque no ven el pico del test.
        p1 = base[base["dia"].isin(dates[31:35])].set_index("dia")["predicho"]
        p2 = mod[mod["dia"].isin(dates[31:35])].set_index("dia")["predicho"]
        pd.testing.assert_series_equal(p1, p2)
        self.assertGreater(len(p1), 0)

    def test_evaluate_returns_metrics_by_method(self):
        dates = pd.date_range("2026-08-01", periods=49)
        s = pd.Series(np.arange(49) % 6 + 1.0, index=dates)
        result = self.engine.evaluate(s, self.mx, include_prophet=False)
        self.assertGreater(result.folds, 0)
        self.assertTrue({"media7", "ultimo", "media4_semanal"}.issubset(set(result.metrics["metodo"])))
        self.assertTrue((result.predictions["negocio_id"] == 12).all())
        self.assertTrue((result.predictions["punto_id"] == 11).all())

    def test_three_recent_days_return_preliminary_average_not_empty(self):
        dates = pd.date_range("2026-10-01", "2026-11-23")
        s = pd.Series(np.nan, index=dates)
        # Sucursal recién activa: solo 3 jornadas observadas, una venta por jornada.
        s.loc[pd.to_datetime(["2026-11-17", "2026-11-19", "2026-11-22"])] = [1, 2, 3]
        result = self.engine.forecast(s, self.co, as_of="2026-11-23")
        self.assertEqual(result.method, "media7")
        self.assertEqual(result.status, "estimacion_preliminar")
        self.assertEqual(result.baseline_sample_days, 3)
        self.assertEqual(result.baseline_window_days, 14)
        self.assertTrue(np.allclose(result.forecast["yhat"], 2.0))
        self.assertTrue(result.forecast["yhat_lower"].isna().all())
        self.assertIn("Muestra limitada", result.disclaimer)
        self.assertIn("Pedidos estimados", result.display_message)

    def test_prophet_cannot_override_a_three_day_preliminary_average(self):
        from unittest.mock import patch
        dates = pd.date_range("2026-10-01", "2026-11-23")
        s = pd.Series(np.nan, index=dates)
        s.loc[pd.to_datetime(["2026-11-17", "2026-11-19", "2026-11-22"])] = [2, 3, 4]
        with patch.object(self.engine, "_choose_method", return_value="prophet") as chooser:
            result = self.engine.forecast(s, self.mx, as_of="2026-11-23")
        chooser.assert_not_called()
        self.assertEqual(result.method, "media7")
        self.assertEqual(result.status, "estimacion_preliminar")

    def test_only_two_recent_days_do_not_emit_operational_average(self):
        dates = pd.date_range("2026-10-01", "2026-11-23")
        s = pd.Series(np.nan, index=dates)
        s.loc[pd.to_datetime(["2026-11-19", "2026-11-22"])] = [12, 15]
        result = self.engine.forecast(s, self.mx, as_of="2026-11-23")
        self.assertEqual(result.status, "solo_descriptivos")
        self.assertTrue(result.forecast.empty)

    def test_average_uses_latest_seven_recorded_days_not_missing_day_zeros(self):
        dates = pd.date_range("2026-11-01", "2026-11-23")
        s = pd.Series(np.nan, index=dates)
        last_seven = pd.to_datetime([
            "2026-11-11", "2026-11-13", "2026-11-15", "2026-11-17",
            "2026-11-19", "2026-11-21", "2026-11-23",
        ])
        s.loc[last_seven] = [6, 7, 8, 9, 10, 11, 12]
        # Old sales outside the 14-day window should not influence the estimate.
        s.loc[pd.Timestamp("2026-11-01")] = 900
        result = self.engine.forecast(s, self.mx, as_of="2026-11-23")
        self.assertEqual(result.baseline_sample_days, 7)
        self.assertEqual(result.method, "media7")
        self.assertEqual(result.status, "calculado_no_publicado")
        self.assertTrue(np.allclose(result.forecast["yhat"], 9.0))
        self.assertNotIn("Muestra limitada", result.disclaimer)

    def test_fewer_than_seven_recent_observations_do_not_reuse_old_peaks(self):
        dates = pd.date_range("2026-10-01", "2026-11-23")
        s = pd.Series(np.nan, index=dates)
        s.loc[pd.Timestamp("2026-10-20")] = 200
        s.loc[pd.to_datetime(["2026-11-14", "2026-11-18", "2026-11-22"])] = [1, 1, 1]
        result = self.engine.forecast(s, self.mx, as_of="2026-11-23")
        self.assertEqual(result.method, "media7")
        self.assertEqual(result.baseline_sample_days, 3)
        self.assertTrue(np.allclose(result.forecast["yhat"], 1.0))

    def test_mae_is_only_shown_with_sufficient_evaluation_folds(self):
        dates = pd.date_range("2026-09-01", periods=84)
        s = pd.Series(np.arange(84) % 5 + 3.0, index=dates)
        evaluation = self.engine.evaluate(s, self.mx, include_prophet=False)
        self.assertGreaterEqual(evaluation.folds, 3)
        result = self.engine.forecast(
            s, self.mx, evaluation=evaluation, as_of=str(dates[-1].date()))
        self.assertEqual(result.method, "media7")
        self.assertIsNotNone(result.historical_mae)
        self.assertGreaterEqual(result.historical_mae_folds, 3)
        self.assertIn("no constituye un intervalo garantizado", result.display_message)

    def test_preliminary_sample_suppresses_mae_even_if_old_folds_exist(self):
        dates = pd.date_range("2026-09-01", "2026-11-23")
        values = np.arange(len(dates)) % 5 + 4.0
        s = pd.Series(values, index=dates)
        # Historial suficiente para evaluaciones pasadas, pero poca actividad ahora.
        s.loc[pd.Timestamp("2026-11-10"):pd.Timestamp("2026-11-23")] = np.nan
        s.loc[pd.to_datetime(["2026-11-17", "2026-11-19", "2026-11-22"])] = [2, 3, 4]
        e = self.engine.evaluate(s, self.mx, include_prophet=False)
        # Simular un MAE de 4 bloques: no aplica a una media actual con N=3.
        e.metrics = pd.DataFrame([{"metodo": "media7", "mae": 2.0, "bloques": 4}])
        result = self.engine.forecast(s, self.mx, evaluation=e, as_of="2026-11-23")
        self.assertEqual(result.baseline_sample_days, 3)
        self.assertIsNone(result.historical_mae)
        self.assertNotIn("MAE histórico", result.display_message)

    def test_mae_not_claimed_from_single_backtest_block(self):
        dates = pd.date_range("2026-11-01", periods=28)
        s = pd.Series(np.arange(28) % 4 + 3.0, index=dates)
        evaluation = self.engine.evaluate(s, self.mx, include_prophet=False)
        result = self.engine.forecast(s, self.mx, evaluation=evaluation,
                                      as_of=str(dates[-1].date()))
        self.assertEqual(result.method, "media7")
        self.assertIsNone(result.historical_mae)
        self.assertNotIn("MAE histórico:", result.display_message)

    def test_prophet_without_sufficient_evidence_falls_back_to_average(self):
        dates = pd.date_range("2026-11-01", periods=35)
        s = pd.Series(np.arange(35) % 7 + 5.0, index=dates)
        evaluation = self.engine.evaluate(s, self.mx, include_prophet=False)
        result = self.engine.forecast(s, self.mx, evaluation=evaluation,
                                      as_of=str(dates[-1].date()))
        self.assertEqual(result.method, "media7")
        self.assertFalse(result.forecast.empty)

    def test_forecast_gates_stale_series(self):
        dates = pd.date_range("2026-09-01", periods=30)
        s = pd.Series(np.arange(30) % 5 + 5.0, index=dates)
        result = self.engine.forecast(s, self.mx, as_of="2026-11-23")
        self.assertEqual(result.status, "bloqueado_por_antiguedad")
        self.assertTrue(result.forecast.empty)

    def test_forecast_blocks_sparse_recent_data_even_if_last_sale_is_today(self):
        dates = pd.date_range("2026-10-01", periods=54)
        s = pd.Series(np.arange(54) % 6 + 3.0, index=dates)
        # Hay mucho historial antiguo, pero una sola fecha con venta reciente.
        s.loc[pd.Timestamp("2026-11-10"):pd.Timestamp("2026-11-22")] = np.nan
        r = self.engine.forecast(s, self.mx, as_of="2026-11-23")
        self.assertEqual(r.status, "bloqueado_por_cobertura")
        self.assertTrue(r.forecast.empty)

    def test_forecast_research_mode_explains_old_anchor(self):
        dates = pd.date_range("2026-09-01", periods=30)
        s = pd.Series(np.arange(30) % 5 + 5.0, index=dates)
        r = self.engine.forecast(s, self.mx, research=True, as_of="2026-11-23")
        self.assertEqual(r.status, "experimental")
        self.assertTrue(r.research_only)
        self.assertEqual(r.forecast["ds"].iloc[0], dates[-1] + pd.Timedelta(days=1))
        self.assertTrue(any("NO vigente" in note for note in r.notes))

    def test_forecast_uses_local_day_after_as_of(self):
        dates = pd.date_range("2026-11-01", periods=20)
        s = pd.Series(np.arange(20) % 5 + 5.0, index=dates)
        result = self.engine.forecast(s, self.mx, as_of="2026-11-20")
        self.assertEqual(result.method, "media7")
        self.assertEqual(result.forecast["ds"].iloc[0], pd.Timestamp("2026-11-21"))
        self.assertEqual(len(result.forecast), 7)

    def test_forecast_rejects_stale_evaluation_after_new_manual_sale(self):
        dates = pd.date_range("2026-11-01", periods=20)
        s = pd.Series(np.arange(20) % 5 + 5.0, index=dates)
        evaluation = self.engine.evaluate(s, self.mx, include_prophet=False)
        updated = s.copy()
        updated.iloc[-1] += 2.0  # venta nueva capturada después del backtest
        with self.assertRaisesRegex(ValueError, "historial cambió"):
            self.engine.forecast(updated, self.mx, evaluation=evaluation,
                                 as_of="2026-11-20")

    def test_utc_no_fixed_offset_for_timezone_dst(self):
        ny = TenantContext(15, 22, "US", "America/New_York", cutoff_hour=6)
        summer = self.orders(15, 22, "2026-07-01T10:30:00Z")
        winter = self.orders(15, 22, "2026-01-01T10:30:00Z")
        winter[0]["id"] = 902
        s = build_daily_series(summer + winter, ny)
        # Julio: 10:30 UTC = 06:30 NY => el mismo día comercial.
        self.assertEqual(s.loc[pd.Timestamp("2026-07-01")], 1)
        # Enero: 10:30 UTC = 05:30 NY => el día comercial anterior.
        self.assertEqual(s.loc[pd.Timestamp("2025-12-31")], 1)

    def test_forecast_rejects_evaluation_from_other_tenant(self):
        dates = pd.date_range("2026-11-01", periods=30)
        s = pd.Series(np.arange(30) % 4 + 1.0, index=dates)
        result = self.engine.evaluate(s, self.co, include_prophet=False)
        with self.assertRaises(ValueError):
            self.engine.forecast(s, self.mx, evaluation=result, as_of="2026-11-30")

    def test_promotion_for_other_tenant_never_applied(self):
        from forecasting.engine import _promo_flags
        events = pd.DataFrame([{
            "negocio_id": 1, "punto_id": 5, "inicio": "2026-11-24",
            "fin": "2026-11-25", "conocido_desde": "2026-11-19",
        }])
        dates = pd.date_range("2026-11-24", periods=2)
        mx = _promo_flags(dates, self.mx, pd.Timestamp("2026-11-23"), events)
        co = _promo_flags(dates, self.co, pd.Timestamp("2026-11-23"), events)
        self.assertEqual(mx.sum(), 0)
        self.assertEqual(co.sum(), 2)

    @unittest.skipUnless(importlib.util.find_spec("prophet") is not None,
                         "Prophet no está instalado en este entorno")
    def test_prophet_experimental_fit_runs_with_sufficient_data(self):
        dates = pd.date_range("2026-08-01", periods=55)
        s = pd.Series(np.arange(55) % 7 + 7.0, index=dates)
        policy = ForecastPolicy(horizon=7, max_folds=1)
        result = ForecastingEngine(policy).evaluate(s, self.mx, include_prophet=True)
        self.assertIn("prophet", set(result.metrics["metodo"]))


if __name__ == "__main__":
    unittest.main()
