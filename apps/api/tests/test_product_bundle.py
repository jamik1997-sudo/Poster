"""Atomic product bundle endpoint checks."""
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import unittest
os.environ.setdefault("SUPABASE_URL","https://test.invalid")
os.environ.setdefault("SUPABASE_SERVICE_KEY","test-only")
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from app.auth import Actor
from app.main import ProductBundleIn,create_product_bundle
from fastapi import HTTPException

class RpcDatabase:
    def __init__(self):self.params=None
    def rpc(self,name,params):
        self.name=name;self.params=params
        return SimpleNamespace(execute=lambda:SimpleNamespace(data={"product":{"id":"parent"},"variants":[{"id":"variant"}]}))

class ProductBundleTests(unittest.TestCase):
    def body(self):return ProductBundleIn.model_validate({"organization_id":"org","product":{"organization_id":"org","name":"Coffee","price":0,"cost":0},"variants":[{"name":"Large","price":12000,"cost":6000}]})
    def test_bundle_uses_single_atomic_rpc(self):
        db=RpcDatabase()
        with patch("app.main.supabase",db):result=create_product_bundle(self.body(),Actor("user","org","manager"))
        self.assertEqual(db.name,"create_product_bundle_atomic")
        self.assertEqual(result["product"]["id"],"parent")
        self.assertEqual(db.params["p_variants"][0]["variant_name"],"Large")
    def test_foreign_organization_is_rejected(self):
        with self.assertRaises(HTTPException) as error:create_product_bundle(self.body(),Actor("user","other","manager"))
        self.assertEqual(error.exception.status_code,403)
    def test_duplicate_variant_names_are_rejected_case_insensitively(self):
        body=self.body();body.variants.append(body.variants[0].model_copy(update={"name":" large "}))
        with self.assertRaises(HTTPException) as error:create_product_bundle(body,Actor("user","org","manager"))
        self.assertEqual(error.exception.status_code,400)

if __name__=="__main__":unittest.main()
