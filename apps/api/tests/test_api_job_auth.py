"""Exercise real FastAPI dependency injection with isolated database doubles."""
import importlib.util
import os
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
from unittest.mock import patch

AVAILABLE=importlib.util.find_spec("fastapi") is not None
if AVAILABLE:
    sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
    os.environ.setdefault("SUPABASE_URL","https://test.invalid")
    os.environ.setdefault("SUPABASE_SERVICE_KEY","test-only-not-a-real-key")
    from fastapi.testclient import TestClient
    from app.main import app

class Database:
    def __init__(self,permissions,active=True,role="cashier"):
        self.permissions=permissions; self.active=active; self.role=role
    def table(self,table):
        rows={
            "memberships":[{"role":self.role,"active":True,"job_role_id":"job"}],
            "organizations":[{"subscription_status":"active","subscription_ends_at":None}],
            "job_roles":[{"role_code":self.role,"permissions":self.permissions,"active":self.active}],
        }
        class Query:
            def select(self,*args,**kwargs): return self
            def eq(self,*args,**kwargs): return self
            def limit(self,*args,**kwargs): return self
            def execute(self): return SimpleNamespace(data=rows[table])
        return Query()

@unittest.skipUnless(AVAILABLE,"Install API requirements to run FastAPI integration tests")
class ApiJobAuthTests(unittest.TestCase):
    def request(self,path,permissions,active=True):
        with patch("app.auth.require_user",return_value="test-user"),patch("app.auth.supabase",Database(permissions,active)):
            return TestClient(app).get(path,params={"organization_id":"test-org"})
    def test_me_has_injected_request_not_query_parameter(self):
        response=self.request("/api/me",{"sales":True})
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.json()["role"],"cashier")
    def test_database_job_restriction_blocks_sales_before_handler(self):
        response=self.request("/api/sales",{"sales":False})
        self.assertEqual(response.status_code,403)
    def test_disabled_job_denies_even_context(self):
        self.assertEqual(self.request("/api/me",{"sales":True},False).status_code,403)
    def test_custom_job_cannot_expand_base_role(self):
        self.assertEqual(self.request("/api/employees",{"settings":True}).status_code,403)
    def test_finance_requires_separate_permission(self):
        self.assertEqual(self.request("/api/finance/accounts",{"sales":True}).status_code,403)

if __name__=="__main__": unittest.main()
