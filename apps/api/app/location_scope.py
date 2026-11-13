"""Branch restrictions apply before queries and before document mutations."""
from fastapi import HTTPException

LOCATION_TABLES={"locations":"id","sales":"location_id","shifts":"location_id","orders":"location_id","halls":"location_id","kitchen_tickets":"location_id","registers":"location_id","appointments":"location_id"}
WAREHOUSE_TABLES={"warehouses":"id","stock_balances":"warehouse_id","stock_docs":"warehouse_id","inventory_docs":"warehouse_id","production_docs":"warehouse_id","stock_movements":"warehouse_id"}
CHILDREN={"sale_items":("sales","sale_id"),"payments":("sales","sale_id"),"order_items":("orders","order_id"),"inventory_items":("inventory_docs","inventory_id"),"stock_doc_items":("stock_docs","document_id"),"cafe_tables":("halls","hall_id"),"register_devices":("registers","register_id")}

class ScopedClient:
    def __init__(self,client,actor):self.client=client;self.actor=actor;self.cache={}
    def __getattr__(self,key):return getattr(self.client,key)
    def parent_ids(self,table):
        if table in self.cache:return self.cache[table]
        ids=[];offset=0
        while True:
            q=self.client.table(table).select("id").eq("organization_id",self.actor.organization_id)
            q=self.scope(q,table)
            rows=q.range(offset,offset+999).execute().data or [];ids.extend(r["id"] for r in rows)
            if len(rows)<1000:break
            offset+=1000
        self.cache[table]=ids;return ids
    def scope(self,query,table):
        if self.actor.location_ids is None:return query
        if table in LOCATION_TABLES:return query.in_(LOCATION_TABLES[table],list(self.actor.location_ids) or ["00000000-0000-0000-0000-000000000000"])
        if table in WAREHOUSE_TABLES:return query.in_(WAREHOUSE_TABLES[table],list(self.actor.warehouse_ids or ()) or ["00000000-0000-0000-0000-000000000000"])
        if table in CHILDREN:
            parent,key=CHILDREN[table];return query.in_(key,self.parent_ids(parent) or ["00000000-0000-0000-0000-000000000000"])
        if table=="cash_movements":return query.in_("shift_id",self.parent_ids("shifts") or ["00000000-0000-0000-0000-000000000000"])
        return query
    def table(self,table):
        client=self
        class Table:
            def __getattr__(self,key):return getattr(client.client.table(table),key)
            def select(self,*args,**kwargs):return client.scope(client.client.table(table).select(*args,**kwargs),table)
            def update(self,*args,**kwargs):return client.scope(client.client.table(table).update(*args,**kwargs),table)
            def delete(self,*args,**kwargs):return client.scope(client.client.table(table).delete(*args,**kwargs),table)
        return Table()

def scoped_client(client,actor):return ScopedClient(client,actor)

def check_branch_request(client,actor,request):
    if actor.location_ids is None:return
    path=request.url.path
    # These archives/settings are firm-wide and have no branch attribution.
    if path.startswith(("/api/backups","/api/access/sessions","/api/access/integrations","/api/access/roles","/api/employees","/api/finance/accounts","/api/finance/transfers","/api/finance/payables","/api/finance/supply-payments","/api/statistics/","/api/payroll")):
        raise HTTPException(403,"Этот раздел доступен только сотрудникам с доступом ко всем филиалам")
    payload=getattr(request.state,"payload",{})
    body=payload if isinstance(payload,dict) else {}
    def location(value):
        if value is not None and value not in actor.location_ids:raise HTTPException(403,"Нет доступа к этому филиалу")
    def warehouse(value):
        if value is not None and value not in (actor.warehouse_ids or ()):raise HTTPException(403,"Нет доступа к этому складу")
    location(body.get("location_id"))
    for key in ("warehouse_id","destination_warehouse_id"):warehouse(body.get(key));warehouse(request.query_params.get(key))
    if path.startswith("/api/finance"):
        pos_action=(path=="/api/finance/categories" and request.method=="GET") or (path=="/api/finance/movements" and request.method=="POST" and body.get("shift_id") and not body.get("account_id"))
        if not pos_action:raise HTTPException(403,"Финансы фирмы доступны только при доступе ко всем филиалам")
    entities={"sale_id":"sales","shift_id":"shifts","order_id":"orders","ticket_id":"kitchen_tickets","hall_id":"halls","document_id":"stock_docs","inventory_id":"inventory_docs"}
    for param,table in entities.items():
        entity=request.path_params.get(param) or body.get(param)
        if not entity:continue
        rows=client.table(table).select("*").eq("organization_id",actor.organization_id).eq("id",entity).limit(1).execute().data
        if not rows:raise HTTPException(404,"Документ не найден")
        row=rows[0]
        if table in LOCATION_TABLES:location(row.get("location_id"))
        else:warehouse(row.get("warehouse_id"));warehouse(row.get("destination_warehouse_id"))
    table_id=request.path_params.get("table_id") or body.get("table_id")
    if table_id:
        rows=client.table("cafe_tables").select("id,halls!inner(organization_id,location_id)").eq("id",table_id).eq("halls.organization_id",actor.organization_id).limit(1).execute().data
        if not rows:raise HTTPException(404,"Стол не найден")
        location(rows[0]["halls"]["location_id"])
