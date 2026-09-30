from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Literal
from .config import settings
from .db import supabase

app=FastAPI(title="Poster POS API",version="0.2.0")
app.add_middleware(CORSMiddleware,allow_origins=settings.origins,allow_credentials=True,allow_methods=["*"],allow_headers=["*"])

@app.get("/health")
def health(): return {"status":"ok","service":"poster-api","version":"0.2.0"}

@app.get("/api/products")
def products(organization_id:str):
    return supabase.table("products").select("id,name,price,cost,barcode,unit,active,category_id").eq("organization_id",organization_id).eq("active",True).order("name").execute().data

class ProductIn(BaseModel):
    organization_id:str; name:str=Field(min_length=1,max_length=200); price:int=Field(default=0,ge=0); cost:int=Field(default=0,ge=0); barcode:str|None=None; unit:str="pcs"; category_id:str|None=None

@app.post("/api/products",status_code=201)
def create_product(body:ProductIn):
    try: return supabase.table("products").insert(body.model_dump(exclude_none=True)).execute().data[0]
    except Exception as e: raise HTTPException(400,"Не удалось создать товар") from e

@app.get("/api/stock")
def stock(organization_id:str):
    warehouses=supabase.table("warehouses").select("id,name").eq("organization_id",organization_id).execute().data
    result=[]
    for w in warehouses:
        balances=supabase.table("stock_balances").select("quantity,products(id,name,unit,barcode)").eq("warehouse_id",w["id"]).execute().data
        result.append({"warehouse":w,"items":balances})
    return result

@app.get("/api/sales")
def sales(organization_id:str,limit:int=100):
    return supabase.table("sales").select("id,receipt_no,status,total,discount,created_at").eq("organization_id",organization_id).order("created_at",desc=True).limit(min(limit,500)).execute().data

@app.get("/api/customers")
def customers(organization_id:str):
    return supabase.table("customers").select("*").eq("organization_id",organization_id).order("name").execute().data

@app.get("/api/dashboard")
def dashboard(organization_id:str):
    sales=supabase.table("sales").select("total,created_at",count="exact").eq("organization_id",organization_id).eq("status","paid").execute()
    total=sum(int(x["total"]) for x in sales.data)
    return {"revenue":total,"checks":sales.count or len(sales.data),"average_check":round(total/(sales.count or len(sales.data)),0) if (sales.count or len(sales.data)) else 0}

class SaleLine(BaseModel):
    product_id:str; name:str; quantity:float=Field(gt=0); unit_price:int=Field(ge=0); unit_cost:int=Field(default=0,ge=0); discount:int=Field(default=0,ge=0)
class PaymentIn(BaseModel):
    method:Literal["cash","card","other"]; amount:int=Field(ge=0)
class SaleIn(BaseModel):
    organization_id:str; location_id:str; shift_id:str|None=None; warehouse_id:str; customer_id:str|None=None; lines:list[SaleLine]; payments:list[PaymentIn]; discount:int=Field(default=0,ge=0)

@app.post("/api/sales",status_code=201)
def create_sale(body:SaleIn):
    if not body.lines: raise HTTPException(400,"Чек пуст")
    subtotal=sum(round(x.quantity*x.unit_price)-x.discount for x in body.lines)
    total=max(0,subtotal-body.discount)
    if sum(x.amount for x in body.payments)!=total: raise HTTPException(400,"Сумма оплат не совпадает с итогом чека")
    try:
        sale=supabase.table("sales").insert({"organization_id":body.organization_id,"location_id":body.location_id,"shift_id":body.shift_id,"customer_id":body.customer_id,"status":"draft","subtotal":subtotal,"discount":body.discount,"total":total}).execute().data[0]
        rows=[{"sale_id":sale["id"],"product_id":x.product_id,"name_snapshot":x.name,"quantity":x.quantity,"unit_price":x.unit_price,"unit_cost":x.unit_cost,"discount":x.discount,"line_total":round(x.quantity*x.unit_price)-x.discount} for x in body.lines]
        supabase.table("sale_items").insert(rows).execute()
        supabase.table("payments").insert([{"sale_id":sale["id"],"method":p.method,"amount":p.amount} for p in body.payments]).execute()
        # Posting is deliberately delegated to database transaction function.
        supabase.rpc("post_sale",{"p_sale":sale["id"],"p_warehouse":body.warehouse_id}).execute()
        return supabase.table("sales").select("*").eq("id",sale["id"]).single().execute().data
    except Exception as e:
        raise HTTPException(400,"Не удалось провести продажу") from e
