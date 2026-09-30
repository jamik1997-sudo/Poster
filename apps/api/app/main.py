from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from .config import settings
from .db import supabase
app=FastAPI(title="Poster POS API",version="0.1.0")
app.add_middleware(CORSMiddleware,allow_origins=settings.origins,allow_credentials=True,allow_methods=["*"],allow_headers=["*"])
@app.get("/health")
def health(): return {"status":"ok","service":"poster-api"}
@app.get("/api/products")
def products(organization_id:str):
    return supabase.table("products").select("id,name,price,cost,barcode,unit,active,category_id").eq("organization_id",organization_id).eq("active",True).execute().data
class ProductIn(BaseModel):
    organization_id:str; name:str; price:int=0; cost:int=0; barcode:str|None=None; unit:str="pcs"; category_id:str|None=None
@app.post("/api/products",status_code=201)
def create_product(body:ProductIn):
    data=body.model_dump(exclude_none=True)
    try: return supabase.table("products").insert(data).execute().data[0]
    except Exception as e: raise HTTPException(400,"Не удалось создать товар") from e
@app.get("/api/dashboard")
def dashboard(organization_id:str):
    sales=supabase.table("sales").select("total,created_at",count="exact").eq("organization_id",organization_id).eq("status","paid").execute()
    total=sum(int(x["total"]) for x in sales.data)
    return {"revenue":total,"checks":sales.count or len(sales.data)}
