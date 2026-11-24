"""Pruebas locales del escritor staging: cero llamadas reales a Supabase."""
import os
import unittest
from unittest.mock import Mock, patch
from uuid import UUID

import numpy as np
import pandas as pd

from forecasting import ForecastingEngine, TenantContext
from forecasting.staging_writer import (
    ForecastWriteError, StagingWriterConfig, SupabaseStagingForecastWriter,
)


def fake_reply(value, status=200):
    response = Mock()
    response.ok = 200 <= status < 300
    response.status_code = status
    response.json.return_value = value
    return response


class StagingWriterTests(unittest.TestCase):
    def setUp(self):
        self.config = StagingWriterConfig(
            "https://stagingexample.supabase.co", "stagingexample",
            "sb_secret_TEST_NOT_REAL", enabled=True,
        )
        self.session = Mock()
        self.session.headers = {}
        self.writer = SupabaseStagingForecastWriter(self.config, self.session)
        dates = pd.date_range("2026-11-01", "2026-11-23")
        series = pd.Series(np.nan, index=dates)
        series.loc[pd.to_datetime(["2026-11-17", "2026-11-19", "2026-11-22"])] = [9, 12, 15]
        ctx = TenantContext(12, 11, "MX", "America/Mexico_City")
        engine = ForecastingEngine()
        self.evaluation = engine.evaluate(series, ctx, include_prophet=False)
        self.forecast = engine.forecast(
            series, ctx, as_of="2026-11-23", evaluation=self.evaluation)

    def test_post_only_to_staging_rpc_using_apikey_header(self):
        expected = UUID("1b6275dc-1085-4bcf-b77c-b5a8e5e3972b")
        self.session.post.return_value = fake_reply(str(expected))
        actual = self.writer.publish(self.forecast, self.evaluation)
        self.assertEqual(actual, expected)
        args = self.session.post.call_args
        self.assertEqual(args.args[0], "https://stagingexample.supabase.co/rest/v1/rpc/forecast_v2_guardar")
        self.assertEqual(args.kwargs["json"]["p_run"]["negocio_id"], 12)
        self.assertEqual(args.kwargs["json"]["p_run"]["punto_id"], 11)
        self.assertEqual(len(args.kwargs["json"]["p_valores"]), 7)
        self.assertEqual(self.session.headers["apikey"], "sb_secret_TEST_NOT_REAL")
        self.assertNotIn("Authorization", self.session.headers)
        self.assertFalse(args.kwargs["allow_redirects"])

    def test_staging_write_is_disabled_by_default(self):
        config = StagingWriterConfig(
            self.config.url, self.config.project_ref, self.config.secret_key)
        writer = SupabaseStagingForecastWriter(config, self.session)
        with self.assertRaises(ForecastWriteError):
            writer.publish(self.forecast, self.evaluation)
        self.session.post.assert_not_called()

    def test_blocks_production_url_mismatch(self):
        with self.assertRaises(ValueError):
            StagingWriterConfig(
                "https://prodexample.supabase.co", "stagingexample",
                "sb_secret_TEST_NOT_REAL", enabled=True)

    def test_blocks_secret_in_query_string(self):
        with self.assertRaises(ValueError):
            StagingWriterConfig(
                "https://stagingexample.supabase.co?key=bad", "stagingexample",
                "sb_secret_TEST_NOT_REAL", enabled=True)

    def test_rejects_publishable_key(self):
        with self.assertRaises(ValueError):
            StagingWriterConfig(
                self.config.url, self.config.project_ref,
                "sb_publishable_public", enabled=True)

    def test_masked_secret_from_repr(self):
        self.assertNotIn("sb_secret_TEST_NOT_REAL", repr(self.config))

    def test_environment_refuses_same_production_project(self):
        with patch.dict(os.environ, {
            "SUPABASE_URL": self.config.url,
            "SUPABASE_STAGING_URL": self.config.url,
            "SUPABASE_STAGING_SECRET_KEY": self.config.secret_key,
            "VENDIMAX_STAGING_PROJECT_REF": self.config.project_ref,
            "VENDIMAX_STAGING_WRITE_ENABLED": "YES",
        }):
            with self.assertRaises(ValueError):
                StagingWriterConfig.from_env()

    def test_environment_without_known_production_url_fails_closed(self):
        with patch.dict(os.environ, {
            "SUPABASE_URL": "",
            "SUPABASE_STAGING_URL": self.config.url,
            "SUPABASE_STAGING_SECRET_KEY": self.config.secret_key,
            "VENDIMAX_STAGING_PROJECT_REF": self.config.project_ref,
            "VENDIMAX_STAGING_WRITE_ENABLED": "YES",
        }):
            with self.assertRaisesRegex(ValueError, "SUPABASE_URL"):
                StagingWriterConfig.from_env()

    def test_environment_rejects_same_host_with_case_and_port(self):
        with patch.dict(os.environ, {
            "SUPABASE_URL": "https://STAGINGEXAMPLE.supabase.co:443/",
            "SUPABASE_STAGING_URL": self.config.url,
            "SUPABASE_STAGING_SECRET_KEY": self.config.secret_key,
            "VENDIMAX_STAGING_PROJECT_REF": self.config.project_ref,
            "VENDIMAX_STAGING_WRITE_ENABLED": "YES",
        }):
            with self.assertRaisesRegex(ValueError, "mismo proyecto"):
                StagingWriterConfig.from_env()

    def test_redirect_is_rejected(self):
        self.session.post.return_value = fake_reply(
            "1b6275dc-1085-4bcf-b77c-b5a8e5e3972b", status=302)
        with self.assertRaises(ForecastWriteError):
            self.writer.publish(self.forecast, self.evaluation)

    def test_http_error_does_not_leak_response(self):
        self.session.post.return_value = fake_reply(
            {"secret": "do-not-print-me"}, status=403)
        with self.assertRaises(ForecastWriteError) as caught:
            self.writer.publish(self.forecast, self.evaluation)
        self.assertNotIn("do-not-print-me", str(caught.exception))

    def test_rejects_research_before_network_request(self):
        self.forecast.research_only = True
        with self.assertRaisesRegex(ValueError, "investigación"):
            self.writer.publish(self.forecast, self.evaluation)
        self.session.post.assert_not_called()

    def test_invalid_rpc_uuid_is_not_success(self):
        self.session.post.return_value = fake_reply({"bad": "response"})
        with self.assertRaises(ForecastWriteError):
            self.writer.publish(self.forecast, self.evaluation)


if __name__ == "__main__":
    unittest.main()
