"""Pruebas offline del adaptador de lectura Supabase: sin acceso a la nube."""
from __future__ import annotations

import unittest
from datetime import datetime, timezone
from unittest.mock import Mock

from forecasting import TenantContext
from forecasting.supabase_repository import (
    RepositoryError,
    SupabaseConfig,
    SupabaseReadRepository,
)


def response(data, status=200):
    r = Mock()
    r.ok = status < 400
    r.status_code = status
    r.json.return_value = data
    return r


class RepositoryTests(unittest.TestCase):
    def setUp(self):
        self.config = SupabaseConfig(
            url="https://example.supabase.co",
            publishable_key="sb_publishable_test",
            page_size=2,
            max_rows=20,
        )
        self.session = Mock()
        self.context = TenantContext(12, 11, "MX", "America/Mexico_City")
        self.repo = SupabaseReadRepository(
            self.config,
            access_token="header.payload.signature",
            session=self.session,
        )

    def test_requires_normal_user_jwt(self):
        with self.assertRaises(ValueError):
            SupabaseReadRepository(self.config, "admin_secret", self.session)
        with self.assertRaises(ValueError):
            SupabaseConfig("https://example.supabase.co", "sb_secret_forbidden")

    def test_reads_only_one_business_and_branch(self):
        self.session.get.return_value = response([{
            "id": 99, "negocio_id": 12, "punto_id": 11,
            "fecha": "2026-11-23T18:00:00Z", "estado": "entregado",
            "origen": "estimado", "total": 200, "items": [],
        }])
        rows = self.repo.orders(
            self.context, days=180,
            as_of_utc=datetime(2026, 11, 23, tzinfo=timezone.utc),
        )
        self.assertEqual(len(rows), 1)
        args = self.session.get.call_args.kwargs["params"]
        self.assertEqual(args["negocio_id"], "eq.12")
        self.assertEqual(args["punto_id"], "eq.11")
        self.assertEqual(args["fecha"], "gte.2026-05-27T00:00:00+00:00")

    def test_tenant_mismatch_fails_closed(self):
        self.session.get.return_value = response([{
            "id": 1, "negocio_id": 1, "punto_id": 11,
        }])
        with self.assertRaises(PermissionError):
            self.repo.orders(self.context)

    def test_point_mismatch_fails_closed(self):
        self.session.get.return_value = response([{
            "id": 1, "negocio_id": 12, "punto_id": 5,
        }])
        with self.assertRaises(PermissionError):
            self.repo.orders(self.context)

    def test_paginated_read(self):
        self.session.get.side_effect = [
            response([{"id": 1, "negocio_id": 12, "punto_id": 11},
                      {"id": 2, "negocio_id": 12, "punto_id": 11}]),
            response([{"id": 3, "negocio_id": 12, "punto_id": 11}]),
        ]
        rows = self.repo.orders(self.context)
        self.assertEqual(len(rows), 3)
        self.assertEqual(self.session.get.call_count, 2)
        self.assertEqual(self.session.get.call_args.kwargs["params"]["offset"], 2)

    def test_prevents_overriding_mandatory_tenant_filter(self):
        with self.assertRaises(ValueError):
            self.repo._rows("pedido", 12, "*", extra={"negocio_id": "eq.1"})

    def test_fails_on_truncated_data(self):
        cfg = SupabaseConfig("https://example.supabase.co", "sb_publishable_test",
                             max_rows=2, page_size=2)
        repo = SupabaseReadRepository(cfg, "a.b.c", self.session)
        self.session.get.return_value = response([
            {"id": 1, "negocio_id": 12, "punto_id": 11},
            {"id": 2, "negocio_id": 12, "punto_id": 11},
        ])
        with self.assertRaises(RepositoryError):
            repo.orders(self.context)

    def test_product_catalog_is_filtered_by_business(self):
        self.session.get.return_value = response([{
            "id": 30, "negocio_id": 12, "receta": [], "sabores": None,
        }])
        products = self.repo.products(self.context)
        self.assertEqual(products[0]["id"], 30)
        self.assertEqual(self.session.get.call_args.kwargs["params"]["negocio_id"], "eq.12")
        self.assertNotIn("punto_id", self.session.get.call_args.kwargs["params"])

    def test_ingredient_catalog_is_filtered_by_business(self):
        self.session.get.return_value = response([{
            "id": 4, "negocio_id": 12, "unidad": "g",
        }])
        ingredients = self.repo.ingredients(self.context)
        self.assertEqual(ingredients[0]["unidad"], "g")
        self.assertEqual(self.session.get.call_args.kwargs["params"]["negocio_id"], "eq.12")

    def test_stock_is_filtered_by_business_and_point(self):
        self.session.get.return_value = response([{
            "insumo_id": 4, "negocio_id": 12,
            "punto_id": 11, "cantidad": 75,
        }])
        stock = self.repo.stock(self.context)
        self.assertEqual(stock[0]["cantidad"], 75)
        args = self.session.get.call_args.kwargs["params"]
        self.assertEqual(args["negocio_id"], "eq.12")
        self.assertEqual(args["punto_id"], "eq.11")
        self.assertEqual(args["order"], "insumo_id.asc")

    def test_stock_cross_branch_response_is_rejected(self):
        self.session.get.return_value = response([{
            "insumo_id": 4, "negocio_id": 12,
            "punto_id": 5, "cantidad": 75,
        }])
        with self.assertRaises(PermissionError):
            self.repo.stock(self.context)

    def test_catalog_cross_tenant_response_is_rejected(self):
        self.session.get.return_value = response([{
            "id": 9, "negocio_id": 1, "receta": [],
        }])
        with self.assertRaises(PermissionError):
            self.repo.products(self.context)

    def test_context_matches_business_and_point(self):
        self.session.get.side_effect = [
            response([{"id": 12, "pais": "MX", "zona": "America/Mexico_City"}]),
            response([{"id": 11, "negocio_id": 12, "activo": True}]),
        ]
        ctx = self.repo.context(12, 11)
        self.assertEqual(ctx.identity(), self.context.identity())

    def test_point_not_authorized(self):
        self.session.get.side_effect = [
            response([{"id": 12, "pais": "MX", "zona": "America/Mexico_City"}]),
            response([{"id": 5, "negocio_id": 12, "activo": True}]),
        ]
        with self.assertRaises(PermissionError):
            self.repo.context(12, 11)

    def test_http_errors_redact_credentials(self):
        self.session.get.return_value = response({"error": "denied"}, status=403)
        with self.assertRaisesRegex(RepositoryError, "HTTP 403"):
            self.repo.orders(self.context)


if __name__ == "__main__":
    unittest.main()
