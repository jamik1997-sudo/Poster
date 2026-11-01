"""Authorization boundaries, without network calls or production identities."""
import ast
from pathlib import Path
import unittest

class HTTPException(Exception):
    def __init__(self,status_code,detail):
        self.status_code=status_code
        super().__init__(detail)

source=Path(__file__).resolve().parents[1]/"app"/"auth.py"
tree=ast.parse(source.read_text())
nodes=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in {"route_capabilities","enforce_job_permissions"}]
exec(compile(ast.Module(body=nodes,type_ignores=[]),str(source),"exec"),globals())

class JobPermissionTests(unittest.TestCase):
    def job(self,**permissions): return {"active":True,"role_code":"cashier","permissions":permissions}
    def test_cashier_can_load_catalog_without_stock_access(self):
        enforce_job_permissions("/api/products","GET","cashier",self.job(sales=True))
        enforce_job_permissions("/api/categories","GET","cashier",self.job(sales=True))
    def test_cashier_cannot_change_or_export_catalog(self):
        for path,method in [("/api/products","POST"),("/api/products/item","PATCH"),("/api/products/export","GET"),("/api/products/import","POST")]:
            with self.subTest(path=path,method=method),self.assertRaises(HTTPException):
                enforce_job_permissions(path,method,"cashier",self.job(sales=True))
    def test_sales_permission_cannot_read_financial_accounts(self):
        with self.assertRaises(HTTPException): enforce_job_permissions("/api/finance/accounts","GET","cashier",self.job(sales=True))
    def test_finance_permission_does_not_grant_settings(self):
        with self.assertRaises(HTTPException): enforce_job_permissions("/api/access/roles","POST","cashier",self.job(finance=True))
    def test_reading_receipt_settings_does_not_grant_edit(self):
        enforce_job_permissions("/api/settings","GET","cashier",self.job(sales=True))
        with self.assertRaises(HTTPException): enforce_job_permissions("/api/settings","PUT","cashier",self.job(sales=True))
    def test_disabled_or_mismatched_job_denied(self):
        for job in [{**self.job(sales=True),"active":False},{**self.job(sales=True),"role_code":"admin"}]:
            with self.subTest(job=job),self.assertRaises(HTTPException): enforce_job_permissions("/api/sales","POST","cashier",job)
    def test_truthy_strings_do_not_grant_permissions(self):
        with self.assertRaises(HTTPException): enforce_job_permissions("/api/sales","POST","cashier",self.job(sales="true"))
    def test_customer_selection_does_not_grant_customer_edit(self):
        enforce_job_permissions("/api/customers","GET","cashier",self.job(sales=True))
        with self.assertRaises(HTTPException): enforce_job_permissions("/api/customers/id","PATCH","cashier",self.job(sales=True))
    def test_owner_and_existing_unassigned_roles_preserve_access(self):
        enforce_job_permissions("/api/settings","PUT","owner",self.job())
        enforce_job_permissions("/api/sales","POST","cashier",None)
    def test_unknown_routes_are_not_implicitly_public(self):
        with self.assertRaises(HTTPException): enforce_job_permissions("/api/new-admin-tool","POST","cashier",self.job(sales=True))

if __name__=="__main__": unittest.main()
