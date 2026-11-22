"""Regression checks for branch boundaries, PIN scope, and customer history."""
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import unittest
os.environ.setdefault('SUPABASE_URL','https://test.invalid')
os.environ.setdefault('SUPABASE_SERVICE_KEY','test-only')
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from app.auth import Actor,pin_route_allowed
from app.commercial import customer_profile,build_receipt
from app.location_scope import check_branch_request,scoped_client
from fastapi import HTTPException

class Database:
    def __init__(self):self.calls=[]
    def table(self,table):
        db=self
        class Query:
            def select(self,*a,**kw):return self
            def eq(self,*a):return self
            def limit(self,*a):return self
            def order(self,*a,**kw):return self
            def in_(self,key,ids):db.calls.append((table,key,ids));return self
            def range(self,start,end):self.start=start;return self
            def execute(self):
                if table=='customers':return SimpleNamespace(data=[{'id':'customer'}])
                if table=='customer_bonus_adjustments':return SimpleNamespace(data=[])
                return SimpleNamespace(data=[{'id':str(i),'status':'paid','total':10,'bonus_spent':0} for i in range(self.start,min(self.start+1000,1050))])
        return Query()

class CommercialAccessTests(unittest.TestCase):
    def test_customer_history_keeps_requested_page_after_fetching_all_batches(self):
        db=Database()
        with patch('app.commercial.supabase',db):
            result=customer_profile('customer',50,Actor('user','org','manager'))
        self.assertEqual(result['history'][0]['id'],'50')
        self.assertEqual(len(result['history']),50)
        self.assertEqual(result['history_total'],1050)
        self.assertEqual(result['spent'],10500)
    def test_branch_filter_is_applied_to_customer_history(self):
        db=Database()
        with patch('app.commercial.supabase',db):
            result=customer_profile('customer',0,Actor('u','org','manager',('allowed',),('warehouse',)))
        self.assertTrue(result['branch_limited'])
        self.assertIn(('sales','location_id',['allowed']),db.calls)
    def test_empty_warehouse_access_does_not_remove_filter(self):
        db=Database()
        scoped_client(db,Actor('u','org','cashier',('loc',),())).table('stock_balances').select('*')
        self.assertEqual(db.calls[0][2],['00000000-0000-0000-0000-000000000000'])
    def test_foreign_warehouse_is_rejected_before_mutation(self):
        request=SimpleNamespace(url=SimpleNamespace(path='/api/production'),method='POST',state=SimpleNamespace(payload={'warehouse_id':'other'}),query_params={},path_params={})
        with self.assertRaises(HTTPException) as e:check_branch_request(Database(),Actor('u','org','manager',('loc',),('allowed',)),request)
        self.assertEqual(e.exception.status_code,403)
    def test_pin_session_cannot_enter_backoffice(self):
        for path,method in [('/api/employees','GET'),('/api/finance/transfers','POST'),('/api/access/integrations','GET'),('/api/products','POST')]:
            self.assertFalse(pin_route_allowed(path,method),path)
    def test_pin_session_can_reprint_receipt(self):
        self.assertTrue(pin_route_allowed('/api/sales/id/receipt','GET'))
        self.assertTrue(pin_route_allowed('/api/sales/id/reprint','POST'))
    def test_receipt_tax_groups_use_saved_line_values(self):
        result=build_receipt({'receipt_metadata':{'settings':{'seller_tax_id':'original'}},'sale_items':[{'line_total':1000,'bill_discount':100,'tax_rate':12,'tax_amount':96,'tax_name':'VAT'},{'line_total':2000,'bill_discount':0,'tax_rate':12,'tax_amount':214,'tax_name':'VAT'}]})
        self.assertEqual(result['taxes'],[{'name':'VAT','rate':12.0,'amount':310,'base':2900}])
        self.assertTrue(result['historical_metadata'])

if __name__=='__main__':unittest.main()
