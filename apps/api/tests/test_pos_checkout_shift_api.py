"""Route regression tests with an isolated stand-in for the network database."""
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("SUPABASE_URL","http://127.0.0.1:8009")
os.environ.setdefault("SUPABASE_SERVICE_KEY","test-only-local")

from fastapi.testclient import TestClient
from app import main
from app.auth import Actor, pin_route_allowed


def test_checkout_v2_calls_one_transaction():
    db=Mock()
    db.rpc.return_value.execute.return_value=SimpleNamespace(data={"id":"sale"})
    body={"organization_id":"org","location_id":"loc","warehouse_id":"wh","shift_id":"shift",
          "lines":[{"product_id":"p","quantity":1}],
          "payments":[{"method":"cash","amount":4000},{"method":"card","amount":6000}]}
    actor=Actor("cashier","org","cashier")
    key="posv2_00000000-0000-4000-8000-000000000001"
    with patch.dict(main.app.dependency_overrides,{main.require_actor:lambda:actor}),patch.object(main,"supabase",db):
        response=TestClient(main.app).post("/api/sales",json=body,headers={"Idempotency-Key":key})
    assert response.status_code==201
    assert response.json()=={"id":"sale"}
    assert db.rpc.call_count==1
    rpc,params=db.rpc.call_args.args
    assert rpc=="pos_checkout_once" and params["p_key"]==key and params["p_payments"]==body["payments"]
    db.schema.assert_not_called()


def test_cashier_can_use_summary_and_confirm_shift():
    db=Mock()
    query=db.table.return_value.select.return_value
    query.eq.return_value=query
    query.limit.return_value.execute.return_value=SimpleNamespace(data=[{"id":"s"}])
    db.rpc.return_value.execute.return_value=SimpleNamespace(data={"id":"s","expected_cash":55500})
    actor=Actor("cashier","org","cashier")
    with patch.dict(main.app.dependency_overrides,{main.require_actor:lambda:actor}),patch.object(main,"supabase",db):
        client=TestClient(main.app)
        assert client.get("/api/shifts/s/cash-summary").json()["expected_cash"]==55500
        body={"organization_id":"org","closing_cash":55400,"expected_cash":55500}
        assert client.post("/api/shifts/s/close",json=body).status_code==200
        assert client.post("/api/shifts/s/close",json={"organization_id":"org","closing_cash":55400}).status_code==422
    db.rpc.assert_called_with("pos_close_shift",{"p_org":"org","p_shift":"s","p_actor":"cashier","p_actual":55400,"p_expected":55500})
    assert pin_route_allowed("/api/shifts/s/cash-summary","GET")
    assert pin_route_allowed("/api/pos/modifier-map","GET")
