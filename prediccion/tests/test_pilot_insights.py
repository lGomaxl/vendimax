import unittest
from unittest.mock import Mock
from forecasting.engine import TenantContext
from forecasting.pilot_insights import mine_baskets, gemini_order, build_summary


class InsightsTests(unittest.TestCase):
    def setUp(self):
        self.ctx = TenantContext(1,5,"CO","America/Bogota")
        self.catalog = {i: {"id":i,"negocio_id":1,"nombre":f"Producto {i}"} for i in (1,2,3)}
        self.orders = [
            {"id":i,"negocio_id":1,"punto_id":5,"estado":"entregado",
             "items":[{"productoId":j,"cantidad":5,"sabores":[{"productoId":3}]} for j in items]}
            for i,items in enumerate([[1,2]]*8+[[1]]*2+[[3]]*10,1)]
        self.report = {"tickets":{"values":[]},"observed_days":11,"historical_sample_days":7,
            "historical_orders_daily":12,"ingredients":[{"gap":1}],
            "skus":[{"id":1}],"local_day":"2026-11-23","punto_id":5}

    def test_fpgrowth_exact_directed_metrics_and_no_flavor_double_count(self):
        r = mine_baskets(self.orders,self.ctx,self.catalog)
        self.assertEqual(r["status"],"exploratorio")
        self.assertEqual(r["baskets"],20)
        by_pair = {(x["from_id"],x["to_id"]):x for x in r["rules"]}
        self.assertEqual(set(by_pair),{(1,2),(2,1)})
        self.assertEqual(by_pair[(1,2)]["count"],8)
        self.assertAlmostEqual(by_pair[(1,2)]["support"],0.4)
        self.assertAlmostEqual(by_pair[(1,2)]["confidence"],0.8)
        self.assertAlmostEqual(by_pair[(1,2)]["lift"],2)
        self.assertAlmostEqual(by_pair[(2,1)]["confidence"],1)

    def test_sparse_no_rules(self):
        self.assertEqual(mine_baskets(self.orders[:3],self.ctx,self.catalog)["rules"],[])

    def test_cross_tenant_and_duplicate_rejected(self):
        for row in (dict(self.orders[0],negocio_id=12),dict(self.orders[0],punto_id=1)):
            with self.assertRaises(PermissionError):
                mine_baskets([row],self.ctx,self.catalog)
        with self.assertRaises(ValueError):
            mine_baskets([self.orders[0]]*2,self.ctx,self.catalog)

    def test_summary_does_not_claim_live_forecast_or_telegram_send(self):
        a = mine_baskets(self.orders,self.ctx,self.catalog)
        s = build_summary(self.report,a)
        self.assertEqual(s["source"],"reglas")
        self.assertIn("No hay pronóstico vigente",s["telegram_preview"])
        self.assertIn("No se envió",s["telegram_preview"])
        self.assertIn("no es una lista de compra",s["telegram_preview"])

    def test_ranker_receives_only_aggregate_metadata_and_validates_ids(self):
        a = mine_baskets(self.orders,self.ctx,self.catalog)
        def ranker(ids,metadata):
            self.assertNotIn("Producto",str(metadata))
            self.assertNotIn("punto_id",metadata)
            self.assertNotIn("negocio_id",metadata)
            return list(reversed(ids))
        s = build_summary(self.report,a,ranker=ranker)
        self.assertEqual(s["source"],"gemini_priorizacion")
        fallback = build_summary(self.report,a,ranker=lambda *args:["inventar"])
        self.assertEqual(fallback["source"],"reglas_respaldo")

    def test_gemini_json_response_and_no_redirect(self):
        response = Mock(status_code=200)
        response.json.return_value = {"candidates":[{"content":{"parts":[
            {"text":'{"orden":["b","a"]}'}]}}]}
        post = Mock(return_value=response)
        r = gemini_order(["a","b"],{"jornadas":11},api_key="test-secret",
            model="gemini-test",post=post)
        self.assertEqual(r,["b","a"])
        self.assertFalse(post.call_args.kwargs["allow_redirects"])
        self.assertNotIn("test-secret",str(post.call_args.kwargs["json"]))
        response.json.return_value = {"candidates":[{"content":{"parts":[
            {"text":'{"orden":["a","a"]}'}]}}]}
        self.assertIsNone(gemini_order(["a","b"],{},api_key="test-secret",
            model="gemini-test",post=post))
        response.status_code=429
        self.assertIsNone(gemini_order(["a","b"],{},api_key="test-secret",
            model="gemini-test",post=post))


if __name__ == "__main__":
    unittest.main()
