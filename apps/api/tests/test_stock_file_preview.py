"""Validate spreadsheet drafts without connecting to production services."""
import ast
from pathlib import Path
import unittest

class HTTPException(Exception):
    def __init__(self,status_code,detail):
        self.status_code=status_code
        self.detail=detail
        super().__init__(detail)

source=Path(__file__).resolve().parents[1]/"app"/"main.py"
tree=ast.parse(source.read_text(encoding="utf-8"))
wanted={"_stock_file_preview","_header_index","_cell"}
nodes=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in wanted or isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=="STOCK_FILE_SECTIONS" for t in n.targets)]
exec(compile(ast.Module(body=nodes,type_ignores=[]),str(source),"exec"),globals())

P=[{"id":"p1","name":"Tea","unit":"pcs"},{"id":"p2","name":"Sugar","unit":"kg"}]
W=[{"id":"w1","name":"Main"},{"id":"w2","name":"Second"}]
S=[{"id":"s1","name":"Supplier"}]
class StockFileTests(unittest.TestCase):
 def preview(self,section,headers,rows):
  return _stock_file_preview(section,headers,rows,P,W,S,"w1","w2")
 def test_supply_matches_ids_and_supplier(self):
  d=self.preview("supply",["id товара","количество","себестоимость","поставщик"],[["p1","2,5","100","Supplier"]])["documents"][0]
  self.assertEqual(d["lines"][0]["quantity"],2.5);self.assertEqual(d["supplier_id"],"s1")
 def test_inventory_allows_zero(self):
  self.assertEqual(self.preview("inventory",["товар","факт"],[["Tea",0]])["documents"][0]["lines"][0]["quantity"],0)
 def test_transfer_uses_default_destination(self):
  self.assertEqual(self.preview("moving",["товар","количество"],[["Tea",2]])["documents"][0]["destination_warehouse_id"],"w2")
 def test_many_documents_remain_separate(self):
  p=self.preview("waste",["документ","товар","количество"],[["a","Tea",1],["b","Tea",2]])
  self.assertEqual(len(p["documents"]),2)
 def test_reject_invalid_numbers(self):
  for value in [-1,0,"NaN","Infinity",True,None]:
   with self.subTest(value=value),self.assertRaises(HTTPException):self.preview("waste",["товар","количество"],[["Tea",value]])
 def test_reject_unknown_or_foreign_id(self):
  with self.assertRaises(HTTPException):self.preview("supply",["id товара","товар","количество"],[["foreign-id","Tea",2]])
 def test_reject_duplicate_product(self):
  with self.assertRaises(HTTPException):self.preview("supply",["товар","количество"],[["Tea",1],["Tea",2]])
 def test_reject_wrong_unit(self):
  with self.assertRaises(HTTPException):self.preview("supply",["товар","количество","ед. измерения"],[["Tea",1,"kg"]])
 def test_reject_summary_without_lines(self):
  with self.assertRaises(HTTPException):self.preview("supply",["номер","сумма"],[[1,1000]])
 def test_reject_same_warehouses(self):
  with self.assertRaises(HTTPException):self.preview("moving",["товар","количество","склад назначения"],[["Tea",1,"Main"]])
 def test_reject_mixed_document_metadata(self):
  with self.assertRaises(HTTPException):self.preview("supply",["товар","количество","склад"],[["Tea",1,"Main"],["Sugar",1,"Second"]])
 def test_reject_ambiguous_name(self):
  with self.assertRaises(HTTPException):_stock_file_preview("supply",["товар","количество"],[["Tea",1]],P+[{"id":"p3","name":"Tea","unit":"pcs"}],W,S,"w1",None)
if __name__=="__main__": unittest.main()
