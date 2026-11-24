import os
import unittest
from unittest.mock import Mock, patch
from forecasting.engine import TenantContext
from forecasting.nightly import publication_report, publish, PROJECT_HOST
from forecasting.supabase_repository import SupabaseConfig

class NightlyTests(unittest.TestCase):
    def report(self,tenant=1,point=5):
        return {"schema":"vendimax-pilot-2","negocio_id":tenant,"punto_id":point,
                "project_host":PROJECT_HOST,"local_day":"2026-11-23","observed_days":11,
                "historical_sample_days":7,"historical_orders_daily":12,"disclaimer":"Piloto",
                "tickets":{"values":[{"day":"2026-11-24","expected":12}]},
                "skus":[{"values":[{"day":"2026-11-24","expected":2}]}],"ingredients":[],
                "associations":{"baskets":50,"rules":[{"from_name":"A","to_name":"B","count":5}]}}
    def test_reconstructed_data_never_operational(self):
        r=publication_report(self.report())
        self.assertTrue(r["research_only"])
        self.assertEqual(r["tickets"]["values"],[])
        self.assertEqual(r["skus"][0]["values"],[])
        self.assertEqual(r["associations"]["rules"],[])
    def test_other_branch_keeps_operational_estimate(self):
        r=publication_report(self.report(12,11))
        self.assertFalse(r["research_only"])
        self.assertEqual(len(r["tickets"]["values"]),1)
    def test_disabled_publication_no_network(self):
        repo=Mock()
        with patch.dict(os.environ,{"VENDIMAX_JOB_WRITE_ENABLED":"NO"}):
            with self.assertRaises(PermissionError):
                publish(repo,TenantContext(1,5,"CO","America/Bogota"),self.report())
        repo._session.post.assert_not_called()
    def test_rpc_with_user_session_and_correct_scope(self):
        repo=Mock(config=SupabaseConfig("https://"+PROJECT_HOST,"sb_publishable_test"))
        repo._session.post.return_value=Mock(status_code=200)
        repo._session.post.return_value.json.return_value=True
        ctx=TenantContext(1,5,"CO","America/Bogota")
        with patch.dict(os.environ,{"VENDIMAX_JOB_WRITE_ENABLED":"YES"}):
            publish(repo,ctx,self.report())
            with self.assertRaises(PermissionError):
                publish(repo,ctx,self.report(12,11))
        self.assertEqual(repo._session.post.call_count,1)
        self.assertFalse(repo._session.post.call_args.kwargs["allow_redirects"])
        self.assertTrue(repo._session.post.call_args.kwargs["json"]["p_reporte"]["research_only"])
