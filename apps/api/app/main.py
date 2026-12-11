import io
import json
import zipfile
import hashlib
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone

from fastapi import FastAPI, HTTPException, Depends, Header, Request, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field
from .config import settings
from .db import supabase
from .auth import Actor, require_actor, require_roles, require_user
from .location_scope import scoped_client
from .product_photos import MAX_BYTES, sign_photos, update_photo

app=FastAPI(title="Poster POS API",version="1.0.0")
app.add_middleware(CORSMiddleware,allow_origins=settings.origins,allow_credentials=True,allow_methods=["*"],allow_headers=["*"],expose_headers=["Content-Disposition"])

_rate_windows:dict[str,deque[float]]=defaultdict(deque)
_rate_lock=threading.Lock()
@app.middleware("http")
async def security_middleware(request:Request,call_next):
    try: content_length=int(request.headers.get("content-length") or 0)
    except ValueError: content_length=0
    if content_length>30*1024*1024:
        return Response("Request too large",status_code=413)
    if request.method not in ("GET","HEAD","OPTIONS"):
        auth=request.headers.get("authorization","")
        identity=hashlib.sha256(auth.encode()).hexdigest()[:24] if auth else (request.client.host if request.client else "unknown")
        strict=request.url.path.startswith(("/api/bootstrap","/api/pos/unlock"))
        limit,window=(10,60) if strict else (120,60)
        now=time.monotonic(); key=("strict:" if strict else "write:")+identity
        with _rate_lock:
            bucket=_rate_windows[key]
            while bucket and bucket[0]<now-window: bucket.popleft()
            if len(bucket)>=limit:
                return Response("Too many requests",status_code=429,headers={"Retry-After":"60"})
            bucket.append(now)
    if request.headers.get("content-type","").split(";")[0]=="application/json":
        try: request.state.payload=await request.json()
        except Exception: request.state.payload={}
    response=await call_next(request)
    response.headers["X-Content-Type-Options"]="nosniff"
    response.headers["X-Frame-Options"]="DENY"
    response.headers["Referrer-Policy"]="no-referrer"
    response.headers["Permissions-Policy"]="camera=(), microphone=(), geolocation=()"
    response.headers["Cache-Control"]="no-store" if request.url.path.startswith("/api/") else "no-cache"
    return response

@app.get("/health")
def health(): return {"status":"ok","service":"poster-api","version":"1.0.0"}

@app.get("/api/me")
def me(actor:Actor=Depends(require_actor)):
    return {"user_id":actor.user_id,"organization_id":actor.organization_id,"role":actor.role}

def _backup_org_rows(table:str,organization_id:str,columns:str="*"):
    rows=[]
    offset=0
    page_size=1000
    while True:
        page=supabase.table(table).select(columns).eq("organization_id",organization_id).range(offset,offset+page_size-1).execute().data or []
        rows.extend(page)
        if len(page)<page_size: break
        offset+=page_size
    return rows

def _backup_related_rows(table:str,column:str,ids:list[str],columns:str="*"):
    rows=[]
    for offset in range(0,len(ids),200):
        rows.extend(supabase.table(table).select(columns).in_(column,ids[offset:offset+200]).execute().data or [])
    return rows

@app.get("/api/backups/download")
def download_backup(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    organization_id=actor.organization_id
    direct_tables={
        "organization_limits":"*","organization_settings":"*","locations":"*","warehouses":"*",
        "categories":"*","products":"*","suppliers":"*","stock_docs":"*","stock_movements":"*",
        "inventory_docs":"*","production_docs":"*","shifts":"*","cash_movements":"*","sales":"*","finance_categories":"*","finance_accounts":"*",
        "loyalty_settings":"*","customers":"*","gift_certificates":"*","customer_groups":"*","customer_group_members":"*","loyalty_programs":"*",
        "promotions":"*","promotion_exclusions":"*","halls":"*","orders":"*","kitchen_tickets":"*",
        "modifier_groups":"*","memberships":"*","payroll_entries":"*","job_roles":"*","registers":"*","register_devices":"*","service_catalog":"*",
        "service_staff":"*","appointments":"*","data_imports":"*","audit_logs":"*",
        "integrations":"id,organization_id,provider,account_label,enabled,created_at,updated_at",
    }
    try:
        organization=db.table("organizations").select("*").eq("id",organization_id).single().execute().data
        data={"organizations":[organization] if organization else []}
        for table,columns in direct_tables.items():
            data[table]=_backup_org_rows(table,organization_id,columns)

        related={
            "cafe_tables":("hall_id",[x["id"] for x in data["halls"]]),
            "stock_doc_items":("document_id",[x["id"] for x in data["stock_docs"]]),
            "inventory_items":("inventory_id",[x["id"] for x in data["inventory_docs"]]),
            "sale_items":("sale_id",[x["id"] for x in data["sales"]]),
            "payments":("sale_id",[x["id"] for x in data["sales"]]),
            "order_items":("order_id",[x["id"] for x in data["orders"]]),
            "modifiers":("group_id",[x["id"] for x in data["modifier_groups"]]),
            "product_modifier_groups":("product_id",[x["id"] for x in data["products"]]),
            "recipes":("product_id",[x["id"] for x in data["products"]]),
            "membership_locations":("membership_id",[x["id"] for x in data["memberships"]]),
            "service_staff_catalog":("staff_id",[x["id"] for x in data["service_staff"]]),
            "stock_balances":("warehouse_id",[x["id"] for x in data["warehouses"]]),
        }
        for table,(column,ids) in related.items(): data[table]=_backup_related_rows(table,column,ids)
        data["recipe_items"]=_backup_related_rows("recipe_items","recipe_id",[x["id"] for x in data["recipes"]])
        data["profiles"]=_backup_related_rows("profiles","id",list({x["user_id"] for x in data["memberships"]}),"id,full_name,phone,created_at")
    except Exception as exc:
        raise HTTPException(500,"Не удалось сформировать резервную копию") from exc

    created_at=datetime.now(timezone.utc)
    manifest={
        "format":"poster-pos-backup","version":1,"created_at":created_at.isoformat(),
        "organization_id":organization_id,"contains_secrets":False,
        "tables":{table:len(rows) for table,rows in data.items()},
    }
    archive=io.BytesIO()
    with zipfile.ZipFile(archive,"w",zipfile.ZIP_DEFLATED) as output:
        output.writestr("manifest.json",json.dumps(manifest,ensure_ascii=False,indent=2,default=str))
        output.writestr("data.json",json.dumps(data,ensure_ascii=False,separators=(",",":"),default=str))
    body=archive.getvalue()
    filename=f"poster-backup-{created_at.strftime('%Y%m%d-%H%M%S')}.zip"
    try:
        db.table("audit_logs").insert({"organization_id":organization_id,"user_id":actor.user_id,"action":"backup.downloaded","entity_type":"organization","entity_id":organization_id,"details":{"bytes":len(body),"rows":sum(manifest["tables"].values())}}).execute()
    except Exception:
        pass
    return Response(body,media_type="application/zip",headers={"Content-Disposition":f'attachment; filename="{filename}"',"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"})

_RESTORE_TABLE_ORDER=[
    "loyalty_settings","locations","categories","suppliers","job_roles","customers","gift_certificates","customer_groups","loyalty_programs","finance_categories","finance_accounts",
    "promotions","service_catalog","warehouses","products","registers","register_devices","halls","modifier_groups",
    "memberships","payroll_entries","customer_group_members","promotion_exclusions","stock_docs","inventory_docs","production_docs",
    "shifts","sales","cafe_tables","orders","service_staff","appointments","stock_doc_items","inventory_items","stock_movements",
    "stock_balances","sale_items","payments","modifiers","product_modifier_groups","recipes",
    "recipe_items","order_items","kitchen_tickets","membership_locations","service_staff_catalog","cash_movements",
]

def _safe_backup_zip(raw:bytes):
    if len(raw)>25*1024*1024: raise HTTPException(413,"Файл backup больше 25 МБ")
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            names=set(archive.namelist())
            if names!={"manifest.json","data.json"}: raise HTTPException(400,"Неверный состав backup")
            if any(x.file_size>200*1024*1024 for x in archive.infolist()): raise HTTPException(413,"Распакованный backup слишком большой")
            manifest=json.loads(archive.read("manifest.json"))
            data=json.loads(archive.read("data.json"))
    except HTTPException: raise
    except Exception as exc: raise HTTPException(400,"Повреждённый ZIP backup") from exc
    if manifest.get("format")!="poster-pos-backup" or manifest.get("version")!=1 or not isinstance(data,dict):
        raise HTTPException(400,"Неподдерживаемый формат backup")
    total=0
    for table in _RESTORE_TABLE_ORDER:
        rows=data.get(table,[])
        if not isinstance(rows,list) or any(not isinstance(row,dict) for row in rows): raise HTTPException(400,f"Неверные данные: {table}")
        total+=len(rows)
    if total>200000: raise HTTPException(413,"В backup слишком много строк")
    return manifest,data,total

@app.post("/api/backups/restore")
def restore_backup(file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner")
    if not file.filename or not file.filename.lower().endswith(".zip"): raise HTTPException(400,"Выберите ZIP backup")
    manifest,data,total=_safe_backup_zip(file.file.read(25*1024*1024+1))
    organization_id=actor.organization_id
    populated=0
    for table in ("products","sales","orders","stock_docs","inventory_docs","customers","appointments"):
        result=db.table(table).select("id",count="exact").eq("organization_id",organization_id).limit(1).execute()
        populated+=result.count or len(result.data or [])
    if populated:
        raise HTTPException(409,"Восстановление разрешено только в пустую компанию")

    # A new company contains an empty default location and warehouse. Remove only
    # those bootstrap rows before restoring the original identifiers and links.
    default_warehouses=db.table("warehouses").select("*").eq("organization_id",organization_id).execute().data or []
    if default_warehouses: db.table("warehouses").delete().in_("id",[x["id"] for x in default_warehouses]).execute()
    default_locations=db.table("locations").select("*").eq("organization_id",organization_id).execute().data or []
    if default_locations: db.table("locations").delete().in_("id",[x["id"] for x in default_locations]).execute()

    inserted=[]
    skipped={"memberships":0,"payroll_entries":0,"membership_locations":0,"service_staff":0,"service_staff_catalog":0}
    existing_memberships={x["id"] for x in (db.table("memberships").select("id").eq("organization_id",organization_id).execute().data or [])}
    restorable_staff={x.get("id") for x in data.get("service_staff",[]) if x.get("membership_id") in existing_memberships}
    try:
        for table in _RESTORE_TABLE_ORDER:
            rows=[]
            for source in data.get(table,[]):
                row=dict(source)
                if table=="memberships":
                    skipped[table]+=1
                    continue
                if table=="payroll_entries" and row.get("membership_id") not in existing_memberships:
                    skipped[table]+=1
                    continue
                if table=="membership_locations" and row.get("membership_id") not in existing_memberships:
                    skipped[table]+=1
                    continue
                if table=="service_staff" and row.get("membership_id") not in existing_memberships:
                    skipped[table]+=1
                    continue
                if table=="appointments" and row.get("staff_id") not in restorable_staff:
                    continue
                if table=="service_staff_catalog" and row.get("staff_id") not in restorable_staff:
                    skipped[table]+=1
                    continue
                if "organization_id" in row: row["organization_id"]=organization_id
                if "created_by" in row: row["created_by"]=actor.user_id
                if "user_id" in row and table not in ("memberships",): row["user_id"]=actor.user_id
                rows.append(row)
            for offset in range(0,len(rows),250):
                batch=rows[offset:offset+250]
                db.table(table).insert(batch).execute()
                inserted.append((table,[x.get("id") for x in batch if x.get("id")]))
        settings_rows=data.get("organization_settings",[])
        if settings_rows:
            row=dict(settings_rows[0]); row["organization_id"]=organization_id
            db.table("organization_settings").upsert(row).execute()
    except Exception as exc:
        for table,ids in reversed(inserted):
            if ids:
                try: db.table(table).delete().in_("id",ids).execute()
                except Exception: pass
        try:
            if default_locations: db.table("locations").insert(default_locations).execute()
            if default_warehouses: db.table("warehouses").insert(default_warehouses).execute()
        except Exception: pass
        raise HTTPException(400,"Backup не восстановлен: данные не прошли проверку") from exc
    db.table("audit_logs").insert({"organization_id":organization_id,"user_id":actor.user_id,"action":"backup.restored","entity_type":"organization","entity_id":organization_id,"details":{"source_created_at":manifest.get("created_at"),"rows":total,"skipped":skipped}}).execute()
    return {"status":"restored","rows":total,"skipped":skipped}

@app.get("/api/products")
def products(include_inactive:bool=False,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    query=db.table("products").select("id,name,price,cost,barcode,unit,active,category_id,product_type,parent_product_id,variant_name,image_url,workshop_id,is_weighted,exclude_discounts,tax_rate,tax_name").eq("organization_id",actor.organization_id)
    if not include_inactive: query=query.eq("active",True)
    rows=query.order("name").execute().data
    return sign_photos(supabase,rows,actor.organization_id)

@app.post("/api/products/{product_id}/photo")
def product_photo_upload(product_id:str,file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    return update_photo(supabase,actor.organization_id,product_id,file.file.read(MAX_BYTES+1))

@app.delete("/api/products/{product_id}/photo")
def product_photo_delete(product_id:str,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    return update_photo(supabase,actor.organization_id,product_id,None)

class ProductIn(BaseModel):
    workshop_id:str|None=None
    is_weighted:bool=False
    exclude_discounts:bool=False
    tax_rate:float=Field(default=0,ge=0,le=100)
    tax_name:str=Field(default="НДС",min_length=1,max_length=40)
    organization_id:str
    name:str=Field(min_length=1,max_length=200)
    price:int=Field(default=0,ge=0)
    cost:int=Field(default=0,ge=0)
    barcode:str|None=None
    unit:str="pcs"
    category_id:str|None=None
    product_type:str="product"
    parent_product_id:str|None=None
    variant_name:str|None=Field(default=None,min_length=1,max_length=100)

class ProductVariantBundleIn(BaseModel):
    name:str=Field(min_length=1,max_length=100)
    price:int=Field(default=0,ge=0)
    cost:int=Field(default=0,ge=0)
    barcode:str|None=None

class ProductBundleIn(BaseModel):
    organization_id:str
    product:ProductIn
    variants:list[ProductVariantBundleIn]=Field(default_factory=list,max_length=100)

def _save_catalog_product(organization_id:str,product_id:str|None,values:dict):
    for key in ("name","price","cost","unit","product_type","active","variant_name","is_weighted","exclude_discounts","tax_rate","tax_name"):
        if key in values and values[key] is None:
            raise HTTPException(400,"Поле «"+key+"» не может быть пустым")
    values.pop("organization_id",None)
    try:
        return supabase.rpc("save_product_catalog_atomic",{"p_org":organization_id,"p_product":product_id,"p_values":values}).execute().data
    except Exception as exc:
        message=str(getattr(exc,"message",""))
        allowed=("Неверные данные товара","Товар не найден","Неверный тип позиции","Неверная единица измерения","Категория не принадлежит фирме","Нельзя изменить основной товар варианта","Неверный основной товар","Основной товар скрыт","Название варианта должно содержать от 1 до 100 символов","Такой вариант уже существует","Выберите основной товар","Товар с вариантами нельзя превратить в ингредиент или полуфабрикат","Название должно содержать от 1 до 200 символов")
        if message in allowed: raise HTTPException(400,message) from exc
        if str(getattr(exc,"code",""))=="23505": raise HTTPException(400,"Такой штрихкод уже используется") from exc
        raise HTTPException(400,"Не удалось сохранить товар") from exc

@app.post("/api/products",status_code=201)
def create_product(body:ProductIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    return _save_catalog_product(actor.organization_id,None,body.model_dump(exclude_none=True))

@app.post("/api/products/bundle",status_code=201)
def create_product_bundle(body:ProductBundleIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id or body.product.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    names=[x.name.strip().lower() for x in body.variants]
    if len(names)!=len(set(names)): raise HTTPException(400,"Названия модификаций не должны повторяться")
    product=body.product.model_dump(exclude_none=True); product.pop("organization_id",None)
    variants=[{"name":x.name.strip(),"variant_name":x.name.strip(),"price":x.price,"cost":x.cost,"barcode":x.barcode} for x in body.variants]
    try:
        return supabase.rpc("create_product_bundle_atomic",{"p_org":actor.organization_id,"p_values":product,"p_variants":variants}).execute().data
    except Exception as exc:
        message=str(getattr(exc,"message",""))
        allowed=("Неверные данные товара","Неверные модификации товара","Слишком много модификаций","Неверный тип позиции","Неверная единица измерения","Категория не принадлежит фирме","Неверный основной товар","Название варианта должно содержать от 1 до 100 символов","Такой вариант уже существует","Название должно содержать от 1 до 200 символов","Цех не принадлежит фирме")
        if message in allowed: raise HTTPException(400,message) from exc
        if str(getattr(exc,"code",""))=="23505": raise HTTPException(400,"Такой штрихкод уже используется") from exc
        raise HTTPException(400,"Не удалось сохранить товар и модификации") from exc

@app.get("/api/stock")
def stock(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    warehouses=db.table("warehouses").select("id,name").eq("organization_id",actor.organization_id).execute().data
    return [{"warehouse":w,"items":db.table("stock_balances").select("quantity,products(id,name,unit,barcode,product_type,cost,price,categories(name))").eq("warehouse_id",w["id"]).execute().data} for w in warehouses]

def _stock_excel_bytes(organization_id:str):
    warehouses=supabase.table("warehouses").select("id,name").eq("organization_id",organization_id).order("name").execute().data or []
    products=[]; offset=0
    while True:
        page=supabase.table("products").select("id,name,barcode,unit").eq("organization_id",organization_id).order("name").range(offset,offset+999).execute().data or []
        products.extend(page)
        if len(page)<1000: break
        offset+=1000
    if len(warehouses)*len(products)>10000: raise HTTPException(413,"В экспорте больше 10000 строк")
    balances={}
    for warehouse in warehouses:
        for row in supabase.table("stock_balances").select("product_id,quantity").eq("warehouse_id",warehouse["id"]).execute().data or []:
            balances[(warehouse["id"],row["product_id"])]=row["quantity"]
    from openpyxl import Workbook
    from openpyxl.styles import Alignment,Font,PatternFill
    workbook=Workbook(); sheet=workbook.active; sheet.title="Остатки"
    sheet.append(["Склад","Товар","Штрихкод","Ед. изм.","Остаток","ID склада","ID товара"])
    for warehouse in warehouses:
        for product in products:
            sheet.append([warehouse["name"],product["name"],product.get("barcode") or "",product.get("unit") or "pcs",balances.get((warehouse["id"],product["id"]),0),warehouse["id"],product["id"]])
    for cell in sheet[1]:
        cell.fill=PatternFill("solid",fgColor="1F4E78"); cell.font=Font(color="FFFFFF",bold=True); cell.alignment=Alignment(horizontal="center")
    sheet.freeze_panes="A2"; sheet.auto_filter.ref=f"A1:G{max(sheet.max_row,1)}"
    for column,width in {"A":24,"B":38,"C":20,"D":12,"E":14}.items(): sheet.column_dimensions[column].width=width
    sheet.column_dimensions["F"].hidden=True; sheet.column_dimensions["G"].hidden=True
    for cell in sheet["E"][1:]: cell.number_format="#,##0.###"
    output=io.BytesIO(); workbook.save(output)
    return output.getvalue(),len(warehouses)*len(products)

def _parse_stock_excel(raw:bytes):
    from decimal import Decimal,InvalidOperation
    from openpyxl import load_workbook
    try:
        sheet=load_workbook(io.BytesIO(raw),read_only=True,data_only=True).active
        values=sheet.iter_rows(values_only=True)
        headers=[str(x or "").strip().lower() for x in next(values)]
    except Exception as exc: raise HTTPException(400,"Не удалось прочитать Excel-файл") from exc
    required={"id склада","id товара","остаток"}
    if not required.issubset(set(headers)): raise HTTPException(400,"Сначала скачайте шаблон кнопкой «Экспорт Excel»")
    indexes={name:headers.index(name) for name in required}; rows=[]; pairs=set()
    for number,row in enumerate(values,start=2):
        warehouse_id=str(row[indexes["id склада"]] or "").strip(); product_id=str(row[indexes["id товара"]] or "").strip(); raw_quantity=row[indexes["остаток"]]
        if not warehouse_id and not product_id and raw_quantity in (None,""): continue
        try:
            quantity=Decimal(str(raw_quantity))
            if not quantity.is_finite() or quantity<0: raise InvalidOperation
        except (InvalidOperation,ValueError): raise HTTPException(400,f"Строка {number}: остаток должен быть числом от 0")
        pair=(warehouse_id,product_id)
        if not warehouse_id or not product_id or pair in pairs: raise HTTPException(400,f"Строка {number}: неверный или повторяющийся товар/склад")
        pairs.add(pair); rows.append({"warehouse_id":warehouse_id,"product_id":product_id,"quantity":str(quantity)})
        if len(rows)>10000: raise HTTPException(413,"В файле больше 10000 строк")
    if not rows: raise HTTPException(400,"В файле нет данных")
    return rows

@app.get("/api/stock/export")
def stock_export(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","storekeeper")
    body,count=_stock_excel_bytes(actor.organization_id)
    try: db.table("audit_logs").insert({"organization_id":actor.organization_id,"user_id":actor.user_id,"action":"stock.exported","entity_type":"organization","entity_id":actor.organization_id,"details":{"rows":count}}).execute()
    except Exception: pass
    return Response(body,media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",headers={"Content-Disposition":'attachment; filename="stock.xlsx"',"Cache-Control":"no-store"})

@app.post("/api/stock/import")
async def stock_import(file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    if not file.filename or not file.filename.lower().endswith((".xlsx",".xlsm")): raise HTTPException(400,"Выберите Excel-файл XLSX")
    raw=await file.read(10*1024*1024+1)
    if len(raw)>10*1024*1024: raise HTTPException(413,"Файл больше 10 МБ")
    rows=_parse_stock_excel(raw)
    if actor.location_ids is not None and any(r["warehouse_id"] not in (actor.warehouse_ids or ()) for r in rows): raise HTTPException(403,"Файл содержит склад недоступного филиала")
    try:
        imported=supabase.schema("private").rpc("import_stock_balances",{"p_org":actor.organization_id,"p_actor":actor.user_id,"p_rows":rows}).execute().data
    except Exception as exc: raise HTTPException(400,"Импорт не выполнен. Не меняйте скрытые ID склада и товара") from exc
    return {"ok":True,"imported":imported or 0}

@app.get("/api/reports/export")
def reports_export(view:str,date_from:str,date_to:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    from openpyxl import Workbook
    from openpyxl.styles import Alignment,Font,PatternFill
    workbook=Workbook(); sheet=workbook.active; sheet.title="Отчёт"
    if view=="shifts":
        sheet.append(["Открытие","Закрытие","Заведение","Статус","Начало","Конец"])
        rows=db.table("shifts").select("status,opened_at,closed_at,opening_cash,closing_cash,locations(name)").eq("organization_id",actor.organization_id).gte("opened_at",date_from).lt("opened_at",date_to).order("opened_at",desc=True).execute().data or []
        for row in rows: sheet.append([row["opened_at"],row.get("closed_at") or "",(row.get("locations") or {}).get("name",""),row["status"],row["opening_cash"],row.get("closing_cash") or 0])
    elif view=="transactions":
        sheet.append(["Чек","Дата","Статус","Скидка","Сумма"])
        rows=db.table("sales").select("receipt_no,created_at,status,discount,total").eq("organization_id",actor.organization_id).gte("created_at",date_from).lt("created_at",date_to).order("created_at",desc=True).execute().data or []
        for row in rows: sheet.append([row["receipt_no"],row["created_at"],row["status"],row["discount"],row["total"]])
    else:
        summary=report_summary(date_from,date_to,actor)
        if view in ("categories","workshops"):
            sheet.append(["Название","Количество","Себестоимость","Выручка","Прибыль"])
            for row in summary.get(view,[]): sheet.append([row["name"],row["quantity"],row["cost"],row["revenue"],row["revenue"]-row["cost"]])
        elif view=="employees":
            sheet.append(["Сотрудник","Чеки","Выручка","Средний чек"])
            for row in summary.get("employees",[]): sheet.append([row["name"],row["checks"],row["revenue"],row["avg_check"]])
        elif view=="payments":
            sheet.append(["Способ оплаты","Сумма"])
            for row in summary.get("payments",[]): sheet.append([row["method"],row["amount"]])
        elif view=="taxes":
            sheet.append(["Налог","Сумма"])
            for row in summary.get("taxes",[]): sheet.append([row["name"],row["amount"]])
        else:
            sheet.append(["Товар","Количество","Выручка"])
            for row in summary.get("top_products",[]): sheet.append([row["name"],row["quantity"],row["revenue"]])
    for cell in sheet[1]:
        cell.fill=PatternFill("solid",fgColor="1F4E78"); cell.font=Font(color="FFFFFF",bold=True); cell.alignment=Alignment(horizontal="center")
    sheet.freeze_panes="A2"; sheet.auto_filter.ref=f"A1:{chr(64+sheet.max_column)}{max(sheet.max_row,1)}"
    for column in sheet.columns:
        letter=column[0].column_letter; sheet.column_dimensions[letter].width=min(max(max(len(str(cell.value or "")) for cell in column)+2,12),40)
    output=io.BytesIO(); workbook.save(output)
    return Response(output.getvalue(),media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",headers={"Content-Disposition":f'attachment; filename="{view}.xlsx"',"Cache-Control":"no-store"})

@app.get("/api/sales")
def sales(limit:int=100,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("sales").select("id,receipt_no,status,total,discount,created_at").eq("organization_id",actor.organization_id).order("created_at",desc=True).limit(min(limit,500)).execute().data

@app.get("/api/reports/shifts")
def report_shifts(date_from:str,date_to:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    return db.table("shifts").select("id,status,opened_at,closed_at,opening_cash,closing_cash,closing_expected_cash,locations(name)").eq("organization_id",actor.organization_id).gte("opened_at",date_from).lt("opened_at",date_to).order("opened_at",desc=True).limit(500).execute().data

@app.get("/api/customers")
def customers(include_archived:bool=False,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    query=db.table("customers").select("*").eq("organization_id",actor.organization_id)
    if not include_archived: query=query.eq("active",True)
    return query.order("name").execute().data

class CustomerIn(BaseModel):
    organization_id:str; name:str=Field(min_length=1,max_length=160); phone:str|None=None; birthday:str|None=None
@app.post("/api/customers",status_code=201)
def customer_create(body:CustomerIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","cashier","seller")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    return supabase.rpc("customer_create_with_loyalty",{"p_org":actor.organization_id,"p_name":body.name,"p_phone":body.phone,"p_birthday":body.birthday,"p_actor":actor.user_id}).execute().data

class CustomerUpdate(BaseModel):
    organization_id:str
    name:str=Field(min_length=1,max_length=160)
    phone:str|None=None
    birthday:str|None=None

@app.patch("/api/customers/{customer_id}")
def customer_update(customer_id:str,body:CustomerUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    name=body.name.strip()
    if not name: raise HTTPException(400,"Введите имя клиента")
    if body.birthday:
        try: datetime.fromisoformat(body.birthday)
        except ValueError as exc: raise HTTPException(400,"Неверная дата рождения") from exc
    result=db.table("customers").update({"name":name,"phone":body.phone or None,"birthday":body.birthday or None}).eq("id",customer_id).eq("organization_id",actor.organization_id).execute().data
    if not result: raise HTTPException(404,"Клиент не найден")
    return result[0]

@app.get("/api/marketing")
def marketing(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    org=actor.organization_id
    return {
        "groups":db.table("customer_groups").select("*,customer_group_members(customer_id)").eq("organization_id",org).order("created_at",desc=True).execute().data,
        "programs":db.table("loyalty_programs").select("*").eq("organization_id",org).order("created_at",desc=True).execute().data,
        "promotions":db.table("promotions").select("*,promotion_exclusions(id,product_id,reason,products(name))").eq("organization_id",org).order("created_at",desc=True).execute().data,
    }

class CustomerGroupIn(BaseModel):
    organization_id:str; name:str=Field(min_length=1,max_length=120); min_spend:int=Field(default=0,ge=0); discount_percent:float=Field(default=0,ge=0,le=100)
    cashback_percent:float=Field(default=0,ge=0,le=100)
@app.post("/api/marketing/groups",status_code=201)
def marketing_group_create(body:CustomerGroupIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    return db.table("customer_groups").insert(body.model_dump()).execute().data[0]

class GroupMemberIn(BaseModel):
    organization_id:str; customer_id:str
@app.post("/api/marketing/groups/{group_id}/members",status_code=201)
def marketing_group_member(group_id:str,body:GroupMemberIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    group=db.table("customer_groups").select("id").eq("id",group_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    customer=db.table("customers").select("id").eq("id",body.customer_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not group or not customer: raise HTTPException(404,"Группа или клиент не найдены")
    return db.table("customer_group_members").upsert({"organization_id":actor.organization_id,"group_id":group_id,"customer_id":body.customer_id}).execute().data[0]

@app.delete("/api/marketing/groups/{group_id}/members/{customer_id}")
def marketing_group_member_delete(group_id:str,customer_id:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    group=db.table("customer_groups").select("id").eq("id",group_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    customer=db.table("customers").select("id").eq("id",customer_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not group or not customer: raise HTTPException(404,"Группа или клиент не найдены")
    db.table("customer_group_members").delete().eq("organization_id",actor.organization_id).eq("group_id",group_id).eq("customer_id",customer_id).execute()
    return {"ok":True}

class LoyaltyIn(BaseModel):
    organization_id:str; name:str=Field(min_length=1,max_length=120); program_type:str; value:float=Field(gt=0,le=100); min_order:int=Field(default=0,ge=0)
@app.post("/api/marketing/programs",status_code=201)
def marketing_program_create(body:LoyaltyIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.program_type not in ("discount","cashback"): raise HTTPException(400,"Неверный тип программы")
    return db.table("loyalty_programs").insert(body.model_dump()).execute().data[0]

class LoyaltySettingsIn(BaseModel):
    organization_id:str
    enabled:bool=False
    max_payment_percent:float=Field(default=50,ge=0,le=100)
    welcome_bonus:int=Field(default=0,ge=0,le=1000000000)
    automatic_groups:bool=False

@app.get("/api/marketing/loyalty-settings")
def loyalty_settings(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    rows=db.table("loyalty_settings").select("*").eq("organization_id",actor.organization_id).execute().data
    return rows[0] if rows else LoyaltySettingsIn(organization_id=actor.organization_id).model_dump()

@app.put("/api/marketing/loyalty-settings")
def loyalty_settings_save(body:LoyaltySettingsIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    return db.table("loyalty_settings").upsert(body.model_dump()).execute().data[0]

@app.get("/api/pos/loyalty-quote")
def loyalty_quote(customer_id:str,subtotal:int=0,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller","waiter")
    if subtotal<0 or subtotal>1000000000000: raise HTTPException(400,"Неверная сумма")
    customer=db.table("customers").select("id").eq("organization_id",actor.organization_id).eq("id",customer_id).execute().data
    if not customer: raise HTTPException(404,"Клиент не найден")
    return supabase.rpc("loyalty_quote",{"p_org":actor.organization_id,"p_customer":customer_id,"p_subtotal":subtotal}).execute().data

class PromotionIn(BaseModel):
    organization_id:str; name:str=Field(min_length=1,max_length=160); discount_percent:float=Field(gt=0,le=100); starts_at:str|None=None; ends_at:str|None=None
@app.post("/api/marketing/promotions",status_code=201)
def marketing_promotion_create(body:PromotionIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    try:
        start=datetime.fromisoformat(body.starts_at) if body.starts_at else None
        end=datetime.fromisoformat(body.ends_at) if body.ends_at else None
        if start and end and end.replace(tzinfo=None)<start.replace(tzinfo=None): raise ValueError()
    except ValueError as exc: raise HTTPException(400,"Проверьте период акции") from exc
    return db.table("promotions").insert(body.model_dump(exclude_none=True)).execute().data[0]

class ExclusionIn(BaseModel):
    organization_id:str; product_id:str; reason:str|None=None
@app.post("/api/marketing/promotions/{promotion_id}/exclusions",status_code=201)
def marketing_exclusion_create(promotion_id:str,body:ExclusionIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    promo=db.table("promotions").select("id").eq("id",promotion_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    product=db.table("products").select("id").eq("id",body.product_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not promo or not product: raise HTTPException(404,"Акция или товар не найдены")
    return db.table("promotion_exclusions").upsert({"organization_id":actor.organization_id,"promotion_id":promotion_id,"product_id":body.product_id,"reason":body.reason}).execute().data[0]

@app.delete("/api/marketing/promotions/{promotion_id}/exclusions/{exclusion_id}")
def marketing_exclusion_delete(promotion_id:str,exclusion_id:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    promo=db.table("promotions").select("id").eq("id",promotion_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not promo: raise HTTPException(404,"Акция не найдена")
    rows=db.table("promotion_exclusions").delete().eq("id",exclusion_id).eq("promotion_id",promotion_id).eq("organization_id",actor.organization_id).execute().data
    if not rows: raise HTTPException(404,"Исключение не найдено")
    return {"ok":True}

class MarketingStatusIn(BaseModel):
    organization_id:str
    active:bool|None=None
    name:str|None=Field(default=None,min_length=1,max_length=120)
    min_spend:int|None=Field(default=None,ge=0)
    discount_percent:float|None=Field(default=None,ge=0,le=100)
    cashback_percent:float|None=Field(default=None,ge=0,le=100)
    program_type:str|None=None
    value:float|None=Field(default=None,gt=0,le=100)
    min_order:int|None=Field(default=None,ge=0)
    starts_at:str|None=None
    ends_at:str|None=None

@app.patch("/api/marketing/{entity}/{entity_id}")
def marketing_status(entity:str,entity_id:str,body:MarketingStatusIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    table={"groups":"customer_groups","programs":"loyalty_programs","promotions":"promotions"}.get(entity)
    if not table: raise HTTPException(404)
    values=body.model_dump(exclude_unset=True);values.pop("organization_id",None)
    allowed={"groups":{"active","name","min_spend","discount_percent","cashback_percent"},"programs":{"active","name","program_type","value","min_order"},"promotions":{"active","name","discount_percent","starts_at","ends_at"}}[entity]
    if not values or set(values)-allowed: raise HTTPException(400,"Неверные поля записи")
    if any(v is None for k,v in values.items() if k not in ("starts_at","ends_at")): raise HTTPException(400,"Обязательное поле не заполнено")
    if "name" in values:
        values["name"]=values["name"].strip()
        if not values["name"]: raise HTTPException(400,"Введите название")
    if "program_type" in values and values["program_type"] not in ("discount","cashback"): raise HTTPException(400,"Неверный тип программы")
    existing=db.table(table).select("*").eq("id",entity_id).eq("organization_id",actor.organization_id).execute().data
    if not existing: raise HTTPException(404,"Запись не найдена")
    if entity=="promotions":
        combined={**existing[0],**values}
        try:
            start=datetime.fromisoformat(combined["starts_at"]) if combined.get("starts_at") else None
            end=datetime.fromisoformat(combined["ends_at"]) if combined.get("ends_at") else None
            if start and end and end.replace(tzinfo=None)<start.replace(tzinfo=None): raise ValueError()
        except ValueError as exc: raise HTTPException(400,"Проверьте период акции") from exc
    return db.table(table).update(values).eq("id",entity_id).eq("organization_id",actor.organization_id).execute().data[0]

@app.get("/api/dashboard")
def dashboard(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    result=db.table("sales").select("total",count="exact").eq("organization_id",actor.organization_id).eq("status","paid").execute()
    count=result.count or len(result.data)
    revenue=sum(int(row["total"]) for row in result.data)
    return {"revenue":revenue,"checks":count,"average_check":round(revenue/count) if count else 0}


class ShiftOpen(BaseModel):
    organization_id:str
    location_id:str
    opening_cash:int=Field(default=0,ge=0)

@app.get("/api/setup")
def setup(include_archived:bool=False,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    locations_query=db.table("locations").select("id,name,address,active").eq("organization_id",actor.organization_id)
    warehouses_query=db.table("warehouses").select("id,name,location_id,active").eq("organization_id",actor.organization_id)
    if not include_archived:
        locations_query=locations_query.eq("active",True);warehouses_query=warehouses_query.eq("active",True)
    locations=locations_query.order("name").execute().data
    warehouses=warehouses_query.order("name").execute().data
    shifts=db.table("shifts").select("id,location_id,opened_at,opening_cash").eq("organization_id",actor.organization_id).eq("status","open").execute().data
    return {"locations":locations,"warehouses":warehouses,"open_shifts":shifts}

@app.get("/api/organization")
def organization(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    row=db.table("organizations").select("id,name,business_type,plan_code,subscription_status,subscription_ends_at,trial_ends_at").eq("id",actor.organization_id).single().execute().data
    limits=db.table("organization_limits").select("max_locations,max_users,max_registers").eq("organization_id",actor.organization_id).single().execute().data
    row["limits"]=limits; return row

@app.get("/api/settings")
def organization_settings(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    rows=db.table("organization_settings").select("*").eq("organization_id",actor.organization_id).limit(1).execute().data
    if rows: return rows[0]
    return db.table("organization_settings").insert({"organization_id":actor.organization_id}).execute().data[0]

class OrdersSettings(BaseModel):
    auto_accept:bool=False; order_prefix:str=Field(default="",max_length=12); default_source:str="pos"
class DeliverySettings(BaseModel):
    enabled:bool=False; minimum_order:int=Field(default=0,ge=0); delivery_fee:int=Field(default=0,ge=0); radius_km:float=Field(default=0,ge=0,le=1000)
class SecuritySettings(BaseModel):
    require_manager_pin_for_refund:bool=True; idle_timeout_minutes:int=Field(default=30,ge=1,le=1440); require_strong_password:bool=True
class ReceiptSettings(BaseModel):
    seller_name:str=Field(default="",max_length=200)
    seller_tax_id:str=Field(default="",max_length=40)
    seller_address:str=Field(default="",max_length=300)
    header:str=Field(default="",max_length=160)
    address:str=Field(default="",max_length=300)
    phone:str=Field(default="",max_length=60)
    wifi_name:str=Field(default="",max_length=100)
    wifi_password:str=Field(default="",max_length=100)
    logo_url:str=Field(default="",max_length=2000)
    show_customer:bool=True
    paper_width:int=80; show_logo:bool=True; footer:str=Field(default="Спасибо за покупку!",max_length=300); print_automatically:bool=True
class CompanySettings(BaseModel):
    timezone:str=Field(default="Asia/Tashkent",max_length=100)
    currency:str=Field(default="UZS",max_length=3)
    language:str=Field(default="ru",max_length=5)
    legal_name:str=Field(default="",max_length=200)
    tax_id:str=Field(default="",max_length=40)
    address:str=Field(default="",max_length=300)
    phone:str=Field(default="",max_length=60)
    logo_url:str=Field(default="",max_length=2000)
class CashSettings(BaseModel):
    require_shift:bool=True
    allow_offline:bool=True
    open_drawer_after_payment:bool=False
    print_receipt_automatically:bool=True
    round_totals:bool=False
class AdministrationSettings(BaseModel):
    allow_negative_stock:bool=False
    allow_cashier_price_edit:bool=False
    production_on_sale:bool=True
    require_comment_for_cancellation:bool=True
class PaymentSettings(BaseModel):
    enabled_methods:list[str]=Field(default_factory=lambda:["cash","card","mixed"],min_length=1,max_length=3)
class OrganizationSettingsIn(BaseModel):
    organization_id:str
    orders:OrdersSettings
    delivery:DeliverySettings
    security:SecuritySettings
    receipt:ReceiptSettings
    company:CompanySettings=Field(default_factory=CompanySettings)
    cash:CashSettings=Field(default_factory=CashSettings)
    administration:AdministrationSettings=Field(default_factory=AdministrationSettings)
    payment:PaymentSettings=Field(default_factory=PaymentSettings)
@app.put("/api/settings")
def organization_settings_save(body:OrganizationSettingsIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.orders.default_source not in ("pos","web","delivery"): raise HTTPException(400,"Неверный источник заказа")
    if body.receipt.logo_url and not body.receipt.logo_url.startswith("https://"): raise HTTPException(400,"Логотип должен иметь HTTPS-адрес")
    if body.company.logo_url and not body.company.logo_url.startswith("https://"): raise HTTPException(400,"Логотип компании должен иметь HTTPS-адрес")
    if body.company.currency not in ("UZS","USD","EUR","RUB","KZT"): raise HTTPException(400,"Неподдерживаемая валюта")
    if body.company.language not in ("ru","uz","en"): raise HTTPException(400,"Неподдерживаемый язык")
    if "/" in body.company.timezone or body.company.timezone in ("UTC","Etc/UTC"):
        pass
    else:
        raise HTTPException(400,"Неверный часовой пояс")
    if body.receipt.paper_width not in (58,80): raise HTTPException(400,"Поддерживается чек 58 или 80 мм")
    allowed_methods={"cash","card","mixed"}
    if not body.payment.enabled_methods or not set(body.payment.enabled_methods).issubset(allowed_methods): raise HTTPException(400,"Неверные способы оплаты")
    from datetime import datetime,timezone
    values=body.model_dump(); values.pop("organization_id"); values["organization_id"]=actor.organization_id; values["updated_at"]=datetime.now(timezone.utc).isoformat()
    return db.table("organization_settings").upsert(values).execute().data[0]

class LocationIn(BaseModel):
    organization_id:str; name:str=Field(min_length=2,max_length=120); address:str|None=None
@app.post("/api/locations",status_code=201)
def location_create(body:LocationIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    limits=db.table("organization_limits").select("max_locations").eq("organization_id",actor.organization_id).single().execute().data
    current=db.table("locations").select("id",count="exact").eq("organization_id",actor.organization_id).eq("active",True).execute()
    if limits and (current.count or len(current.data))>=limits["max_locations"]: raise HTTPException(409,"Достигнут лимит филиалов")
    return db.table("locations").insert(body.model_dump(exclude_none=True)).execute().data[0]

class LocationUpdate(BaseModel):
    organization_id:str; name:str|None=Field(default=None,min_length=2,max_length=120); address:str|None=Field(default=None,max_length=300); active:bool|None=None
@app.patch("/api/locations/{location_id}")
def location_update(location_id:str,body:LocationUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor);require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    values=body.model_dump(exclude={"organization_id"},exclude_unset=True)
    if not values: raise HTTPException(400,"Нет изменений")
    if values.get("active") is False:
        opened=db.table("shifts").select("id").eq("organization_id",actor.organization_id).eq("location_id",location_id).eq("status","open").limit(1).execute().data
        if opened: raise HTTPException(409,"Сначала закройте кассовую смену")
    rows=db.table("locations").update(values).eq("id",location_id).eq("organization_id",actor.organization_id).execute().data
    if not rows: raise HTTPException(404,"Заведение не найдено")
    return rows[0]

class WarehouseIn(BaseModel):
    organization_id:str; location_id:str|None=None; name:str=Field(min_length=2,max_length=120)
@app.post("/api/warehouses",status_code=201)
def warehouse_create(body:WarehouseIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.location_id:
        valid=db.table("locations").select("id").eq("id",body.location_id).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
        if not valid: raise HTTPException(400,"Филиал не найден")
    return db.table("warehouses").insert(body.model_dump(exclude_none=True)).execute().data[0]

class WarehouseUpdate(BaseModel):
    organization_id:str; location_id:str|None=None; name:str|None=Field(default=None,min_length=2,max_length=120); active:bool|None=None
@app.patch("/api/warehouses/{warehouse_id}")
def warehouse_update(warehouse_id:str,body:WarehouseUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor);require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    values=body.model_dump(exclude={"organization_id"},exclude_unset=True)
    if not values: raise HTTPException(400,"Нет изменений")
    if "location_id" in values and values["location_id"]:
        location=db.table("locations").select("id").eq("id",values["location_id"]).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
        if not location: raise HTTPException(404,"Заведение не найдено")
    rows=db.table("warehouses").update(values).eq("id",warehouse_id).eq("organization_id",actor.organization_id).execute().data
    if not rows: raise HTTPException(404,"Склад не найден")
    return rows[0]

@app.post("/api/shifts",status_code=201)
def open_shift(body:ShiftOpen,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    exists=db.table("shifts").select("id,location_id,opening_cash").eq("organization_id",actor.organization_id).eq("location_id",body.location_id).eq("status","open").limit(1).execute().data
    if exists: return exists[0]
    return db.table("shifts").insert({"organization_id":actor.organization_id,"location_id":body.location_id,"opened_by":actor.user_id,"opening_cash":body.opening_cash}).execute().data[0]

class SaleLine(BaseModel):
    product_id:str
    quantity:float=Field(gt=0)
    discount:int=Field(default=0,ge=0)
    modifier_ids:list[str]=Field(default_factory=list,max_length=50)
class PaymentIn(BaseModel):
    method:str
    amount:int=Field(ge=0)
class SaleCreate(BaseModel):
    organization_id:str
    location_id:str
    warehouse_id:str
    shift_id:str|None=None
    customer_id:str|None=None
    certificate_id:str|None=None
    discount:int=Field(default=0,ge=0)
    lines:list[SaleLine]
    payments:list[PaymentIn]

@app.post("/api/sales",status_code=201)
def create_sale(body:SaleCreate,actor:Actor=Depends(require_actor),idempotency_key:str|None=Header(default=None,alias="Idempotency-Key")):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller","waiter")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    if idempotency_key and idempotency_key.startswith("posv2_"):
        try:
            return supabase.rpc("pos_checkout_once",{
                "p_key":idempotency_key,"p_org":actor.organization_id,"p_location":body.location_id,
                "p_warehouse":body.warehouse_id,"p_shift":body.shift_id,"p_customer":body.customer_id,
                "p_certificate":body.certificate_id,"p_discount":body.discount,
                "p_lines":[x.model_dump() for x in body.lines],
                "p_payments":[x.model_dump() for x in body.payments],"p_actor":actor.user_id,
            }).execute().data
        except Exception as exc:
            if getattr(exc,"code",None)=="22023":
                raise HTTPException(409,"Номер запроса уже использован для другого чека") from exc
            raise HTTPException(400,"Не удалось подтвердить чек. Проверьте очередь кассы") from exc
    try:
        if idempotency_key:
            cached=supabase.schema("private").rpc("reserve_idempotency",{"p_org":actor.organization_id,"p_key":idempotency_key}).execute().data
            if cached: return cached
        rpc="create_sale_with_certificate_atomic" if body.certificate_id else "create_sale_atomic"
        params={"p_org":actor.organization_id,"p_location":body.location_id,"p_warehouse":body.warehouse_id,"p_shift":body.shift_id,"p_customer":body.customer_id,"p_discount":body.discount,"p_lines":[x.model_dump() for x in body.lines],"p_actor":actor.user_id}
        if body.certificate_id:
            params["p_certificate"]=body.certificate_id
            sid=supabase.schema("private").rpc(rpc,params).execute().data
        else:
            params["p_payments"]=[x.model_dump() for x in body.payments]
            sid=supabase.rpc(rpc,params).execute().data
        result=db.table("sales").select("id,receipt_no,status,total,created_at").eq("id",sid).single().execute().data
        if idempotency_key: supabase.schema("private").rpc("finish_idempotency",{"p_org":actor.organization_id,"p_key":idempotency_key,"p_response":result}).execute()
        return result
    except Exception as exc:
        raise HTTPException(400,"Не удалось провести чек") from exc

class RefundIn(BaseModel):
    organization_id:str
    warehouse_id:str

@app.post("/api/sales/{sale_id}/refund")
def refund_sale(sale_id:str,body:RefundIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    settings=db.table("organization_settings").select("security").eq("organization_id",actor.organization_id).limit(1).execute().data
    manager_confirmation=bool(settings and settings[0].get("security",{}).get("require_manager_pin_for_refund",True))
    if manager_confirmation and actor.role not in ("owner","admin","manager"):
        raise HTTPException(403,"Возврат должен подтвердить менеджер")
    sale=db.table("sales").select("organization_id").eq("id",sale_id).single().execute().data
    if not sale or sale["organization_id"]!=actor.organization_id: raise HTTPException(404,"Чек не найден")
    try:
        supabase.rpc("pos_refund_locked",{"p_org":actor.organization_id,"p_sale":sale_id,"p_warehouse":body.warehouse_id,"p_actor":actor.user_id}).execute()
        return {"id":sale_id,"status":"refunded"}
    except Exception as exc:
        raise HTTPException(400,"Возврат не выполнен") from exc


class BootstrapIn(BaseModel):
    name:str=Field(min_length=2,max_length=120)
    location_name:str=Field(default="Главная точка",min_length=2,max_length=120)
    business_type:str="retail"

class FirstAdminIn(BaseModel):
    email:str=Field(min_length=5,max_length=254)
    password:str=Field(min_length=8,max_length=128)
    name:str=Field(min_length=2,max_length=120)
    location_name:str=Field(default="Главная точка",min_length=2,max_length=120)

@app.post("/api/bootstrap/first-admin",status_code=201)
def create_first_admin(body:FirstAdminIn):
    # One-time setup only: once any membership exists this route is permanently closed.
    existing=supabase.table("memberships").select("id",count="exact").limit(1).execute()
    if (existing.count or 0)>0 or existing.data:
        raise HTTPException(409,"Главный администратор уже создан")
    try:
        created=supabase.auth.admin.create_user({
            "email":body.email,
            "password":body.password,
            "email_confirm":True,
            "user_metadata":{"name":"Главный администратор"}
        })
        user=created.user
        if not user: raise RuntimeError("Пользователь не создан")
        try:
            result=supabase.schema("private").rpc("bootstrap_business",{
                "p_user":str(user.id),"p_name":body.name,"p_location":body.location_name
            }).execute().data
        except Exception:
            supabase.auth.admin.delete_user(str(user.id))
            raise
        return {"ok":True,"user_id":str(user.id),"business":result}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(400,"Не удалось создать главного администратора") from exc

@app.post("/api/bootstrap",status_code=201)
def bootstrap_business(body:BootstrapIn,user_id:str=Depends(require_user)):
    if body.business_type not in ("retail","cafe","services","hybrid"): raise HTTPException(400,"Неверный тип бизнеса")
    existing=supabase.table("memberships").select("organization_id").eq("user_id",user_id).eq("active",True).limit(1).execute().data
    if existing: raise HTTPException(409,"Бизнес уже настроен")
    try:
        result=supabase.schema("private").rpc("bootstrap_business",{"p_user":user_id,"p_name":body.name,"p_location":body.location_name}).execute().data
        if result:
            supabase.table("organizations").update({"business_type":body.business_type}).eq("id",result[0]["organization_id"]).execute()
        return result
    except Exception as exc:
        raise HTTPException(400,"Не удалось создать бизнес") from exc

class ShiftClose(BaseModel):
    organization_id:str
    closing_cash:int=Field(ge=0)
    expected_cash:int

@app.get("/api/shifts/{shift_id}/cash-summary")
def shift_cash_summary(shift_id:str,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","cashier","seller")
    rows=scoped_client(supabase,actor).table("shifts").select("id").eq("id",shift_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not rows: raise HTTPException(404,"Смена не найдена")
    return supabase.rpc("pos_shift_cash_summary",{
        "p_org":actor.organization_id,"p_shift":shift_id,"p_actor":actor.user_id,
    }).execute().data

@app.post("/api/shifts/{shift_id}/close")
def close_shift(shift_id:str,body:ShiftClose,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","cashier","seller")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    rows=scoped_client(supabase,actor).table("shifts").select("id").eq("id",shift_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not rows: raise HTTPException(404,"Смена не найдена")
    try:
        return supabase.rpc("pos_close_shift",{
            "p_org":actor.organization_id,"p_shift":shift_id,"p_actor":actor.user_id,
            "p_actual":body.closing_cash,"p_expected":body.expected_cash,
        }).execute().data
    except Exception as exc:
        if getattr(exc,"code",None)=="22023":
            raise HTTPException(409,"Сумма в кассе изменилась. Обновите сверку") from exc
        if getattr(exc,"message",None)=="Смена уже закрыта":
            raise HTTPException(409,"Смена уже закрыта") from exc
        raise HTTPException(400,"Не удалось закрыть смену") from exc


class CategoryIn(BaseModel):
    organization_id:str
    name:str=Field(min_length=1,max_length=120)
    category_type:str="product"

@app.get("/api/categories")
def categories(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("categories").select("*").eq("organization_id",actor.organization_id).order("sort_order").order("name").execute().data

@app.post("/api/categories",status_code=201)
def create_category(body:CategoryIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    if body.category_type not in ("product","ingredient"): raise HTTPException(400,"Неверный тип категории")
    name=body.name.strip()
    if not name: raise HTTPException(400,"Введите название категории")
    return db.table("categories").insert({"organization_id":actor.organization_id,"name":name,"category_type":body.category_type}).execute().data[0]

@app.patch("/api/categories/{category_id}")
def update_category(category_id:str,body:CategoryIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    if body.category_type not in ("product","ingredient"): raise HTTPException(400,"Неверный тип категории")
    name=body.name.strip()
    if not name: raise HTTPException(400,"Введите название категории")
    rows=db.table("categories").update({"name":name,"category_type":body.category_type}).eq("id",category_id).eq("organization_id",actor.organization_id).execute().data
    if not rows: raise HTTPException(404,"Категория не найдена")
    return rows[0]

class ProductUpdate(BaseModel):
    workshop_id:str|None=None
    is_weighted:bool|None=None
    exclude_discounts:bool|None=None
    tax_rate:float|None=Field(default=None,ge=0,le=100)
    tax_name:str|None=Field(default=None,min_length=1,max_length=40)
    organization_id:str
    name:str|None=Field(default=None,min_length=1,max_length=200)
    variant_name:str|None=Field(default=None,min_length=1,max_length=100)
    price:int|None=Field(default=None,ge=0)
    cost:int|None=Field(default=None,ge=0)
    barcode:str|None=None
    category_id:str|None=None
    active:bool|None=None
    product_type:str|None=None
    unit:str|None=None

@app.patch("/api/products/{product_id}")
def update_product(product_id:str,body:ProductUpdate,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    values=body.model_dump(exclude_unset=True); values.pop("organization_id",None)
    if not values: raise HTTPException(400,"Нет изменений")
    return _save_catalog_product(actor.organization_id,product_id,values)

class ReceiptItem(BaseModel):
    product_id:str
    quantity:float=Field(gt=0)
    unit_cost:int=Field(ge=0)
class ReceiptIn(BaseModel):
    organization_id:str
    warehouse_id:str
    supplier_id:str|None=None
    note:str|None=None
    items:list[ReceiptItem]

@app.post("/api/stock/receipts",status_code=201)
def create_receipt(body:ReceiptIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    if not body.items: raise HTTPException(400,"Пустой приход")
    try:
        did=supabase.rpc("post_stock_receipt_atomic",{"p_org":actor.organization_id,"p_warehouse":body.warehouse_id,"p_supplier":body.supplier_id,"p_note":body.note,"p_items":[x.model_dump() for x in body.items],"p_actor":actor.user_id}).execute().data
        return {"id":did,"status":"posted"}
    except Exception as exc: raise HTTPException(400,"Не удалось провести приход") from exc

class SupplierIn(BaseModel):
    organization_id:str; name:str=Field(min_length=1,max_length=160); phone:str|None=None; note:str|None=None
@app.get("/api/suppliers")
def suppliers(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("suppliers").select("*").eq("organization_id",actor.organization_id).eq("active",True).order("name").execute().data
@app.post("/api/suppliers",status_code=201)
def supplier_create(body:SupplierIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","storekeeper")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    return db.table("suppliers").insert(body.model_dump(exclude_none=True)).execute().data[0]

class StockOperationIn(BaseModel):
    organization_id:str; operation:str; warehouse_id:str; destination_warehouse_id:str|None=None; note:str|None=None; items:list[dict]=Field(min_length=1,max_length=500)
@app.post("/api/stock/operations",status_code=201)
def stock_operation(body:StockOperationIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.operation not in ("transfer","writeoff"): raise HTTPException(400,"Неверная операция")
    try:
        did=supabase.rpc("post_stock_operation_atomic",{"p_org":actor.organization_id,"p_type":body.operation,"p_warehouse":body.warehouse_id,"p_destination":body.destination_warehouse_id,"p_note":body.note,"p_items":body.items,"p_actor":actor.user_id}).execute().data
        return {"id":did,"status":"posted"}
    except Exception as exc: raise HTTPException(400,"Операция не проведена: проверьте остатки") from exc

class InventoryPostIn(BaseModel):
    organization_id:str; warehouse_id:str; note:str|None=None; items:list[dict]=Field(min_length=1,max_length=1000)
@app.post("/api/stock/inventory",status_code=201)
def inventory_post(body:InventoryPostIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper","cashier","seller")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    try:
        did=supabase.schema("private").rpc("submit_inventory_for_review",{"p_org":actor.organization_id,"p_warehouse":body.warehouse_id,"p_note":body.note,"p_items":body.items,"p_actor":actor.user_id}).execute().data
        return {"id":did,"status":"pending_review"}
    except Exception as exc: raise HTTPException(400,"Инвентаризация не отправлена менеджеру") from exc

@app.get("/api/stock/inventories")
def inventories(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("inventory_docs").select("id,status,note,created_at,submitted_at,reviewed_at,rejection_reason,created_by,reviewed_by,warehouses(name),inventory_items(expected_qty,actual_qty,products(name,unit))").eq("organization_id",actor.organization_id).order("created_at",desc=True).limit(200).execute().data

class InventoryReviewIn(BaseModel):
    organization_id:str; approve:bool; reason:str|None=Field(default=None,max_length=500)
@app.post("/api/stock/inventory/{inventory_id}/review")
def inventory_review(inventory_id:str,body:InventoryReviewIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    try:
        status=supabase.schema("private").rpc("review_inventory",{"p_org":actor.organization_id,"p_inventory":inventory_id,"p_approve":body.approve,"p_reason":body.reason,"p_actor":actor.user_id}).execute().data
        return {"id":inventory_id,"status":status}
    except Exception as exc: raise HTTPException(400,"Не удалось обработать инвентаризацию") from exc

@app.get("/api/stock/documents")
def stock_documents(limit:int=100,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("stock_docs").select("*,warehouses!stock_docs_warehouse_id_fkey(name),stock_doc_items(quantity,unit_cost,products(name))").eq("organization_id",actor.organization_id).order("created_at",desc=True).limit(min(limit,500)).execute().data

@app.get("/api/stock/journal/{section}")
def stock_journal(section:str,search:str="",warehouse_id:str|None=None,date_from:str|None=None,date_to:str|None=None,status:str="",offset:int=0,actor:Actor=Depends(require_actor)):
    require_roles(actor,*(("owner","admin","manager","storekeeper","cashier","seller") if section=="inventory" else ("owner","admin","manager","storekeeper")))
    if section not in ("supply","moving","waste","inventory"): raise HTTPException(400,"Неверный раздел")
    try:
        from datetime import datetime,timedelta
        start=datetime.strptime(date_from,"%Y-%m-%d").isoformat()+"+00:00" if date_from else None
        end=(datetime.strptime(date_to,"%Y-%m-%d")+timedelta(days=1)).isoformat()+"+00:00" if date_to else None
        if warehouse_id:
            from uuid import UUID
            warehouse_id=str(UUID(warehouse_id))
    except ValueError as exc: raise HTTPException(400,"Проверьте даты и склад") from exc
    params={"p_org":actor.organization_id,"p_section":section,"p_search":search[:200],"p_warehouse":warehouse_id or None,"p_from":start,"p_to":end,"p_status":status,"p_offset":max(0,offset)}
    if actor.location_ids is not None: params["p_allowed_warehouses"]=list(actor.warehouse_ids or ())
    return supabase.rpc("stock_document_journal_scoped" if actor.location_ids is not None else "stock_document_journal",params).execute().data

@app.get("/api/stock/movements")
def stock_movements(limit:int=200,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("stock_movements").select("id,movement_type,quantity,unit_cost,created_at,note,products(name),warehouses(name)").eq("organization_id",actor.organization_id).order("created_at",desc=True).limit(min(limit,1000)).execute().data

@app.get("/api/sales/{sale_id}")
def sale_detail(sale_id:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    rows=db.table("sales").select("*,sale_items(*),payments(*)").eq("id",sale_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not rows: raise HTTPException(404,"Чек не найден")
    return rows[0]

def _sales_summary(actor,date_from,date_to):
    params={"p_org":actor.organization_id,"p_from":date_from,"p_to":date_to}
    if actor.location_ids is not None:
        params["p_locations"]=list(actor.location_ids)
        return [supabase.rpc("sales_summary_scoped",params).execute().data]
    return supabase.rpc("sales_summary",params).execute().data

@app.get("/api/dashboard/summary")
def dashboard_summary(actor:Actor=Depends(require_actor)):
    from datetime import datetime,time,timezone
    now=datetime.now(timezone.utc); start=datetime.combine(now.date(),time.min,tzinfo=timezone.utc)
    rows=_sales_summary(actor,start.isoformat(),now.isoformat())
    return rows[0] if rows else {"revenue":0,"checks":0,"refunds":0,"avg_check":0,"gross_profit":0}

@app.get("/api/reports/summary")
def report_summary(date_from:str,date_to:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    rows=_sales_summary(actor,date_from,date_to)
    summary=rows[0] if rows else {"revenue":0,"checks":0,"refunds":0,"avg_check":0,"gross_profit":0}
    items=db.table("sale_items").select("product_id,name_snapshot,quantity,line_total,unit_cost,tax_name,tax_rate,tax_amount,products(category_id,workshop_id,categories(name),workshops(name)),sales!inner(organization_id,status,created_at)").eq("sales.organization_id",actor.organization_id).eq("sales.status","paid").gte("sales.created_at",date_from).lt("sales.created_at",date_to).execute().data
    grouped={}
    for item in items:
        key=item["product_id"]; row=grouped.setdefault(key,{"name":item["name_snapshot"],"quantity":0,"revenue":0})
        row["quantity"]+=float(item["quantity"]); row["revenue"]+=int(item["line_total"])
    summary["top_products"]=sorted(grouped.values(),key=lambda x:x["revenue"],reverse=True)[:20]
    category_totals={}; workshop_totals={}; tax_totals={}
    for item in items:
        product=item.get("products") or {}; category=(product.get("categories") or {}).get("name") or "Без категории"; workshop=(product.get("workshops") or {}).get("name") or "Без цеха"
        for target,key in ((category_totals,category),(workshop_totals,workshop)):
            row=target.setdefault(key,{"name":key,"quantity":0,"revenue":0,"cost":0})
            row["quantity"]+=float(item["quantity"]); row["revenue"]+=int(item["line_total"]); row["cost"]+=round(float(item["quantity"])*int(item.get("unit_cost") or 0))
        tax_key=f'{item.get("tax_name") or "Налог"} {float(item.get("tax_rate") or 0):g}%'
        tax_totals[tax_key]=tax_totals.get(tax_key,0)+int(item.get("tax_amount") or 0)
    summary["categories"]=sorted(category_totals.values(),key=lambda x:x["revenue"],reverse=True)
    summary["workshops"]=sorted(workshop_totals.values(),key=lambda x:x["revenue"],reverse=True)
    summary["taxes"]=[{"name":k,"amount":v} for k,v in sorted(tax_totals.items(),key=lambda x:x[1],reverse=True)]
    paid_sales=db.table("sales").select("created_by,total,created_at").eq("organization_id",actor.organization_id).eq("status","paid").gte("created_at",date_from).lt("created_at",date_to).execute().data
    employee_totals={}; daily_totals={}
    for sale in paid_sales:
        uid=sale.get("created_by"); row=employee_totals.setdefault(uid,{"user_id":uid,"checks":0,"revenue":0}); row["checks"]+=1; row["revenue"]+=int(sale["total"])
        date=str(sale["created_at"])[:10]; daily_totals[date]=daily_totals.get(date,0)+int(sale["total"])
    user_ids=[x for x in employee_totals if x]
    profiles=db.table("profiles").select("id,full_name").in_("id",user_ids).execute().data if user_ids else []
    profile_names={x["id"]:x.get("full_name") or "Сотрудник" for x in profiles}
    for uid,row in employee_totals.items(): row["name"]=profile_names.get(uid,"Сотрудник"); row["avg_check"]=round(row["revenue"]/row["checks"]) if row["checks"] else 0
    summary["employees"]=sorted(employee_totals.values(),key=lambda x:x["revenue"],reverse=True)
    summary["daily_sales"]=[{"date":k,"revenue":daily_totals[k]} for k in sorted(daily_totals)]
    methods=db.table("payments").select("method,amount,sales!inner(organization_id,status,created_at)").eq("sales.organization_id",actor.organization_id).eq("sales.status","paid").gte("sales.created_at",date_from).lt("sales.created_at",date_to).execute().data
    payment_totals={}
    for payment in methods: payment_totals[payment["method"]]=payment_totals.get(payment["method"],0)+int(payment["amount"])
    summary["payments"]=[{"method":k,"amount":v} for k,v in payment_totals.items()]
    movements=db.table("cash_movements").select("movement_type,amount,category,created_at").eq("organization_id",actor.organization_id).eq("status","posted").is_("transfer_id","null").gte("created_at",date_from).lt("created_at",date_to).execute().data
    excluded={x["name"] for x in db.table("finance_categories").select("name").eq("organization_id",actor.organization_id).eq("include_in_pnl",False).execute().data}
    pnl_movements=[x for x in movements if x.get("category") not in excluded]
    summary["pnl_income"]=sum(int(x["amount"]) for x in pnl_movements if x["movement_type"]=="income")
    summary["pnl_expense"]=sum(int(x["amount"]) for x in pnl_movements if x["movement_type"]=="expense")
    summary["cash_movements"]=movements
    summary["cash_income"]=sum(int(x["amount"]) for x in movements if x["movement_type"]=="income")
    summary["cash_expense"]=sum(int(x["amount"]) for x in movements if x["movement_type"]=="expense")
    return summary

class FinanceCategoryIn(BaseModel):
    organization_id:str; name:str=Field(min_length=1,max_length=100); kind:str
    show_on_pos:bool=True
    include_in_pnl:bool=True
@app.get("/api/finance/categories")
def finance_categories(surface:str|None=None,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller")
    query=db.table("finance_categories").select("*").eq("organization_id",actor.organization_id).eq("active",True)
    if surface=="pos" or actor.role in ("cashier","seller"): query=query.eq("show_on_pos",True)
    return query.order("name").execute().data
@app.post("/api/finance/categories",status_code=201)
def finance_category_create(body:FinanceCategoryIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id or body.kind not in ("income","expense"): raise HTTPException(400,"Неверная категория")
    return db.table("finance_categories").insert(body.model_dump()).execute().data[0]
class CashMovementIn(BaseModel):
    organization_id:str; shift_id:str|None=None; movement_type:str; amount:int=Field(gt=0); category:str|None=None; note:str|None=Field(default=None,max_length=500)
    account_id:str|None=None
@app.post("/api/finance/movements",status_code=201)
def finance_movement_create(body:CashMovementIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller")
    if body.organization_id!=actor.organization_id or body.movement_type not in ("income","expense"): raise HTTPException(400,"Неверная операция")
    if body.category:
        categories=db.table("finance_categories").select("id,kind,show_on_pos").eq("organization_id",actor.organization_id).eq("name",body.category).eq("active",True).execute().data
        if not any(c["kind"]==body.movement_type and (actor.role not in ("cashier","seller") or c["show_on_pos"]) for c in categories): raise HTTPException(400,"Категория недоступна для этой операции")
    if body.account_id:
        valid=db.table("finance_accounts").select("id").eq("id",body.account_id).eq("organization_id",actor.organization_id).eq("active",True).execute().data
        if not valid: raise HTTPException(400,"Счёт недоступен")
    if body.shift_id:
        valid=db.table("shifts").select("id").eq("id",body.shift_id).eq("organization_id",actor.organization_id).execute().data
        if not valid: raise HTTPException(400,"Смена не найдена")
        if body.account_id: raise HTTPException(400,"Операцию по счёту нельзя включить в кассу смены")
        try:
            return supabase.rpc("pos_record_shift_cash",{
                "p_org":actor.organization_id,"p_shift":body.shift_id,"p_actor":actor.user_id,
                "p_kind":body.movement_type,"p_amount":body.amount,"p_category":body.category,"p_note":body.note,
            }).execute().data
        except Exception as exc:
            raise HTTPException(400,"Не удалось сохранить операцию открытой смены") from exc
    values=body.model_dump(); values["created_by"]=actor.user_id
    return db.table("cash_movements").insert(values).execute().data[0]


class FinanceAccountIn(BaseModel):
    organization_id:str
    name:str=Field(min_length=1,max_length=120)
    account_type:str="cash"
    opening_balance:int=0

@app.get("/api/finance/accounts")
def finance_accounts_list(actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","cashier","seller")
    accounts=_all_rows('finance_accounts', actor.organization_id, 'id,name,account_type,opening_balance,active,created_at', actor=actor)
    changes={}
    for row in _all_rows('cash_movements', actor.organization_id, 'account_id,movement_type,amount,status', actor=actor):
        key=row.get("account_id") if row.get("status","posted")=="posted" else None
        if key: changes[key]=changes.get(key,0)+(int(row["amount"]) if row["movement_type"] in ("income","deposit") else -int(row["amount"]))
    return [{**x,"balance":int(x["opening_balance"])+changes.get(x["id"],0)} for x in accounts]

@app.post("/api/finance/accounts",status_code=201)
def finance_account_create(body:FinanceAccountIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    name=body.name.strip()
    if not name or body.account_type not in ("cash","bank"): raise HTTPException(400,"Проверьте название и тип счёта")
    try:
        return db.table("finance_accounts").insert({"organization_id":actor.organization_id,"name":name,"account_type":body.account_type,"opening_balance":body.opening_balance}).execute().data[0]
    except Exception as exc: raise HTTPException(400,"Не удалось создать счёт. Возможно, название уже используется.") from exc

class FinanceAccountUpdate(BaseModel):
    organization_id:str
    name:str|None=Field(default=None,min_length=1,max_length=120)
    account_type:str|None=None
    active:bool|None=None

@app.patch("/api/finance/accounts/{account_id}")
def finance_account_update(account_id:str,body:FinanceAccountUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    changes=body.model_dump(exclude_unset=True);changes.pop("organization_id",None)
    if not changes or any(v is None for v in changes.values()): raise HTTPException(400,"Нет корректных изменений")
    if "name" in changes:
        changes["name"]=changes["name"].strip()
        if not changes["name"]: raise HTTPException(400,"Введите название")
    if "account_type" in changes and changes["account_type"] not in ("cash","bank"): raise HTTPException(400,"Неверный тип счёта")
    try: result=db.table("finance_accounts").update(changes).eq("id",account_id).eq("organization_id",actor.organization_id).execute().data
    except Exception as exc: raise HTTPException(400,"Не удалось сохранить счёт. Проверьте уникальность названия.") from exc
    if not result: raise HTTPException(404,"Счёт не найден")
    return result[0]

@app.get("/api/finance/accounts/export")
def finance_accounts_export(actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    accounts=finance_accounts_list(actor)
    return _excel_response("Счета",["ID","Название","Тип","Начальный остаток","Баланс"],[[x["id"],x["name"],"Наличные" if x["account_type"]=="cash" else "Банковский счёт",x["opening_balance"],x["balance"]] for x in accounts],"finance_accounts.xlsx")

@app.get("/api/finance/movements")
def finance_movements_list(date_from:str|None=None,date_to:str|None=None,offset:int=0,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    query=db.table("cash_movements").select("id,movement_type,amount,category,note,account_id,created_at,status,transfer_id,stock_document_id,shift_id").eq("organization_id",actor.organization_id)
    if date_from: query=query.gte("created_at",date_from+"T00:00:00+00:00")
    if date_to: query=query.lte("created_at",date_to+"T23:59:59.999999+00:00")
    return query.order("created_at",desc=True).range(max(0,offset),max(0,offset)+99).execute().data

class HallIn(BaseModel):
    organization_id:str; location_id:str; name:str=Field(min_length=1,max_length=100)
@app.get("/api/cafe/halls")
def cafe_halls(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("halls").select("*,cafe_tables(*)").eq("organization_id",actor.organization_id).execute().data
@app.post("/api/cafe/halls",status_code=201)
def cafe_hall_create(body:HallIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    return db.table("halls").insert(body.model_dump()).execute().data[0]

class HallUpdate(BaseModel):
    organization_id:str; name:str=Field(min_length=1,max_length=100)
@app.patch("/api/cafe/halls/{hall_id}")
def cafe_hall_update(hall_id:str,body:HallUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    rows=db.table("halls").update({"name":body.name}).eq("id",hall_id).eq("organization_id",actor.organization_id).execute().data
    if not rows: raise HTTPException(404,"Зал не найден")
    return rows[0]

class TableIn(BaseModel):
    organization_id:str; hall_id:str; name:str=Field(min_length=1,max_length=100); seats:int=Field(default=4,ge=1,le=100)
@app.post("/api/cafe/tables",status_code=201)
def cafe_table_create(body:TableIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    hall=db.table("halls").select("id").eq("id",body.hall_id).eq("organization_id",actor.organization_id).execute().data
    if not hall: raise HTTPException(404,"Зал не найден")
    return db.table("cafe_tables").insert({"hall_id":body.hall_id,"name":body.name,"seats":body.seats}).execute().data[0]

class TableUpdate(BaseModel):
    organization_id:str; name:str|None=Field(default=None,min_length=1,max_length=100); seats:int|None=Field(default=None,ge=1,le=100); active:bool|None=None
@app.patch("/api/cafe/tables/{table_id}")
def cafe_table_update(table_id:str,body:TableUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    valid=db.table("cafe_tables").select("id,halls!inner(organization_id)").eq("id",table_id).eq("halls.organization_id",actor.organization_id).execute().data
    if not valid: raise HTTPException(404,"Стол не найден")
    data=body.model_dump(exclude={"organization_id"},exclude_none=True)
    return db.table("cafe_tables").update(data).eq("id",table_id).execute().data[0]

class OrderIn(BaseModel):
    organization_id:str; location_id:str; table_id:str|None=None; guest_count:int=1
@app.get("/api/cafe/orders")
def cafe_orders(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("orders").select("*,order_items(*)").eq("organization_id",actor.organization_id).in_("status",["open","sent","ready"]).order("created_at").execute().data
@app.post("/api/cafe/orders",status_code=201)
def cafe_order_create(body:OrderIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller","waiter")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.guest_count<1 or body.guest_count>100: raise HTTPException(400,"Неверное число гостей")
    if body.table_id:
        table=db.table("cafe_tables").select("id,halls!inner(organization_id,location_id)").eq("id",body.table_id).eq("active",True).eq("halls.organization_id",actor.organization_id).eq("halls.location_id",body.location_id).execute().data
        if not table: raise HTTPException(404,"Стол не найден")
        occupied=db.table("orders").select("id").eq("table_id",body.table_id).in_("status",["open","sent","ready"]).limit(1).execute().data
        if occupied: raise HTTPException(409,"Стол уже занят")
    return db.table("orders").insert({"organization_id":actor.organization_id,"location_id":body.location_id,"table_id":body.table_id,"guest_count":body.guest_count,"waiter_id":actor.user_id}).execute().data[0]

class OrderUpdate(BaseModel):
    organization_id:str; guest_count:int|None=Field(default=None,ge=1,le=100); note:str|None=Field(default=None,max_length=500)
@app.patch("/api/cafe/orders/{order_id}")
def cafe_order_update(order_id:str,body:OrderUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller","waiter")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    data=body.model_dump(exclude={"organization_id"},exclude_none=True)
    if not data: raise HTTPException(400,"Нет изменений")
    rows=db.table("orders").update(data).eq("id",order_id).eq("organization_id",actor.organization_id).in_("status",["open","sent","ready"]).execute().data
    if not rows: raise HTTPException(404,"Заказ не найден")
    return rows[0]

class OrderItemIn(BaseModel):
    organization_id:str
    product_id:str
    quantity:float=Field(gt=0)
    modifier_ids:list[str]=Field(default_factory=list)
    note:str|None=None
@app.post("/api/cafe/orders/{order_id}/items",status_code=201)
def cafe_order_item(order_id:str,body:OrderItemIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller","waiter")
    if body.organization_id != actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    order=db.table("orders").select("id,organization_id,status").eq("id",order_id).eq("organization_id",actor.organization_id).execute().data
    product=db.table("products").select("id,name,price").eq("id",body.product_id).eq("organization_id",actor.organization_id).eq("active",True).execute().data
    if not order or not product: raise HTTPException(404)
    if order[0]["status"] not in ("open","sent"): raise HTTPException(409,"Заказ уже закрыт")
    selected=[]
    if body.modifier_ids:
        selected=db.table("modifiers").select("id,name,price_delta,group_id,modifier_groups!inner(organization_id,min_select,max_select,required)").in_("id",body.modifier_ids).eq("active",True).eq("modifier_groups.organization_id",actor.organization_id).execute().data
        if len(selected)!=len(set(body.modifier_ids)): raise HTTPException(400,"Недопустимый модификатор")
        linked=db.table("product_modifier_groups").select("group_id").eq("product_id",body.product_id).execute().data
        allowed={x["group_id"] for x in linked}
        if any(x["group_id"] not in allowed for x in selected): raise HTTPException(400,"Модификатор не привязан к товару")
    linked_groups=db.table("product_modifier_groups").select("group_id,modifier_groups(required,min_select,max_select)").eq("product_id",body.product_id).execute().data
    counts={g:sum(1 for x in selected if x["group_id"]==g) for g in {x["group_id"] for x in selected}}
    for link in linked_groups:
        cfg=link.get("modifier_groups") or {}; count=counts.get(link["group_id"],0)
        if count<int(cfg.get("min_select") or 0) or count>int(cfg.get("max_select") or 1): raise HTTPException(400,"Неверное количество модификаторов")
    p=product[0]; extra=sum(int(x["price_delta"]) for x in selected)
    snapshot=[{"id":x["id"],"name":x["name"],"price_delta":x["price_delta"]} for x in selected]
    return db.table("order_items").insert({"order_id":order_id,"product_id":p["id"],"name_snapshot":p["name"],"quantity":body.quantity,"unit_price":p["price"],"modifiers":snapshot,"note":body.note,"line_total":round(body.quantity*(p["price"]+extra))}).execute().data[0]

class OrderItemUpdate(BaseModel):
    organization_id:str; quantity:float|None=Field(default=None,gt=0); note:str|None=Field(default=None,max_length=500); cancelled:bool=False
@app.patch("/api/cafe/orders/{order_id}/items/{item_id}")
def cafe_order_item_update(order_id:str,item_id:str,body:OrderItemUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller","waiter")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    order=db.table("orders").select("id").eq("id",order_id).eq("organization_id",actor.organization_id).in_("status",["open","sent","ready"]).execute().data
    item=db.table("order_items").select("id,unit_price,modifiers").eq("id",item_id).eq("order_id",order_id).execute().data
    if not order or not item: raise HTTPException(404,"Позиция не найдена")
    data={}
    if body.cancelled: data["status"]="cancelled"
    if body.quantity is not None:
        extra=sum(int(x.get("price_delta",0)) for x in (item[0].get("modifiers") or [])); data.update({"quantity":body.quantity,"line_total":round(body.quantity*(int(item[0]["unit_price"])+extra))})
    if body.note is not None: data["note"]=body.note
    if not data: raise HTTPException(400,"Нет изменений")
    return db.table("order_items").update(data).eq("id",item_id).execute().data[0]

class OrderTransfer(BaseModel): organization_id:str; table_id:str
@app.post("/api/cafe/orders/{order_id}/transfer")
def cafe_order_transfer(order_id:str,body:OrderTransfer,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","cashier","seller","waiter")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    try: return {"id":supabase.rpc("transfer_cafe_order_atomic",{"p_org":actor.organization_id,"p_order":order_id,"p_table":body.table_id,"p_actor":actor.user_id}).execute().data}
    except Exception as exc: raise HTTPException(409,"Не удалось перенести заказ") from exc

class OrderSplit(BaseModel): organization_id:str; item_ids:list[str]=Field(min_length=1); table_id:str|None=None
@app.post("/api/cafe/orders/{order_id}/split",status_code=201)
def cafe_order_split(order_id:str,body:OrderSplit,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","cashier","seller","waiter")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    try: return {"id":supabase.rpc("split_cafe_order_atomic",{"p_org":actor.organization_id,"p_order":order_id,"p_item_ids":body.item_ids,"p_table":body.table_id,"p_actor":actor.user_id}).execute().data}
    except Exception as exc: raise HTTPException(409,"Не удалось разделить заказ") from exc

class OrderCancel(BaseModel): organization_id:str; reason:str=Field(min_length=2,max_length=300)
@app.post("/api/cafe/orders/{order_id}/cancel")
def cafe_order_cancel(order_id:str,body:OrderCancel,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    rows=db.table("orders").update({"status":"cancelled","note":body.reason}).eq("id",order_id).eq("organization_id",actor.organization_id).in_("status",["open","sent","ready"]).execute().data
    if not rows: raise HTTPException(404,"Заказ не найден")
    db.table("order_items").update({"status":"cancelled"}).eq("order_id",order_id).execute()
    db.table("kitchen_tickets").update({"status":"cancelled"}).eq("order_id",order_id).execute()
    return rows[0]

@app.post("/api/cafe/orders/{order_id}/send")
def cafe_send(order_id:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller","waiter")
    o=db.table("orders").select("*").eq("id",order_id).eq("organization_id",actor.organization_id).execute().data
    if not o: raise HTTPException(404)
    existing=db.table("kitchen_tickets").select("*").eq("order_id",order_id).in_("status",["new","cooking","ready"]).limit(1).execute().data
    if existing: return existing[0]
    db.table("order_items").update({"status":"sent"}).eq("order_id",order_id).eq("status","new").execute()
    ticket=db.table("kitchen_tickets").insert({"organization_id":actor.organization_id,"location_id":o[0]["location_id"],"order_id":order_id}).execute().data[0]
    db.table("orders").update({"status":"sent"}).eq("id",order_id).execute()
    return ticket

@app.get("/api/kds")
def kds(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("kitchen_tickets").select("*,orders(*,order_items(*))").eq("organization_id",actor.organization_id).in_("status",["new","cooking","ready"]).order("created_at").execute().data
class KdsStatus(BaseModel):
    organization_id:str; status:str
@app.patch("/api/kds/{ticket_id}")
def kds_status(ticket_id:str,body:KdsStatus,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","waiter")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.status not in ("new","cooking","ready","served"): raise HTTPException(400)
    ticket=db.table("kitchen_tickets").select("id,order_id").eq("id",ticket_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not ticket: raise HTTPException(404,"Тикет не найден")
    rows=db.table("kitchen_tickets").update({"status":body.status}).eq("id",ticket_id).execute().data
    if not rows: raise HTTPException(404,"Тикет не найден")
    item_status={"new":"sent","cooking":"cooking","ready":"ready","served":"served"}[body.status]
    db.table("order_items").update({"status":item_status}).eq("order_id",ticket[0]["order_id"]).neq("status","cancelled").execute()
    if body.status in ("ready","served"):
        db.table("orders").update({"status":"ready"}).eq("id",ticket[0]["order_id"]).execute()
    return rows[0]

class ProductionIn(BaseModel):
    organization_id:str; warehouse_id:str; product_id:str; quantity:float=Field(gt=0)
@app.post("/api/production",status_code=201)
def production(body:ProductionIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    did=supabase.rpc("produce_atomic",{"p_org":actor.organization_id,"p_warehouse":body.warehouse_id,"p_product":body.product_id,"p_qty":body.quantity,"p_actor":actor.user_id}).execute().data
    return {"id":did,"status":"posted"}

class ConversionIn(BaseModel):
    organization_id:str; warehouse_id:str; source_product_id:str; source_quantity:float=Field(gt=0); product_id:str; quantity:float=Field(gt=0); operation_type:str; note:str|None=Field(default=None,max_length=500)
@app.post("/api/production/conversion",status_code=201)
def production_conversion(body:ConversionIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.operation_type not in ("packing","reprocessing"): raise HTTPException(400,"Неверный тип переработки")
    try:
        did=supabase.schema("private").rpc("post_conversion_atomic",{"p_org":actor.organization_id,"p_warehouse":body.warehouse_id,"p_source":body.source_product_id,"p_source_qty":body.source_quantity,"p_product":body.product_id,"p_quantity":body.quantity,"p_type":body.operation_type,"p_note":body.note,"p_actor":actor.user_id}).execute().data
        return {"id":did,"status":"posted"}
    except Exception as exc: raise HTTPException(400,"Не удалось провести переработку: проверьте остаток и товары") from exc

class PayrollIn(BaseModel):
    organization_id:str; membership_id:str; period_start:str; period_end:str; base_salary:int=Field(ge=0); bonus:int=Field(default=0,ge=0); deductions:int=Field(default=0,ge=0); note:str|None=Field(default=None,max_length=500)
@app.get("/api/payroll")
def payroll(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    rows=db.table("payroll_entries").select("*,memberships!inner(user_id,organization_id)").eq("organization_id",actor.organization_id).order("period_start",desc=True).execute().data
    ids=[x["memberships"]["user_id"] for x in rows]
    profiles=db.table("profiles").select("id,full_name").in_("id",ids).execute().data if ids else []
    names={x["id"]:x["full_name"] for x in profiles}
    for row in rows: row["employee_name"]=names.get(row["memberships"]["user_id"],"Сотрудник")
    return rows
@app.post("/api/payroll",status_code=201)
def payroll_create(body:PayrollIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    member=db.table("memberships").select("id").eq("id",body.membership_id).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
    if not member: raise HTTPException(404,"Сотрудник не найден")
    values=body.model_dump(); values["created_by"]=actor.user_id
    try: return db.table("payroll_entries").insert(values).execute().data[0]
    except Exception as exc: raise HTTPException(409,"Начисление за этот период уже существует") from exc
class PayrollStatus(BaseModel):
    organization_id:str; status:str|None=None; base_salary:int|None=Field(default=None,ge=0); bonus:int|None=Field(default=None,ge=0); deductions:int|None=Field(default=None,ge=0); note:str|None=Field(default=None,max_length=500)
@app.patch("/api/payroll/{entry_id}")
def payroll_status(entry_id:str,body:PayrollStatus,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    current=db.table("payroll_entries").select("*").eq("id",entry_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not current: raise HTTPException(404,"Начисление не найдено")
    row=current[0]; data={}
    for field in ("base_salary","bonus","deductions","note"):
        value=getattr(body,field)
        if value is not None: data[field]=value
    if any(x in data for x in ("base_salary","bonus","deductions","note")) and row["status"]!="draft": raise HTTPException(409,"Изменять можно только черновик")
    if body.status is not None:
        transitions={"draft":"approved","approved":"paid"}
        if body.status!=row["status"] and transitions.get(row["status"])!=body.status: raise HTTPException(409,"Статус можно менять только: черновик → утверждено → выплачено")
        data["status"]=body.status; data["paid_at"]=datetime.now(timezone.utc).isoformat() if body.status=="paid" else row.get("paid_at")
    if not data: raise HTTPException(400,"Нет изменений")
    return db.table("payroll_entries").update(data).eq("id",entry_id).eq("organization_id",actor.organization_id).execute().data[0]

@app.delete("/api/payroll/{entry_id}")
def payroll_delete(entry_id:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor); require_roles(actor,"owner","admin")
    rows=db.table("payroll_entries").delete().eq("id",entry_id).eq("organization_id",actor.organization_id).eq("status","draft").execute().data
    if not rows: raise HTTPException(409,"Удалить можно только черновик")
    return {"ok":True}

@app.get("/api/payroll/export")
def payroll_export(actor:Actor=Depends(require_actor)):
    rows=payroll(actor)
    return _excel_response("Зарплата",["Сотрудник","Начало","Конец","Оклад","Премия","Удержания","К выплате","Статус","Комментарий"],[[x["employee_name"],x["period_start"],x["period_end"],x["base_salary"],x["bonus"],x["deductions"],x["base_salary"]+x["bonus"]-x["deductions"],x["status"],x.get("note") or ""] for x in rows],"payroll.xlsx")

class CertificateIn(BaseModel):
    organization_id:str; code:str=Field(min_length=3,max_length=64); balance:int=Field(gt=0); expires_at:str|None=None; customer_id:str|None=None
@app.get("/api/certificates")
def certificates(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("gift_certificates").select("*,customers(name,phone)").eq("organization_id",actor.organization_id).order("created_at",desc=True).execute().data
@app.post("/api/certificates",status_code=201)
def certificate_create(body:CertificateIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.customer_id:
        exists=db.table("customers").select("id").eq("id",body.customer_id).eq("organization_id",actor.organization_id).limit(1).execute().data
        if not exists: raise HTTPException(404,"Клиент не найден")
    return db.table("gift_certificates").insert({"organization_id":actor.organization_id,"code":body.code.strip().upper(),"initial_balance":body.balance,"current_balance":body.balance,"expires_at":body.expires_at,"customer_id":body.customer_id,"created_by":actor.user_id}).execute().data[0]
class CertificateRedeem(BaseModel):
    organization_id:str; amount:int=Field(gt=0)
@app.post("/api/certificates/{certificate_id}/redeem")
def certificate_redeem(certificate_id:str,body:CertificateRedeem,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    rows=db.table("gift_certificates").select("*").eq("id",certificate_id).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
    if not rows: raise HTTPException(404,"Сертификат не найден")
    cert=rows[0]
    if cert.get("expires_at") and datetime.fromisoformat(cert["expires_at"].replace("Z","+00:00"))<datetime.now(timezone.utc): raise HTTPException(409,"Срок сертификата истёк")
    if cert["current_balance"]<body.amount: raise HTTPException(409,"Недостаточный баланс сертификата")
    balance=cert["current_balance"]-body.amount
    return db.table("gift_certificates").update({"current_balance":balance,"active":balance>0}).eq("id",certificate_id).eq("current_balance",cert["current_balance"]).execute().data[0]


class RecipeItemIn(BaseModel):
    ingredient_id:str
    quantity:float=Field(gt=0,le=1000000)
    net_quantity:float|None=Field(default=None,gt=0,le=1000000)
    loss_percent:float=Field(default=0,ge=0,lt=100)
class RecipeSave(BaseModel):
    organization_id:str
    items:list[RecipeItemIn]=Field(min_length=1,max_length=200)
    yield_qty:float=Field(default=1,gt=0,le=1000000)
@app.get("/api/recipes")
def recipes(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("recipes").select("id,product_id,yield_qty,products!inner(name,organization_id),recipe_items(id,ingredient_id,quantity,net_quantity,loss_percent,products!recipe_items_ingredient_id_fkey(name))").eq("products.organization_id",actor.organization_id).execute().data
@app.put("/api/recipes/{product_id}")
def recipe_save(product_id:str,body:RecipeSave,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","storekeeper")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    ids=[x.ingredient_id for x in body.items]
    if product_id in ids: raise HTTPException(400,"Продукт не может входить сам в себя")
    if len(ids)!=len(set(ids)): raise HTTPException(400,"Ингредиенты не должны повторяться")
    allowed=db.table("products").select("id").eq("organization_id",actor.organization_id).in_("id",[product_id,*ids]).execute().data
    if len({x["id"] for x in allowed})!=len(set([product_id,*ids])): raise HTTPException(400,"Продукт или ингредиент не найден")
    try:
        rid=supabase.rpc("save_recipe_details_atomic",{"p_org":actor.organization_id,"p_product":product_id,"p_items":[x.model_dump() for x in body.items],"p_yield":body.yield_qty,"p_actor":actor.user_id}).execute().data
    except Exception as exc: raise HTTPException(400,"Не удалось сохранить техкарту: проверьте выход, брутто, нетто, потери и отсутствие циклов.") from exc
    return {"id":rid}

class ModifierGroupIn(BaseModel):
    organization_id:str; name:str; required:bool=False; min_select:int=0; max_select:int=1
@app.get("/api/modifiers")
def modifiers(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("modifier_groups").select("*,modifiers(*)").eq("organization_id",actor.organization_id).execute().data
@app.post("/api/modifiers/groups",status_code=201)
def modifier_group(body:ModifierGroupIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.min_select<0 or body.max_select<body.min_select: raise HTTPException(400,"Неверные ограничения выбора")
    return db.table("modifier_groups").insert({"organization_id":actor.organization_id,"name":body.name,"required":body.required,"min_select":body.min_select,"max_select":body.max_select}).execute().data[0]
class ModifierIn(BaseModel):
    organization_id:str; group_id:str; name:str=Field(min_length=1,max_length=100); price_delta:int=0
    ingredient_id:str|None=None
    ingredient_quantity:float=Field(default=0,ge=0,le=1000000)
@app.post("/api/modifiers",status_code=201)
def modifier_create(body:ModifierIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    g=db.table("modifier_groups").select("id").eq("id",body.group_id).eq("organization_id",actor.organization_id).execute().data
    if not g: raise HTTPException(404)
    if not body.name.strip(): raise HTTPException(400,"Введите название")
    if body.ingredient_id:
        valid=db.table("products").select("id").eq("id",body.ingredient_id).eq("organization_id",actor.organization_id).in_("product_type",["ingredient","semi_finished"]).eq("active",True).execute().data
        if not valid or body.ingredient_quantity<=0: raise HTTPException(400,"Проверьте ингредиент и количество")
    return db.table("modifiers").insert({"group_id":body.group_id,"name":body.name.strip(),"price_delta":body.price_delta,"ingredient_id":body.ingredient_id,"ingredient_quantity":body.ingredient_quantity if body.ingredient_id else 0}).execute().data[0]

class ModifierUpdate(BaseModel):
    organization_id:str; name:str|None=Field(default=None,min_length=1,max_length=100); price_delta:int|None=None; active:bool|None=None
    ingredient_id:str|None=None
    ingredient_quantity:float|None=Field(default=None,ge=0,le=1000000)
@app.patch("/api/modifiers/{modifier_id}")
def modifier_update(modifier_id:str,body:ModifierUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    valid=db.table("modifiers").select("id,ingredient_id,ingredient_quantity,modifier_groups!inner(organization_id)").eq("id",modifier_id).eq("modifier_groups.organization_id",actor.organization_id).execute().data
    if not valid: raise HTTPException(404,"Модификатор не найден")
    data=body.model_dump(exclude={"organization_id"},exclude_unset=True)
    if any(v is None for k,v in data.items() if k!="ingredient_id"): raise HTTPException(400,"Поле не может быть пустым")
    ing=data.get("ingredient_id",valid[0].get("ingredient_id"))
    qty=data.get("ingredient_quantity",valid[0].get("ingredient_quantity",0))
    if ing:
        allowed=db.table("products").select("id").eq("id",ing).eq("organization_id",actor.organization_id).in_("product_type",["ingredient","semi_finished"]).execute().data
        if not allowed or qty<=0: raise HTTPException(400,"Проверьте состав модификатора")
    else: data["ingredient_quantity"]=0
    if not data: raise HTTPException(400,"Нет изменений")
    return db.table("modifiers").update(data).eq("id",modifier_id).execute().data[0]

class ModifierGroupUpdate(BaseModel):
    organization_id:str; name:str|None=Field(default=None,min_length=1,max_length=100); required:bool|None=None; min_select:int|None=Field(default=None,ge=0); max_select:int|None=Field(default=None,ge=1)
@app.patch("/api/modifiers/groups/{group_id}")
def modifier_group_update(group_id:str,body:ModifierGroupUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    current=db.table("modifier_groups").select("*").eq("id",group_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not current: raise HTTPException(404,"Группа не найдена")
    data=body.model_dump(exclude={"organization_id"},exclude_none=True)
    minimum=int(data.get("min_select",current[0]["min_select"])); maximum=int(data.get("max_select",current[0]["max_select"]))
    if maximum<minimum: raise HTTPException(400,"Неверные ограничения выбора")
    return db.table("modifier_groups").update(data).eq("id",group_id).execute().data[0]

class CafeCheckout(BaseModel):
    organization_id:str; warehouse_id:str; shift_id:str; method:str="cash"
@app.post("/api/cafe/orders/{order_id}/checkout",status_code=201)
def cafe_checkout(order_id:str,body:CafeCheckout,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller","waiter")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.method not in ("cash","card","mixed","other"): raise HTTPException(400,"Неверный способ оплаты")
    order=db.table("orders").select("id,status,location_id").eq("id",order_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not order or order[0]["status"] not in ("open","sent","ready"): raise HTTPException(409,"Заказ нельзя оплатить")
    warehouse=db.table("warehouses").select("id").eq("id",body.warehouse_id).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
    shift=db.table("shifts").select("id,location_id").eq("id",body.shift_id).eq("organization_id",actor.organization_id).eq("status","open").limit(1).execute().data
    if not warehouse or not shift or shift[0]["location_id"]!=order[0]["location_id"]: raise HTTPException(400,"Неверный склад или смена")
    sid=supabase.rpc("checkout_order_atomic",{"p_org":actor.organization_id,"p_order":order_id,"p_warehouse":body.warehouse_id,"p_shift":body.shift_id,"p_method":body.method,"p_actor":actor.user_id}).execute().data
    return db.table("sales").select("id,receipt_no,total,status").eq("id",sid).single().execute().data


class CafeSetup(BaseModel):
    organization_id:str
    location_id:str
    hall_name:str=Field(min_length=1,max_length=100)
    tables:int=Field(default=10,ge=1,le=100)
@app.post("/api/cafe/setup",status_code=201)
def cafe_setup(body:CafeSetup,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    hall=db.table("halls").insert({"organization_id":actor.organization_id,"location_id":body.location_id,"name":body.hall_name}).execute().data[0]
    rows=[{"hall_id":hall["id"],"name":f"Стол {i}","seats":4} for i in range(1,body.tables+1)]
    db.table("cafe_tables").insert(rows).execute()
    return hall

@app.get("/api/pos/modifier-map")
def pos_modifier_map(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    groups=db.table("modifier_groups").select("*,modifiers(*)").eq("organization_id",actor.organization_id).execute().data
    links=db.table("product_modifier_groups").select("product_id,group_id,products!inner(organization_id)").eq("products.organization_id",actor.organization_id).execute().data
    return {"groups":groups,"links":[{"product_id":x["product_id"],"group_id":x["group_id"]} for x in links]}

class StockReplacementIn(BaseModel):
    organization_id:str
    warehouse_id:str
    destination_warehouse_id:str|None=None
    supplier_id:str|None=None
    note:str|None=None
    items:list[dict]=Field(min_length=1,max_length=500)
@app.post("/api/stock/documents/{document_id}/replace")
def stock_document_replace(document_id:str,body:StockReplacementIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    try:
        return supabase.rpc("replace_stock_document",{"p_org":actor.organization_id,"p_document":document_id,"p_warehouse":body.warehouse_id,"p_destination":body.destination_warehouse_id,"p_supplier":body.supplier_id,"p_note":body.note,"p_items":body.items,"p_actor":actor.user_id}).execute().data
    except Exception as exc: raise HTTPException(400,"Исправление не выполнено: проверьте остатки, строки и зависимые документы. Исходный документ не изменён.") from exc

class StockCancelIn(BaseModel):
    organization_id:str
    reason:str=Field(min_length=1,max_length=500)
@app.post("/api/stock/documents/{document_id}/cancel")
def stock_document_cancel(document_id:str,body:StockCancelIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    try:
        return supabase.rpc("cancel_stock_document",{"p_org":actor.organization_id,"p_document":document_id,"p_actor":actor.user_id,"p_reason":body.reason}).execute().data
    except Exception as exc: raise HTTPException(400,"Отмена не выполнена. Проверьте остатки и зависимые документы; исходный документ сохранён.") from exc

@app.post("/api/stock/inventory/{inventory_id}/cancel")
def inventory_cancel(inventory_id:str,body:StockCancelIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    try:
        return supabase.rpc("cancel_inventory_atomic",{"p_org":actor.organization_id,"p_inventory":inventory_id,"p_reason":body.reason,"p_actor":actor.user_id}).execute().data
    except Exception as exc: raise HTTPException(400,"Отмена не выполнена. Проверьте последующие инвентаризации и остатки. Исходный документ сохранён.") from exc

@app.get("/api/products/{product_id}/modifiers")
def product_modifiers(product_id:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    links=db.table("product_modifier_groups").select("group_id").eq("product_id",product_id).execute().data
    ids=[x["group_id"] for x in links]
    if not ids:return []
    return db.table("modifier_groups").select("*,modifiers(*)").eq("organization_id",actor.organization_id).in_("id",ids).execute().data
class ProductModifierLink(BaseModel):
    organization_id:str
    group_ids:list[str]
@app.put("/api/products/{product_id}/modifier-groups")
def product_modifier_link(product_id:str,body:ProductModifierLink,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    ids=list(set(body.group_ids))
    if ids:
        groups=db.table("modifier_groups").select("id").eq("organization_id",actor.organization_id).in_("id",ids).execute().data
        if len(groups)!=len(ids): raise HTTPException(400,"Группа другой фирмы")
    p=db.table("products").select("id").eq("id",product_id).eq("organization_id",actor.organization_id).execute().data
    if not p: raise HTTPException(404)
    db.table("product_modifier_groups").delete().eq("product_id",product_id).execute()
    if body.group_ids:db.table("product_modifier_groups").insert([{"product_id":product_id,"group_id":x} for x in ids]).execute()
    return {"ok":True}


def require_platform_admin(user_id:str):
    rows=supabase.table("platform_admins").select("user_id").eq("user_id",user_id).eq("active",True).limit(1).execute().data
    if not rows: raise HTTPException(403,"Доступ только для администратора платформы")
    return user_id

@app.get("/api/platform/organizations")
def platform_organizations(user_id:str=Depends(require_user)):
    require_platform_admin(user_id)
    orgs=supabase.table("organizations").select("id,name,business_type,plan_code,subscription_status,trial_ends_at,subscription_started_at,subscription_ends_at,suspended_at,created_at").order("created_at",desc=True).execute().data
    for org in orgs:
        oid=org["id"]
        org["locations"]=len(supabase.table("locations").select("id").eq("organization_id",oid).execute().data)
        org["users"]=len(supabase.table("memberships").select("id").eq("organization_id",oid).eq("active",True).execute().data)
    return orgs

class PlatformOrganizationUpdate(BaseModel):
    name:str|None=Field(default=None,min_length=1,max_length=120)
    business_type:str|None=None
    plan_code:str|None=None
    subscription_status:str|None=None

@app.patch("/api/platform/organizations/{organization_id}")
def platform_organization_update(organization_id:str,body:PlatformOrganizationUpdate,user_id:str=Depends(require_user)):
    require_platform_admin(user_id)
    data=body.model_dump(exclude_none=True)
    if "name" in data:
        data["name"]=data["name"].strip()
        if not data["name"]: raise HTTPException(400,"Укажите название фирмы")
    allowed_types={"retail","cafe","services","hybrid"}
    allowed_plans={"month_1","month_6","year_1","lifetime"}
    allowed_status={"trial","active","past_due","suspended","cancelled"}
    if "business_type" in data and data["business_type"] not in allowed_types: raise HTTPException(400,"Неверный тип бизнеса")
    if "plan_code" in data and data["plan_code"] not in allowed_plans: raise HTTPException(400,"Неверный тариф")
    if "plan_code" in data:
        plan=data.pop("plan_code")
        return supabase.rpc("set_subscription_period",{"p_org":organization_id,"p_plan":plan,"p_actor":user_id}).execute().data
    if "subscription_status" in data and data["subscription_status"] not in allowed_status: raise HTTPException(400,"Неверный статус")
    if not data: return {"ok":True}
    rows=supabase.table("organizations").update(data).eq("id",organization_id).execute().data
    if not rows: raise HTTPException(404,"Компания не найдена")
    return rows[0]

class PlatformClearStock(BaseModel):
    confirmation:str=Field(min_length=1,max_length=200)

@app.post("/api/platform/organizations/{organization_id}/clear-stock")
def platform_clear_stock(organization_id:str,body:PlatformClearStock,user_id:str=Depends(require_user)):
    require_platform_admin(user_id)
    organizations=supabase.table("organizations").select("id,name").eq("id",organization_id).limit(1).execute().data
    if not organizations: raise HTTPException(404,"Компания не найдена")
    organization=organizations[0]
    if body.confirmation.strip()!=organization["name"]:
        raise HTTPException(400,"Для подтверждения введите точное название компании")
    try:
        affected=supabase.schema("private").rpc("clear_stock_balances",{"p_org":organization_id,"p_actor":user_id}).execute().data
    except Exception as exc:
        raise HTTPException(500,"Не удалось очистить остатки") from exc
    return {"ok":True,"cleared":affected or 0,"organization_id":organization_id}

@app.get("/api/platform/organizations/{organization_id}/stock/export")
def platform_stock_export(organization_id:str,user_id:str=Depends(require_user)):
    require_platform_admin(user_id)
    organizations=supabase.table("organizations").select("id,name").eq("id",organization_id).limit(1).execute().data
    if not organizations: raise HTTPException(404,"Компания не найдена")
    organization=organizations[0]
    warehouses=supabase.table("warehouses").select("id,name").eq("organization_id",organization_id).order("name").execute().data or []
    products=[]
    offset=0
    while True:
        page=supabase.table("products").select("id,name,barcode,unit").eq("organization_id",organization_id).order("name").range(offset,offset+999).execute().data or []
        products.extend(page)
        if len(page)<1000: break
        offset+=1000
    if len(warehouses)*len(products)>10000:
        raise HTTPException(413,"В экспорте больше 10000 строк. Уменьшите количество товаров или складов")
    balances={}
    for warehouse in warehouses:
        rows=supabase.table("stock_balances").select("product_id,quantity").eq("warehouse_id",warehouse["id"]).execute().data or []
        for row in rows: balances[(warehouse["id"],row["product_id"])]=row["quantity"]

    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    workbook=Workbook()
    sheet=workbook.active
    sheet.title="Остатки"
    headers=["Склад","Товар","Штрихкод","Ед. изм.","Остаток","ID склада","ID товара"]
    sheet.append(headers)
    for warehouse in warehouses:
        for product in products:
            sheet.append([
                warehouse["name"],product["name"],product.get("barcode") or "",
                product.get("unit") or "pcs",balances.get((warehouse["id"],product["id"]),0),
                warehouse["id"],product["id"]
            ])
    fill=PatternFill("solid",fgColor="1F4E78")
    for cell in sheet[1]:
        cell.fill=fill; cell.font=Font(color="FFFFFF",bold=True); cell.alignment=Alignment(horizontal="center")
    sheet.freeze_panes="A2"
    sheet.auto_filter.ref=f"A1:G{max(sheet.max_row,1)}"
    for column,width in {"A":24,"B":38,"C":20,"D":12,"E":14}.items(): sheet.column_dimensions[column].width=width
    sheet.column_dimensions["F"].hidden=True
    sheet.column_dimensions["G"].hidden=True
    for cell in sheet["E"][1:]: cell.number_format="#,##0.###"
    output=io.BytesIO(); workbook.save(output)
    try:
        supabase.table("audit_logs").insert({"organization_id":organization_id,"user_id":user_id,"action":"platform.stock.exported","entity_type":"organization","entity_id":organization_id,"details":{"rows":len(warehouses)*len(products)}}).execute()
    except Exception: pass
    filename=f"poster-stock-{organization_id}.xlsx"
    return Response(output.getvalue(),media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",headers={"Content-Disposition":f'attachment; filename="{filename}"',"Cache-Control":"no-store"})

@app.post("/api/platform/organizations/{organization_id}/stock/import")
async def platform_stock_import(organization_id:str,file:UploadFile=File(...),user_id:str=Depends(require_user)):
    require_platform_admin(user_id)
    if not file.filename or not file.filename.lower().endswith((".xlsx",".xlsm")):
        raise HTTPException(400,"Выберите Excel-файл XLSX")
    if not supabase.table("organizations").select("id").eq("id",organization_id).limit(1).execute().data:
        raise HTTPException(404,"Компания не найдена")
    raw=await file.read(10*1024*1024+1)
    if len(raw)>10*1024*1024: raise HTTPException(413,"Файл больше 10 МБ")
    from decimal import Decimal, InvalidOperation
    from openpyxl import load_workbook
    try:
        sheet=load_workbook(io.BytesIO(raw),read_only=True,data_only=True).active
        values=sheet.iter_rows(values_only=True)
        headers=[str(x or "").strip().lower() for x in next(values)]
    except Exception as exc:
        raise HTTPException(400,"Не удалось прочитать Excel-файл") from exc
    required={"id склада","id товара","остаток"}
    if not required.issubset(set(headers)):
        raise HTTPException(400,"Используйте файл, скачанный кнопкой «Экспорт Excel»")
    indexes={name:headers.index(name) for name in required}
    rows=[]; pairs=set()
    for number,row in enumerate(values,start=2):
        warehouse_id=str(row[indexes["id склада"]] or "").strip()
        product_id=str(row[indexes["id товара"]] or "").strip()
        raw_quantity=row[indexes["остаток"]]
        if not warehouse_id and not product_id and raw_quantity in (None,""): continue
        try:
            quantity=Decimal(str(raw_quantity))
            if not quantity.is_finite() or quantity<0: raise InvalidOperation
        except (InvalidOperation,ValueError):
            raise HTTPException(400,f"Строка {number}: остаток должен быть числом от 0")
        pair=(warehouse_id,product_id)
        if not warehouse_id or not product_id or pair in pairs:
            raise HTTPException(400,f"Строка {number}: неверный или повторяющийся товар/склад")
        pairs.add(pair)
        rows.append({"warehouse_id":warehouse_id,"product_id":product_id,"quantity":str(quantity)})
        if len(rows)>10000: raise HTTPException(413,"В файле больше 10000 строк")
    if not rows: raise HTTPException(400,"В файле нет данных")
    try:
        imported=supabase.schema("private").rpc("import_stock_balances",{"p_org":organization_id,"p_actor":user_id,"p_rows":rows}).execute().data
    except Exception as exc:
        raise HTTPException(400,"Импорт не выполнен. Не меняйте скрытые ID склада и товара") from exc
    return {"ok":True,"imported":imported or 0}

# Employees, branch access, and service appointments are backend-only writes.
class EmployeeCreate(BaseModel):
    organization_id:str
    email:str=Field(min_length=5,max_length=254)
    password:str=Field(min_length=10,max_length=128)
    full_name:str=Field(min_length=2,max_length=120)
    role:str
    location_ids:list[str]=Field(default_factory=list)
    job_role_id:str|None=None

def _validate_job_role(org:str,job_role_id:str|None,role:str):
    if not job_role_id: return
    jobs=supabase.table("job_roles").select("id,role_code,active").eq("organization_id",org).eq("id",job_role_id).limit(1).execute().data
    if not jobs or not jobs[0]["active"] or jobs[0]["role_code"]!=role: raise HTTPException(400,"Должность недоступна или имеет другую базовую роль")

@app.get("/api/employees")
def employees(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    rows=db.table("memberships").select("id,user_id,role,active,job_role_id,membership_locations(location_id)").eq("organization_id",actor.organization_id).execute().data
    user_ids=[row["user_id"] for row in rows]
    profiles=db.table("profiles").select("id,full_name,phone").in_("id",user_ids).execute().data if user_ids else []
    by_user={profile["id"]:profile for profile in profiles}
    for row in rows: row["profiles"]=by_user.get(row["user_id"],{})
    return rows

@app.post("/api/employees",status_code=201)
def employee_create(body:EmployeeCreate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.role not in ("admin","manager","cashier","seller","waiter","storekeeper"): raise HTTPException(400,"Неверная роль")
    _validate_job_role(actor.organization_id,body.job_role_id,body.role)
    limits=db.table("organization_limits").select("max_users").eq("organization_id",actor.organization_id).single().execute().data
    current=db.table("memberships").select("id",count="exact").eq("organization_id",actor.organization_id).eq("active",True).execute()
    if limits and (current.count or len(current.data))>=limits["max_users"]: raise HTTPException(409,"Достигнут лимит сотрудников")
    valid_locations=db.table("locations").select("id").eq("organization_id",actor.organization_id).in_("id",body.location_ids).execute().data if body.location_ids else []
    if len(valid_locations)!=len(set(body.location_ids)): raise HTTPException(400,"Неверный филиал")
    created=None
    try:
        created=supabase.auth.admin.create_user({"email":body.email.lower().strip(),"password":body.password,"email_confirm":True,"user_metadata":{"name":body.full_name}})
        if not created.user: raise RuntimeError("user not created")
        membership=db.table("memberships").insert({"organization_id":actor.organization_id,"user_id":str(created.user.id),"role":body.role,"job_role_id":body.job_role_id}).execute().data[0]
        db.table("profiles").upsert({"id":str(created.user.id),"full_name":body.full_name}).execute()
        if body.location_ids: db.table("membership_locations").insert([{"membership_id":membership["id"],"location_id":x} for x in body.location_ids]).execute()
        db.table("audit_logs").insert({"organization_id":actor.organization_id,"user_id":actor.user_id,"action":"employee.created","entity_type":"membership","entity_id":membership["id"],"details":{"role":body.role}}).execute()
        return membership
    except HTTPException: raise
    except Exception as exc:
        if created and created.user:
            try: supabase.auth.admin.delete_user(str(created.user.id))
            except Exception: pass
        raise HTTPException(400,"Не удалось создать сотрудника") from exc

class EmployeeUpdate(BaseModel):
    organization_id:str
    role:str|None=None
    active:bool|None=None
    location_ids:list[str]|None=None
    job_role_id:str|None=None
    full_name:str|None=Field(default=None,min_length=2,max_length=120)
    phone:str|None=Field(default=None,max_length=40)

@app.patch("/api/employees/{membership_id}")
def employee_update(membership_id:str,body:EmployeeUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    rows=db.table("memberships").select("id,user_id,role").eq("id",membership_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not rows: raise HTTPException(404,"Сотрудник не найден")
    if rows[0]["role"]=="owner": raise HTTPException(409,"Владельца нельзя изменить")
    if "job_role_id" in body.model_fields_set: _validate_job_role(actor.organization_id,body.job_role_id,body.role or rows[0]["role"])
    if body.location_ids is not None:
        valid=db.table("locations").select("id").eq("organization_id",actor.organization_id).in_("id",body.location_ids).execute().data if body.location_ids else []
        if len(valid)!=len(set(body.location_ids)): raise HTTPException(400,"Неверный филиал")
    changes={}
    if body.role is not None:
        if body.role not in ("admin","manager","cashier","seller","waiter","storekeeper"): raise HTTPException(400,"Неверная роль")
        changes["role"]=body.role
    if body.active is not None: changes["active"]=body.active
    if "job_role_id" in body.model_fields_set: changes["job_role_id"]=body.job_role_id
    elif body.role is not None and body.role!=rows[0]["role"]: changes["job_role_id"]=None
    if changes: db.table("memberships").update(changes).eq("id",membership_id).execute()
    profile_changes={}
    if body.full_name is not None: profile_changes["full_name"]=body.full_name.strip()
    if body.phone is not None: profile_changes["phone"]=body.phone.strip() or None
    if profile_changes: db.table("profiles").update(profile_changes).eq("id",rows[0]["user_id"]).execute()
    if body.location_ids is not None:
        db.table("membership_locations").delete().eq("membership_id",membership_id).execute()
        if body.location_ids: db.table("membership_locations").insert([{"membership_id":membership_id,"location_id":x} for x in body.location_ids]).execute()
    return {"ok":True}

@app.get("/api/access/sessions")
def access_sessions(actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin")
    return supabase.schema("private").rpc("organization_sessions",{"p_org":actor.organization_id}).execute().data

@app.delete("/api/access/sessions/{session_id}")
def access_session_revoke(session_id:str,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin")
    removed=supabase.schema("private").rpc("revoke_organization_session",{"p_org":actor.organization_id,"p_session":session_id}).execute().data
    if not removed: raise HTTPException(404,"Сессия не найдена")
    return {"ok":True}

class JobRoleIn(BaseModel):
    organization_id:str; name:str=Field(min_length=1,max_length=100); role_code:str; permissions:dict[str,bool]=Field(default_factory=dict); active:bool=True

def _validate_job_definition(body:JobRoleIn):
    if body.role_code not in ("admin","manager","cashier","seller","waiter","storekeeper"): raise HTTPException(400,"Неверная базовая роль")
    if not body.name.strip(): raise HTTPException(400,"Введите название должности")
    if set(body.permissions)-{"sales","inventory","reports","customers","settings","finance"}: raise HTTPException(400,"Неизвестное разрешение")
@app.get("/api/access/roles")
def access_roles(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    return db.table("job_roles").select("*").eq("organization_id",actor.organization_id).order("name").execute().data
@app.post("/api/access/roles",status_code=201)
def access_role_create(body:JobRoleIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    _validate_job_definition(body)
    return db.table("job_roles").insert(body.model_dump()).execute().data[0]

@app.patch("/api/access/roles/{job_role_id}")
def access_role_update(job_role_id:str,body:JobRoleIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    _validate_job_definition(body)
    rows=db.table("job_roles").select("id,role_code").eq("id",job_role_id).eq("organization_id",actor.organization_id).execute().data
    if not rows: raise HTTPException(404,"Должность не найдена")
    if rows[0]["role_code"]!=body.role_code:
        assigned=db.table("memberships").select("id").eq("organization_id",actor.organization_id).eq("job_role_id",job_role_id).limit(1).execute().data
        if assigned: raise HTTPException(409,"Сначала измените должность назначенных сотрудников")
    values=body.model_dump();values.pop("organization_id")
    return db.table("job_roles").update(values).eq("id",job_role_id).eq("organization_id",actor.organization_id).execute().data[0]

class RegisterIn(BaseModel):
    organization_id:str; location_id:str; name:str=Field(min_length=1,max_length=100); code:str=Field(min_length=2,max_length=40)
@app.get("/api/access/registers")
def access_registers(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    return db.table("registers").select("*,locations(name)").eq("organization_id",actor.organization_id).order("name").execute().data
@app.post("/api/access/registers",status_code=201)
def access_register_create(body:RegisterIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    location=db.table("locations").select("id").eq("id",body.location_id).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
    if not location: raise HTTPException(404,"Заведение не найдено")
    limits=db.table("organization_limits").select("max_registers").eq("organization_id",actor.organization_id).single().execute().data
    current=db.table("registers").select("id",count="exact").eq("organization_id",actor.organization_id).eq("active",True).execute()
    if limits and (current.count or len(current.data))>=limits["max_registers"]: raise HTTPException(409,"Достигнут лимит касс")
    return db.table("registers").insert(body.model_dump()).execute().data[0]

class RegisterUpdate(BaseModel):
    organization_id:str; location_id:str|None=None; name:str|None=Field(default=None,min_length=1,max_length=100); code:str|None=Field(default=None,min_length=2,max_length=40); active:bool|None=None
@app.patch("/api/access/registers/{register_id}")
def access_register_update(register_id:str,body:RegisterUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor);require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    values=body.model_dump(exclude={"organization_id"},exclude_unset=True)
    if not values: raise HTTPException(400,"Нет изменений")
    if values.get("location_id"):
        location=db.table("locations").select("id").eq("id",values["location_id"]).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
        if not location: raise HTTPException(404,"Заведение не найдено")
    rows=db.table("registers").update(values).eq("id",register_id).eq("organization_id",actor.organization_id).execute().data
    if not rows: raise HTTPException(404,"Касса не найдена")
    return rows[0]

class RegisterDeviceIn(BaseModel):
    organization_id:str; register_id:str; name:str=Field(min_length=1,max_length=120); device_type:str; connection_type:str; settings:dict=Field(default_factory=dict); active:bool=True
@app.get("/api/access/devices")
def access_devices(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    return db.table("register_devices").select("*,registers!inner(name,organization_id)").eq("organization_id",actor.organization_id).order("created_at",desc=True).execute().data
@app.post("/api/access/devices",status_code=201)
def access_device_create(body:RegisterDeviceIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id or body.device_type not in ("printer","scanner","cash_drawer") or body.connection_type not in ("system","usb","network","bluetooth"): raise HTTPException(400,"Неверные параметры устройства")
    register=db.table("registers").select("id").eq("id",body.register_id).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
    if not register: raise HTTPException(404,"Касса не найдена")
    return db.table("register_devices").insert(body.model_dump()).execute().data[0]
class DeviceUpdate(BaseModel):
    organization_id:str; active:bool|None=None; settings:dict|None=None
@app.patch("/api/access/devices/{device_id}")
def access_device_update(device_id:str,body:DeviceUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    data=body.model_dump(exclude={"organization_id"},exclude_none=True)
    rows=db.table("register_devices").update(data).eq("id",device_id).eq("organization_id",actor.organization_id).execute().data
    if not rows: raise HTTPException(404,"Устройство не найдено")
    return rows[0]

class IntegrationIn(BaseModel):
    organization_id:str; provider:str=Field(min_length=1,max_length=80); account_label:str|None=None; enabled:bool=True; settings:dict=Field(default_factory=dict)
@app.get("/api/access/integrations")
def access_integrations(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    return db.table("integrations").select("id,provider,account_label,enabled,created_at,updated_at").eq("organization_id",actor.organization_id).order("provider").execute().data
@app.post("/api/access/integrations",status_code=201)
def access_integration_save(body:IntegrationIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    from datetime import datetime,timezone
    from .provider_integrations import validate_provider
    validate_provider(body.provider,body.settings,body.enabled)
    values=body.model_dump(); values["updated_at"]=datetime.now(timezone.utc).isoformat()
    row=db.table("integrations").upsert(values,on_conflict="organization_id,provider").execute().data[0]
    return {key:row.get(key) for key in ("id","provider","account_label","enabled","created_at","updated_at")}

class IntegrationUpdate(BaseModel):
    organization_id:str; account_label:str|None=Field(default=None,max_length=120); enabled:bool|None=None
@app.patch("/api/access/integrations/{integration_id}")
def access_integration_update(integration_id:str,body:IntegrationUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor);require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    values=body.model_dump(exclude={"organization_id"},exclude_unset=True)
    if not values: raise HTTPException(400,"Нет изменений")
    from datetime import datetime,timezone
    values["updated_at"]=datetime.now(timezone.utc).isoformat()
    rows=db.table("integrations").update(values).eq("id",integration_id).eq("organization_id",actor.organization_id).execute().data
    if not rows: raise HTTPException(404,"Интеграция не найдена")
    row=rows[0];return {key:row.get(key) for key in ("id","provider","account_label","enabled","created_at","updated_at")}

@app.post("/api/access/integrations/{integration_id}/test")
def access_integration_test(integration_id:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    rows=db.table("integrations").select("*").eq("id",integration_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not rows: raise HTTPException(404,"Интеграция не найдена")
    item=rows[0]; settings=item.get("settings") or {}; provider=item.get("provider")
    if provider in ("sendpulse","ai_assistant"):
        from .provider_integrations import check_provider
        return check_provider(provider,settings)
    if provider=="telegram":
        token=str(settings.get("bot_token") or ""); chat_id=str(settings.get("chat_id") or "")
        if not token or not chat_id: raise HTTPException(400,"Укажите bot_token и chat_id")
        url=f"https://api.telegram.org/bot{token}/sendMessage"; payload={"chat_id":chat_id,"text":"Poster POS: интеграция работает"}
    elif provider=="webhook":
        from urllib.parse import urlparse
        import ipaddress,socket
        url=str(settings.get("url") or ""); parsed=urlparse(url)
        if parsed.scheme!="https" or not parsed.hostname: raise HTTPException(400,"Webhook должен использовать HTTPS")
        try:
            addresses={x[4][0] for x in socket.getaddrinfo(parsed.hostname,443,type=socket.SOCK_STREAM)}
            if any(ipaddress.ip_address(x).is_private or ipaddress.ip_address(x).is_loopback or ipaddress.ip_address(x).is_link_local for x in addresses): raise HTTPException(400,"Локальные адреса запрещены")
        except socket.gaierror: raise HTTPException(400,"Адрес webhook не найден")
        payload={"event":"integration.test","organization_id":actor.organization_id,"message":"Poster POS integration is working"}
    else: raise HTTPException(400,"Для провайдера пока нет автоматической проверки")
    import httpx
    try:
        response=httpx.post(url,json=payload,timeout=10,follow_redirects=False)
        response.raise_for_status()
    except httpx.HTTPError as exc: raise HTTPException(502,"Провайдер ответил ошибкой. Проверьте подключение")
    return {"ok":True,"provider":provider,"status_code":response.status_code}

class ServiceIn(BaseModel):
    organization_id:str
    name:str=Field(min_length=1,max_length=160)
    duration_minutes:int=Field(ge=5,le=1440)
    price:int=Field(ge=0)

@app.get("/api/services")
def services(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("service_catalog").select("*").eq("organization_id",actor.organization_id).eq("active",True).order("name").execute().data

@app.post("/api/services",status_code=201)
def service_create(body:ServiceIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    return db.table("service_catalog").insert(body.model_dump()).execute().data[0]

class AppointmentIn(BaseModel):
    organization_id:str
    location_id:str
    service_id:str
    staff_id:str
    customer_id:str|None=None
    customer_name:str=Field(min_length=1,max_length=160)
    customer_phone:str|None=None
    starts_at:str
    note:str|None=None

class ServiceStaffIn(BaseModel):
    organization_id:str; membership_id:str; display_name:str=Field(min_length=1,max_length=160); service_ids:list[str]=Field(default_factory=list)
@app.get("/api/service-staff")
def service_staff(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("service_staff").select("*,memberships!inner(organization_id),service_staff_catalog(service_id)").eq("organization_id",actor.organization_id).eq("active",True).order("display_name").execute().data
@app.post("/api/service-staff",status_code=201)
def service_staff_create(body:ServiceStaffIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    membership=db.table("memberships").select("id").eq("id",body.membership_id).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
    services=db.table("service_catalog").select("id").eq("organization_id",actor.organization_id).in_("id",body.service_ids).execute().data if body.service_ids else []
    if not membership or len(services)!=len(set(body.service_ids)): raise HTTPException(400,"Неверный сотрудник или услуга")
    row=db.table("service_staff").insert({"organization_id":actor.organization_id,"membership_id":body.membership_id,"display_name":body.display_name}).execute().data[0]
    if body.service_ids: db.table("service_staff_catalog").insert([{"staff_id":row["id"],"service_id":x} for x in body.service_ids]).execute()
    return row

class AppointmentUpdate(BaseModel):
    organization_id:str; status:str
@app.patch("/api/appointments/{appointment_id}")
def appointment_update(appointment_id:str,body:AppointmentUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    if body.status not in ("booked","confirmed","in_progress","completed","cancelled","no_show"): raise HTTPException(400,"Неверный статус")
    rows=db.table("appointments").update({"status":body.status}).eq("id",appointment_id).eq("organization_id",actor.organization_id).execute().data
    if not rows: raise HTTPException(404,"Запись не найдена")
    return rows[0]

@app.get("/api/appointments")
def appointments(date_from:str,date_to:str,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("appointments").select("*,service_catalog(name,duration_minutes),service_staff(display_name)").eq("organization_id",actor.organization_id).gte("starts_at",date_from).lt("starts_at",date_to).order("starts_at").execute().data

@app.post("/api/appointments",status_code=201)
def appointment_create(body:AppointmentIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","cashier","seller")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    from datetime import datetime,timedelta
    try: start=datetime.fromisoformat(body.starts_at.replace("Z","+00:00"))
    except ValueError as exc: raise HTTPException(400,"Неверное время") from exc
    services=db.table("service_catalog").select("id,duration_minutes,price").eq("id",body.service_id).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
    staff=db.table("service_staff").select("id").eq("id",body.staff_id).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
    location=db.table("locations").select("id").eq("id",body.location_id).eq("organization_id",actor.organization_id).eq("active",True).limit(1).execute().data
    if not services or not staff or not location: raise HTTPException(400,"Неверная услуга, мастер или филиал")
    end=start+timedelta(minutes=services[0]["duration_minutes"])
    conflicts=db.table("appointments").select("id").eq("staff_id",body.staff_id).in_("status",["booked","confirmed","in_progress"]).lt("starts_at",end.isoformat()).gt("ends_at",start.isoformat()).limit(1).execute().data
    if conflicts: raise HTTPException(409,"Мастер занят в это время")
    values=body.model_dump(exclude={"starts_at"}); values.update({"starts_at":start.isoformat(),"ends_at":end.isoformat(),"price":services[0]["price"],"created_by":actor.user_id})
    return db.table("appointments").insert(values).execute().data[0]

def _poster_number(value,default=0):
    if value is None or value=="": return default
    import re
    text=str(value).replace("\u00a0","").replace("UZS","").replace("СУМ","").replace("шт.","").replace("кг","").replace("л","").strip()
    text=re.sub(r"[^0-9,.-]","",text).replace(",",".")
    try: return float(text)
    except ValueError: return default

def _poster_rows(raw:bytes,filename:str):
    import csv,io
    headers=[]; values=[]
    if filename.lower().endswith(".csv"):
        decoded=None
        for encoding in ("utf-8-sig","utf-8","cp1251"):
            try: decoded=raw.decode(encoding); break
            except UnicodeDecodeError: pass
        if decoded is None: raise HTTPException(400,"Не удалось прочитать CSV")
        sample=decoded[:4096]
        try: dialect=csv.Sniffer().sniff(sample,delimiters=";,\t,")
        except csv.Error: dialect=csv.excel
        matrix=list(csv.reader(io.StringIO(decoded),dialect))
    elif filename.lower().endswith((".xlsx",".xlsm")):
        from openpyxl import load_workbook
        try:
            sheet=load_workbook(io.BytesIO(raw),read_only=True,data_only=True).active
            matrix=[[cell for cell in row] for row in sheet.iter_rows(values_only=True)]
        except Exception as exc: raise HTTPException(400,"Не удалось прочитать Excel") from exc
    else: raise HTTPException(400,"Поддерживаются CSV и XLSX")
    matrix=[list(r) for r in matrix if any(v not in (None,"") for v in r)]
    if not matrix: raise HTTPException(400,"Файл пуст")
    header_index=next((i for i,r in enumerate(matrix[:20]) if any(str(v or "").strip().lower() in ("название","наименование","товар","продукт") for v in r)),0)
    headers=[str(x or "").strip().lower() for x in matrix[header_index]]
    aliases={"name":["название","наименование","товар","продукт"],"category":["категория","категория товара"],"type":["тип","тип товара"],"quantity":["остатки","остаток","количество","кол-во"],"cost":["себестоимость","себестоимость без ндс"],"price":["цена","цена продажи"],"unit":["ед. измерения","единица измерения","единица"],"barcode":["штрихкод","штрих-код","barcode"]}
    indexes={key:next((headers.index(a) for a in names if a in headers),None) for key,names in aliases.items()}
    if indexes["name"] is None: raise HTTPException(400,"Не найден столбец «Название»")
    for row in matrix[header_index+1:]:
        def get(key):
            idx=indexes[key]; return row[idx] if idx is not None and idx<len(row) else None
        name=str(get("name") or "").strip()
        if not name or name.lower() in ("всего","итого"): continue
        source_type=str(get("type") or "").lower()
        product_type="ingredient" if "ингреди" in source_type else "semi_finished" if "полуфаб" in source_type else "dish" if "тех" in source_type or "блюд" in source_type else "product"
        unit_raw=str(get("unit") or "").lower(); unit="kg" if "кг" in unit_raw else "l" if unit_raw in ("л","литр") else "pcs"
        qty_raw=get("quantity"); qty_text=str(qty_raw or "").lower();
        if "кг" in qty_text: unit="kg"
        values.append({"name":name,"category":str(get("category") or "").strip(),"product_type":product_type,"quantity":_poster_number(qty_raw),"cost":round(_poster_number(get("cost"))),"price":round(_poster_number(get("price"))),"unit":unit,"barcode":str(get("barcode") or "").strip()})
        if len(values)>5000: raise HTTPException(413,"В файле больше 5000 строк")
    if not values: raise HTTPException(400,"Нет строк для импорта")
    return values

@app.post("/api/import/poster/preview")
async def poster_import_preview(organization_id:str,file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    if organization_id!=actor.organization_id: raise HTTPException(403)
    raw=await file.read(10*1024*1024+1)
    if len(raw)>10*1024*1024: raise HTTPException(413,"Максимальный размер файла 10 МБ")
    rows=_poster_rows(raw,file.filename or "import.xlsx")
    return {"file_name":file.filename,"rows":rows,"summary":{"total":len(rows),"products":sum(x["product_type"]=="product" for x in rows),"ingredients":sum(x["product_type"]=="ingredient" for x in rows),"categories":len({x["category"].lower() for x in rows if x["category"]})}}

class PosterImportCommit(BaseModel):
    organization_id:str
    warehouse_id:str
    file_name:str=Field(min_length=1,max_length=255)
    rows:list[dict]=Field(min_length=1,max_length=5000)

@app.post("/api/import/poster/commit")
def poster_import_commit(body:PosterImportCommit,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    if body.organization_id!=actor.organization_id: raise HTTPException(403)
    try:
        return supabase.rpc("import_poster_catalog_atomic",{"p_org":actor.organization_id,"p_warehouse":body.warehouse_id,"p_rows":body.rows,"p_file_name":body.file_name,"p_actor":actor.user_id}).execute().data
    except Exception as exc: raise HTTPException(400,"Импорт не выполнен. Проверьте файл и склад") from exc


# Excel registry exchange v2
def _excel_safe(value):
    if isinstance(value,str) and value[:1] in ("=","+","-","@"): return "'"+value
    return value

def _excel_response(title,headers,rows,filename):
    import io
    from openpyxl import Workbook
    from openpyxl.styles import Alignment,Font,PatternFill
    workbook=Workbook(); sheet=workbook.active; sheet.title=title[:31]
    sheet.append(headers)
    for row in rows: sheet.append([_excel_safe(value) for value in row])
    for cell in sheet[1]:
        cell.fill=PatternFill("solid",fgColor="1F4E78"); cell.font=Font(color="FFFFFF",bold=True); cell.alignment=Alignment(horizontal="center")
    sheet.freeze_panes="A2"; sheet.auto_filter.ref=f"A1:{sheet.cell(1,sheet.max_column).column_letter}{max(sheet.max_row,1)}"
    for column in sheet.columns:
        letter=column[0].column_letter; sheet.column_dimensions[letter].width=min(max(max(len(str(cell.value or "")) for cell in column)+2,12),45)
    output=io.BytesIO(); workbook.save(output)
    return Response(output.getvalue(),media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",headers={"Content-Disposition":f'attachment; filename="{filename}"',"Cache-Control":"no-store"})

def _excel_matrix(raw,filename):
    import io
    from openpyxl import load_workbook
    if not filename.lower().endswith((".xlsx",".xlsm")): raise HTTPException(400,"Выберите Excel-файл XLSX")
    try: matrix=list(load_workbook(io.BytesIO(raw),read_only=True,data_only=True).active.iter_rows(values_only=True))
    except Exception as exc: raise HTTPException(400,"Не удалось прочитать Excel") from exc
    matrix=[list(row) for row in matrix if any(value not in (None,"") for value in row)]
    if len(matrix)<2: raise HTTPException(400,"В файле нет строк для импорта")
    headers=[str(value or "").strip().lower() for value in matrix[0]]
    return headers,matrix[1:]

async def _read_excel_upload(file):
    raw=await file.read(10*1024*1024+1)
    if len(raw)>10*1024*1024: raise HTTPException(413,"Файл больше 10 МБ")
    return _excel_matrix(raw,file.filename or "import.xlsx")

def _header_index(headers,*names):
    return next((headers.index(name) for name in names if name in headers),None)

def _cell(row,index):
    return row[index] if index is not None and index<len(row) else None

def _all_rows(table,organization_id,select="*",actor=None):
    db=scoped_client(supabase,actor) if actor else supabase
    result=[]; offset=0
    while True:
        page=db.table(table).select(select).eq("organization_id",organization_id).range(offset,offset+999).execute().data or []
        result.extend(page)
        if len(page)<1000: return result
        offset+=1000

STOCK_FILE_SECTIONS={"supply":"receipt","moving":"transfer","waste":"writeoff","inventory":"inventory"}
STOCK_FILE_HEADERS=["Документ","Склад","Склад назначения","Поставщик","ID товара","Товар","Ед. измерения","Количество","Себестоимость","Комментарий"]

@app.get("/api/stock/files/{section}/export")
def stock_document_export(section:str,template:bool=False,actor:Actor=Depends(require_actor)):
    require_roles(actor,*(("owner","admin","manager","storekeeper","cashier","seller") if section=="inventory" else ("owner","admin","manager","storekeeper")))
    if section not in STOCK_FILE_SECTIONS: raise HTTPException(400,"Неизвестный вид документа")
    headers=list(STOCK_FILE_HEADERS)
    if section=="inventory": headers[7]="Фактический остаток"
    if template: return _excel_response("Шаблон",headers,[],"stock_"+section+"_template.xlsx")
    products={x["id"]:x for x in _all_rows('products', actor.organization_id, 'id,name,unit', actor=actor)}
    warehouses={x["id"]:x["name"] for x in _all_rows('warehouses', actor.organization_id, 'id,name', actor=actor)}
    suppliers={x["id"]:x["name"] for x in _all_rows('suppliers', actor.organization_id, 'id,name', actor=actor)}
    rows=[]
    if section=="inventory":
        docs=_all_rows('inventory_docs', actor.organization_id, 'id,warehouse_id,note,inventory_items(product_id,actual_qty)', actor=actor)
    else:
        docs=_all_rows('stock_docs', actor.organization_id, 'id,doc_type,warehouse_id,destination_warehouse_id,supplier_id,note,stock_doc_items(product_id,quantity,unit_cost)', actor=actor)
        docs=[d for d in docs if d["doc_type"]==STOCK_FILE_SECTIONS[section]]
    for d in docs:
        for line in d.get("inventory_items" if section=="inventory" else "stock_doc_items",[]):
            p=products.get(line["product_id"],{})
            rows.append([d["id"],warehouses.get(d["warehouse_id"],""),warehouses.get(d.get("destination_warehouse_id"),""),suppliers.get(d.get("supplier_id"),""),line["product_id"],p.get("name",""),p.get("unit",""),line.get("actual_qty",line.get("quantity",0)),line.get("unit_cost",0),d.get("note") or ""])
            if len(rows)>10000: raise HTTPException(413,"В выгрузке больше 10000 строк")
    return _excel_response("Документы",headers,rows,"stock_"+section+".xlsx")

def _stock_file_preview(section,headers,rows,products,warehouses,suppliers,default_warehouse=None,default_destination=None):
    from decimal import Decimal,InvalidOperation
    if section not in STOCK_FILE_SECTIONS: raise HTTPException(400,"Неизвестный вид документа")
    aliases={"doc":("документ","номер документа","номер"),"warehouse":("склад","склад отправитель","склад-отправитель"),"destination":("склад назначения","склад получатель","склад-получатель"),"supplier":("поставщик",),"id":("id товара","id продукта"),"name":("товар","название","наименование","ингредиент"),"unit":("ед. измерения","единица","ед. изм."),"quantity":("фактический остаток","факт","фактическое количество") if section=="inventory" else ("количество","кол-во"),"cost":("себестоимость","цена за единицу","цена"),"note":("комментарий","примечание")}
    indexes={k:_header_index(headers,*v) for k,v in aliases.items()}
    if indexes["quantity"] is None or (indexes["id"] is None and indexes["name"] is None): raise HTTPException(400,"Нужна подробная таблица с товарами и количеством. Скачайте шаблон этого раздела.")
    def resolve(values,value,title,number):
        value=str(value or "").strip()
        found=[x for x in values if x["id"]==value or str(x["name"]).strip().casefold()==value.casefold()]
        if len(found)!=1: raise HTTPException(400,f"Строка {number}: {title} «{value}» не найден или неоднозначен")
        return found[0]
    def numeric(value,number,label,allow_zero):
        try:
            if isinstance(value,bool): raise InvalidOperation()
            v=Decimal(str(value).replace(" ","").replace("\u00a0","").replace(",","."))
            if not v.is_finite() or v<0 or (v==0 and not allow_zero): raise InvalidOperation()
            return v
        except (InvalidOperation,ValueError,TypeError): raise HTTPException(400,f"Строка {number}: неверное значение «{label}»")
    documents={}
    for number,row in enumerate(rows,2):
        if not any(v is not None and str(v).strip() for v in row): continue
        pid=str(_cell(row,indexes["id"]) or "").strip()
        p=resolve(products,pid or _cell(row,indexes["name"]),"товар",number)
        unit=str(_cell(row,indexes["unit"]) or "").strip()
        unit={"шт":"pcs","шт.":"pcs","кг":"kg","г":"g","л":"l","мл":"ml"}.get(unit,unit)
        if unit and unit!=p["unit"]: raise HTTPException(400,f"Строка {number}: единица измерения не совпадает с товаром")
        w=resolve(warehouses,_cell(row,indexes["warehouse"]) or default_warehouse,"склад",number)
        dest=resolve(warehouses,_cell(row,indexes["destination"]) or default_destination,"склад назначения",number) if section=="moving" else None
        if dest and dest["id"]==w["id"]: raise HTTPException(400,f"Строка {number}: склады должны различаться")
        supplier_value=_cell(row,indexes["supplier"]) if section=="supply" else None
        supplier=resolve(suppliers,supplier_value,"поставщик",number) if supplier_value else None
        quantity=numeric(_cell(row,indexes["quantity"]),number,"количество",section=="inventory")
        cost=numeric(_cell(row,indexes["cost"]) or 0,number,"себестоимость",True)
        if quantity>Decimal("1000000000") or cost>Decimal("1000000000000"): raise HTTPException(400,f"Строка {number}: слишком большое число")
        key=str(_cell(row,indexes["doc"]) or "1").strip()
        note=str(_cell(row,indexes["note"]) or "").strip()
        meta=(w["id"],dest["id"] if dest else None,supplier["id"] if supplier else None,note)
        if key not in documents:
            documents[key]={"key":key,"warehouse_id":meta[0],"destination_warehouse_id":meta[1],"supplier_id":meta[2],"note":note,"lines":[]}
        d=documents[key]
        if (d["warehouse_id"],d["destination_warehouse_id"],d["supplier_id"],d["note"])!=meta: raise HTTPException(400,f"Строка {number}: реквизиты одного документа различаются")
        if any(x["product_id"]==p["id"] for x in d["lines"]): raise HTTPException(400,f"Строка {number}: товар повторяется в документе")
        d["lines"].append({"product_id":p["id"],"name":p["name"],"quantity":float(quantity),"unit_cost":round(cost)})
        if len(d["lines"])>500 or len(documents)>100: raise HTTPException(413,"Максимум 100 документов и 500 товаров в каждом")
    if not documents: raise HTTPException(400,"В файле нет строк документов")
    return {"documents":list(documents.values()),"row_count":sum(len(d["lines"]) for d in documents.values())}

@app.post("/api/stock/files/{section}/preview")
async def stock_document_preview(section:str,file:UploadFile=File(...),warehouse_id:str|None=None,destination_warehouse_id:str|None=None,actor:Actor=Depends(require_actor)):
    require_roles(actor,*(("owner","admin","manager","storekeeper","cashier","seller") if section=="inventory" else ("owner","admin","manager","storekeeper")))
    headers,rows=await _read_excel_upload(file)
    return _stock_file_preview(section,headers,rows,
      [p for p in _all_rows('products', actor.organization_id, 'id,name,unit,active', actor=actor) if p["active"]],
      [w for w in _all_rows('warehouses', actor.organization_id, 'id,name,active', actor=actor) if w["active"]],
      _all_rows('suppliers', actor.organization_id, 'id,name', actor=actor),warehouse_id,destination_warehouse_id)

@app.get("/api/stock/movements/export")
def stock_movement_export(actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    rows=_all_rows('stock_movements', actor.organization_id, 'created_at,movement_type,quantity,unit_cost,note,products(name),warehouses(name)', actor=actor)
    if len(rows)>10000: raise HTTPException(413,"В выгрузке больше 10000 строк")
    return _excel_response("Движение",["Дата","Операция","Склад","Товар","Количество","Себестоимость","Комментарий"],[[x["created_at"],x["movement_type"],(x.get("warehouses") or {}).get("name",""),(x.get("products") or {}).get("name",""),x["quantity"],x["unit_cost"],x.get("note") or ""] for x in rows],"stock_movements.xlsx")

@app.get("/api/catalog/export")
def catalog_export(product_type:str|None=None,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    categories={row["id"]:row["name"] for row in _all_rows('categories', actor.organization_id, 'id,name', actor=actor)}
    products=_all_rows('products', actor.organization_id, 'id,name,product_type,unit,barcode,price,cost,category_id,active', actor=actor)
    if product_type:
        if product_type not in ("product","dish","ingredient","semi_finished"):
            raise HTTPException(400,"Неверный тип позиции")
        products=[p for p in products if p.get("product_type")==product_type]
    names={"product":"Товар","dish":"Тех. карта","ingredient":"Ингредиент","semi_finished":"Полуфабрикат"}
    rows=[[p["id"],p["name"],names.get(p.get("product_type"),p.get("product_type")),categories.get(p.get("category_id"),""),p.get("unit","pcs"),p.get("barcode") or "",p.get("price",0),p.get("cost",0),"Да" if p.get("active",True) else "Нет"] for p in products]
    return _excel_response("Каталог",["ID","Название","Тип","Категория","Ед. измерения","Штрихкод","Цена","Себестоимость","Активен"],rows,"catalog.xlsx")

@app.post("/api/catalog/import")
async def catalog_import(file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    headers,rows=await _read_excel_upload(file)
    indexes={key:_header_index(headers,*aliases) for key,aliases in {
        "id":("id","id товара"),"name":("название","наименование"),"type":("тип",),"category":("категория",),
        "unit":("ед. измерения","единица"),"barcode":("штрихкод","штрих-код"),"price":("цена",),"cost":("себестоимость",)
    }.items()}
    if indexes["name"] is None: raise HTTPException(400,"Не найден столбец «Название»")
    type_map={"товар":"product","тех. карта":"dish","техкарта":"dish","блюдо":"dish","ингредиент":"ingredient","полуфабрикат":"semi_finished"}
    unit_map={"шт":"pcs","шт.":"pcs","кг":"kg","г":"g","л":"l","мл":"ml"}
    categories={str(x["name"]).strip().lower():x["id"] for x in _all_rows('categories', actor.organization_id, 'id,name', actor=actor)}
    existing={x["id"] for x in _all_rows('products', actor.organization_id, 'id', actor=actor)}
    imported=0
    for number,row in enumerate(rows,2):
        name=str(_cell(row,indexes["name"]) or "").strip()
        if not name: continue
        category_name=str(_cell(row,indexes["category"]) or "").strip()
        category_id=None
        if category_name:
            key=category_name.lower(); category_id=categories.get(key)
            if not category_id:
                created=db.table("categories").insert({"organization_id":actor.organization_id,"name":category_name}).execute().data[0]
                category_id=created["id"]; categories[key]=category_id
        raw_type=str(_cell(row,indexes["type"]) or "товар").strip().lower()
        product_type=type_map.get(raw_type,raw_type if raw_type in ("product","dish","ingredient","semi_finished") else "product")
        raw_unit=str(_cell(row,indexes["unit"]) or "pcs").strip().lower()
        unit=unit_map.get(raw_unit,raw_unit if raw_unit in ("pcs","kg","g","l","ml") else "pcs")
        try: price=max(0,round(float(_cell(row,indexes["price"]) or 0))); cost=max(0,round(float(_cell(row,indexes["cost"]) or 0)))
        except (TypeError,ValueError): raise HTTPException(400,f"Строка {number}: цена и себестоимость должны быть числами")
        values={"organization_id":actor.organization_id,"name":name,"product_type":product_type,"category_id":category_id,"unit":unit,"barcode":str(_cell(row,indexes["barcode"]) or "").strip() or None,"price":price,"cost":cost,"active":True}
        item_id=str(_cell(row,indexes["id"]) or "").strip()
        if item_id:
            if item_id not in existing: raise HTTPException(400,f"Строка {number}: товар с указанным ID не найден")
            db.table("products").update(values).eq("id",item_id).eq("organization_id",actor.organization_id).execute()
        else: db.table("products").insert(values).execute()
        imported+=1
        if imported>5000: raise HTTPException(413,"В файле больше 5000 строк")
    if not imported: raise HTTPException(400,"В файле нет данных")
    return {"ok":True,"imported":imported}

@app.get("/api/customers/export")
def customers_export(actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    customers=_all_rows('customers', actor.organization_id, 'id,name,phone,birthday,bonus_balance', actor=actor)
    rows=[[x["id"],x["name"],x.get("phone") or "",x.get("birthday") or "",x.get("bonus_balance",0)] for x in customers]
    return _excel_response("Клиенты",["ID","Имя","Телефон","День рождения","Бонусы"],rows,"customers.xlsx")

@app.post("/api/customers/import")
async def customers_import(file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    headers,rows=await _read_excel_upload(file)
    indexes={key:_header_index(headers,*aliases) for key,aliases in {"id":("id",),"name":("имя","название"),"phone":("телефон",),"birthday":("день рождения","дата рождения"),"bonus":("бонусы","бонусный баланс")}.items()}
    if indexes["name"] is None: raise HTTPException(400,"Не найден столбец «Имя»")
    existing={x["id"] for x in _all_rows('customers', actor.organization_id, 'id', actor=actor)}
    imported=0
    for number,row in enumerate(rows,2):
        name=str(_cell(row,indexes["name"]) or "").strip()
        if not name: continue
        birthday=str(_cell(row,indexes["birthday"]) or "").strip() or None
        if birthday and " " in birthday: birthday=birthday.split(" ")[0]
        try: bonus=max(0,round(float(_cell(row,indexes["bonus"]) or 0)))
        except (TypeError,ValueError): raise HTTPException(400,f"Строка {number}: бонусы должны быть числом")
        values={"organization_id":actor.organization_id,"name":name,"phone":str(_cell(row,indexes["phone"]) or "").strip() or None,"birthday":birthday,"bonus_balance":bonus}
        item_id=str(_cell(row,indexes["id"]) or "").strip()
        if item_id:
            if item_id not in existing: raise HTTPException(400,f"Строка {number}: клиент с указанным ID не найден")
            db.table("customers").update(values).eq("id",item_id).eq("organization_id",actor.organization_id).execute()
        else: db.table("customers").insert(values).execute()
        imported+=1
        if imported>5000: raise HTTPException(413,"В файле больше 5000 строк")
    if not imported: raise HTTPException(400,"В файле нет данных")
    return {"ok":True,"imported":imported}

@app.get("/api/finance/export")
def finance_export(date_from:str|None=None,date_to:str|None=None,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    query=db.table("cash_movements").select("created_at,movement_type,amount,category,note,account_id,status,transfer_id,stock_document_id").eq("organization_id",actor.organization_id).order("created_at",desc=True)
    if date_from: query=query.gte("created_at",date_from)
    if date_to: query=query.lte("created_at",date_to)
    movements=query.limit(10000).execute().data or []
    accounts={x["id"]:x["name"] for x in _all_rows('finance_accounts', actor.organization_id, 'id,name', actor=actor)}
    rows=[[x["created_at"],"Доход" if x["movement_type"]=="income" else "Расход",x["amount"],x.get("category") or "",x.get("note") or "",accounts.get(x.get("account_id"),""),x.get("status","posted"),str(x.get("transfer_id") or ""),str(x.get("stock_document_id") or "")] for x in movements]
    return _excel_response("Транзакции",["Дата","Тип","Сумма","Категория","Комментарий","Счёт","Статус","ID перевода","ID поставки"],rows,"finance.xlsx")

@app.post("/api/finance/import")
async def finance_import(file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    headers,rows=await _read_excel_upload(file)
    indexes={key:_header_index(headers,*aliases) for key,aliases in {"type":("тип",),"amount":("сумма",),"category":("категория",),"note":("комментарий","примечание")}.items()}
    if indexes["type"] is None or indexes["amount"] is None: raise HTTPException(400,"Нужны столбцы «Тип» и «Сумма»")
    values=[]
    for number,row in enumerate(rows,2):
        raw_type=str(_cell(row,indexes["type"]) or "").strip().lower()
        if not raw_type: continue
        movement_type="income" if raw_type in ("доход","income") else "expense" if raw_type in ("расход","expense") else None
        try: amount=round(float(_cell(row,indexes["amount"]) or 0))
        except (TypeError,ValueError): amount=0
        if not movement_type or amount<=0: raise HTTPException(400,f"Строка {number}: неверный тип или сумма")
        values.append({"organization_id":actor.organization_id,"movement_type":movement_type,"amount":amount,"category":str(_cell(row,indexes["category"]) or "").strip() or None,"note":str(_cell(row,indexes["note"]) or "").strip() or None,"created_by":actor.user_id})
        if len(values)>5000: raise HTTPException(413,"В файле больше 5000 строк")
    if not values: raise HTTPException(400,"В файле нет данных")
    db.table("cash_movements").insert(values).execute()
    return {"ok":True,"imported":len(values)}


# Excel registry exchange v3
@app.get("/api/suppliers/export")
def suppliers_export(actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    suppliers=_all_rows('suppliers', actor.organization_id, 'id,name,phone,note', actor=actor)
    return _excel_response("Поставщики",["ID","Название","Телефон","Комментарий"],[[x["id"],x["name"],x.get("phone") or "",x.get("note") or ""] for x in suppliers],"suppliers.xlsx")

@app.post("/api/suppliers/import")
async def suppliers_import(file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","storekeeper")
    headers,rows=await _read_excel_upload(file)
    indexes={key:_header_index(headers,*aliases) for key,aliases in {"id":("id",),"name":("название","поставщик"),"phone":("телефон",),"note":("комментарий","примечание")}.items()}
    if indexes["name"] is None: raise HTTPException(400,"Не найден столбец «Название»")
    existing={x["id"] for x in _all_rows('suppliers', actor.organization_id, 'id', actor=actor)}
    imported=0
    for number,row in enumerate(rows,2):
        name=str(_cell(row,indexes["name"]) or "").strip()
        if not name: continue
        values={"organization_id":actor.organization_id,"name":name,"phone":str(_cell(row,indexes["phone"]) or "").strip() or None,"note":str(_cell(row,indexes["note"]) or "").strip() or None}
        item_id=str(_cell(row,indexes["id"]) or "").strip()
        if item_id:
            if item_id not in existing: raise HTTPException(400,f"Строка {number}: поставщик с указанным ID не найден")
            db.table("suppliers").update(values).eq("id",item_id).eq("organization_id",actor.organization_id).execute()
        else: db.table("suppliers").insert(values).execute()
        imported+=1
    if not imported: raise HTTPException(400,"В файле нет данных")
    return {"ok":True,"imported":imported}

@app.get("/api/finance/categories/export")
def finance_categories_export(actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    rows=_all_rows('finance_categories', actor.organization_id, 'id,name,kind,active', actor=actor)
    return _excel_response("Категории",["ID","Название","Тип","Активна"],[[x["id"],x["name"],"Доход" if x["kind"]=="income" else "Расход","Да" if x.get("active",True) else "Нет"] for x in rows],"finance-categories.xlsx")

@app.post("/api/finance/categories/import")
async def finance_categories_import(file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    headers,rows=await _read_excel_upload(file)
    indexes={key:_header_index(headers,*aliases) for key,aliases in {"id":("id",),"name":("название","категория"),"kind":("тип",)}.items()}
    if indexes["name"] is None or indexes["kind"] is None: raise HTTPException(400,"Нужны столбцы «Название» и «Тип»")
    existing={x["id"] for x in _all_rows('finance_categories', actor.organization_id, 'id', actor=actor)}
    imported=0
    for number,row in enumerate(rows,2):
        name=str(_cell(row,indexes["name"]) or "").strip()
        if not name: continue
        raw_kind=str(_cell(row,indexes["kind"]) or "").strip().lower()
        kind="income" if raw_kind in ("доход","income") else "expense" if raw_kind in ("расход","expense") else None
        if not kind: raise HTTPException(400,f"Строка {number}: тип должен быть «Доход» или «Расход»")
        values={"organization_id":actor.organization_id,"name":name,"kind":kind,"active":True}
        item_id=str(_cell(row,indexes["id"]) or "").strip()
        if item_id:
            if item_id not in existing: raise HTTPException(400,f"Строка {number}: категория с указанным ID не найдена")
            db.table("finance_categories").update(values).eq("id",item_id).eq("organization_id",actor.organization_id).execute()
        else: db.table("finance_categories").insert(values).execute()
        imported+=1
    if not imported: raise HTTPException(400,"В файле нет данных")
    return {"ok":True,"imported":imported}


# Recipe Excel exchange
@app.get("/api/recipes/export")
def recipes_export(actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","storekeeper")
    recipe_rows=recipes(actor) or []
    product_units={x["id"]:x.get("unit","") for x in _all_rows('products', actor.organization_id, 'id,unit', actor=actor)}
    rows=[]
    for recipe in recipe_rows:
        for item in recipe.get("recipe_items") or []:
            ingredient=item.get("products") or {}
            rows.append([recipe["product_id"],recipe["products"]["name"],item["ingredient_id"],ingredient.get("name",""),item["quantity"],product_units.get(item["ingredient_id"],"")])
    return _excel_response("Техкарты",["ID техкарты","Тех. карта","ID ингредиента","Ингредиент","Количество","Ед. измерения"],rows,"recipes.xlsx")

@app.post("/api/recipes/import")
async def recipes_import(file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager","storekeeper")
    headers,rows=await _read_excel_upload(file)
    indexes={key:_header_index(headers,*aliases) for key,aliases in {
        "product_id":("id техкарты","id блюда","product_id"),"ingredient_id":("id ингредиента","ingredient_id"),"quantity":("количество","quantity")
    }.items()}
    if any(indexes[key] is None for key in ("product_id","ingredient_id","quantity")): raise HTTPException(400,"Не меняйте столбцы ID техкарты, ID ингредиента и Количество")
    grouped={}
    for number,row in enumerate(rows,2):
        product_id=str(_cell(row,indexes["product_id"]) or "").strip()
        ingredient_id=str(_cell(row,indexes["ingredient_id"]) or "").strip()
        if not product_id and not ingredient_id: continue
        try: quantity=float(_cell(row,indexes["quantity"]))
        except (TypeError,ValueError): quantity=0
        if not product_id or not ingredient_id or product_id==ingredient_id or quantity<=0: raise HTTPException(400,f"Строка {number}: неверная техкарта, ингредиент или количество")
        items=grouped.setdefault(product_id,[])
        if any(x["ingredient_id"]==ingredient_id for x in items): raise HTTPException(400,f"Строка {number}: ингредиент повторяется в техкарте")
        items.append({"ingredient_id":ingredient_id,"quantity":quantity})
        if sum(len(x) for x in grouped.values())>10000: raise HTTPException(413,"В файле больше 10000 строк")
    if not grouped: raise HTTPException(400,"В файле нет данных")
    all_ids=set(grouped)
    for items in grouped.values(): all_ids.update(x["ingredient_id"] for x in items)
    allowed={x["id"] for x in db.table("products").select("id").eq("organization_id",actor.organization_id).in_("id",list(all_ids)).execute().data or []}
    if allowed!=all_ids: raise HTTPException(400,"Файл содержит товары из другой организации или удалённые позиции")
    for product_id,items in grouped.items():
        supabase.rpc("save_recipe_atomic",{"p_org":actor.organization_id,"p_product":product_id,"p_items":items,"p_actor":actor.user_id}).execute()
    return {"ok":True,"imported":len(grouped),"rows":sum(len(x) for x in grouped.values())}


@app.get("/api/platform/me")
def platform_me(user_id:str=Depends(require_user)):
    active=bool(supabase.table("platform_admins").select("user_id").eq("user_id",user_id).eq("active",True).limit(1).execute().data)
    return {"is_platform_admin":active}


class PlatformTrialIn(BaseModel):
    days:int=Field(default=14,ge=1,le=90)

@app.post("/api/platform/organizations/{organization_id}/trial")
def platform_organization_trial(organization_id:str,body:PlatformTrialIn,user_id:str=Depends(require_user)):
    require_platform_admin(user_id)
    from datetime import datetime,timedelta,timezone
    now=datetime.now(timezone.utc); ends=now+timedelta(days=body.days)
    rows=supabase.table("organizations").update({"subscription_status":"trial","trial_ends_at":ends.isoformat(),"subscription_started_at":None,"subscription_ends_at":None,"suspended_at":None}).eq("id",organization_id).execute().data
    if not rows: raise HTTPException(404,"Компания не найдена")
    try: supabase.table("audit_logs").insert({"organization_id":organization_id,"user_id":user_id,"action":"subscription.trial_granted","entity_type":"organization","entity_id":organization_id,"details":{"days":body.days,"ends_at":ends.isoformat()}}).execute()
    except Exception: pass
    return {"ok":True,"trial_ends_at":ends.isoformat(),"days":body.days}


@app.get("/api/platform/organizations/{organization_id}/users")
def platform_organization_users(organization_id:str,user_id:str=Depends(require_user)):
    require_platform_admin(user_id)
    rows=supabase.table("memberships").select("id,user_id,role,active").eq("organization_id",organization_id).execute().data
    for row in rows:
        account=supabase.auth.admin.get_user_by_id(row["user_id"])
        row["email"]=account.user.email if account.user else ""
    return rows

class PlatformPasswordUpdate(BaseModel):
    password:str=Field(min_length=10,max_length=128)

@app.post("/api/platform/organizations/{organization_id}/users/{target_user_id}/password")
def platform_user_password(organization_id:str,target_user_id:str,body:PlatformPasswordUpdate,user_id:str=Depends(require_user)):
    require_platform_admin(user_id)
    member=supabase.table("memberships").select("id").eq("organization_id",organization_id).eq("user_id",target_user_id).limit(1).execute().data
    if not member: raise HTTPException(404,"Пользователь фирмы не найден")
    protected=supabase.table("platform_admins").select("user_id").eq("user_id",target_user_id).eq("active",True).limit(1).execute().data
    if protected: raise HTTPException(403,"Пароль супер-администратора меняется в личных настройках")
    try:
        supabase.auth.admin.update_user_by_id(target_user_id,{"password":body.password})
    except Exception as exc:
        raise HTTPException(400,"Не удалось изменить пароль") from exc
    return {"ok":True}

# Poster statistics snapshots are historical reports, never live sales/stock.
POSTER_STAT_HEADERS={
 "sales":["Дата","Выручка","Прибыль","Чеки","Посетители","Средний чек"],
 "payments":["Дата","Количество чеков","Наличными","Карточкой","Всего"],
 "receipts":["#","Риск","Официант","Открыт","Закрыт","Оплачено","Скидка в чеке","Прибыль","Статус"],
 "products":["Товар","Модификатор","Кол-во","Валовый оборот","Скидка","Выручка","Прибыль"],
 "categories":["Категории","Кол-во","Себестоимость","Выручка","Сумма налога","Прибыль","Food cost"],
 "workshops":["Цех","Поштучные товары и тех. карты","Весовые","Выручка","Себестоимость","Прибыль"],
 "finance_accounts":["Название","Тип","Баланс"],
 "finance_transactions":["Дата","Категория","Комментарий","Сумма","Счет"],
 "finance_cashflow":["За период"],
 "employees":["Официант","Выручка","Прибыль","Чеки","Средний чек","Среднее время"]
}

async def _poster_stat_file(section,file):
    import hashlib,io,datetime
    from openpyxl import load_workbook
    if section not in POSTER_STAT_HEADERS: raise HTTPException(400,"Неизвестный раздел статистики")
    raw=await file.read(20*1024*1024+1)
    if len(raw)>20*1024*1024: raise HTTPException(413,"Максимальный размер 20 МБ")
    if not (file.filename or "").lower().endswith(".xlsx"): raise HTTPException(400,"Загрузите XLSX из Poster")
    try:
        book=load_workbook(io.BytesIO(raw),read_only=True,data_only=True)
    except Exception as exc: raise HTTPException(400,"Не удалось прочитать XLSX") from exc
    try:
        sheet=book.worksheets[0]
        if (sheet.max_row or 0)>100005 or (sheet.max_column or 0)>50: raise HTTPException(413,"Максимум 100000 строк и 50 столбцов")
        expected=POSTER_STAT_HEADERS[section]; indexes=None; result=[]
        for number,row in enumerate(sheet.iter_rows(values_only=True),1):
            if indexes is None:
                labels=[str(v).strip() if v is not None else "" for v in row]
                if section=="finance_cashflow" and "За период" in labels and len(labels)>2:
                    expected=["Статья"]+[str(v).strip() for v in row[1:]]
                    indexes=list(range(len(row)))
                elif all(h in labels for h in expected): indexes=[labels.index(h) for h in expected]
                elif number>=10: raise HTTPException(400,"Файл не соответствует разделу. Нужны столбцы: "+", ".join(expected))
                continue
            values=[]
            for index in indexes:
                value=row[index] if index<len(row) else None
                if isinstance(value,(datetime.datetime,datetime.date)): value=value.isoformat(sep=" ") if isinstance(value,datetime.datetime) else value.isoformat()
                elif value is not None and not isinstance(value,(str,int,float,bool)): value=str(value)
                values.append(value)
            if not any(v is not None and str(v).strip() for v in values): continue
            result.append(values)
            if len(result)>100000: raise HTTPException(413,"Максимум 100000 строк")
        if indexes is None or not result: raise HTTPException(400,"Нет строк данных или неверные заголовки")
        return {"headers":expected,"rows":result,"row_count":len(result),"file_hash":hashlib.sha256(raw).hexdigest(),"file_name":file.filename}
    finally: book.close()

@app.post("/api/statistics/import/{section}/preview")
async def poster_statistics_preview(section:str,file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    parsed=await _poster_stat_file(section,file)
    duplicate=bool(db.table("poster_statistics_imports").select("id").eq("organization_id",actor.organization_id).eq("section",section).eq("file_hash",parsed["file_hash"]).limit(1).execute().data)
    return {**parsed,"rows":parsed["rows"][:20],"duplicate":duplicate}

@app.post("/api/statistics/import/{section}")
async def poster_statistics_commit(section:str,file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    parsed=await _poster_stat_file(section,file)
    existing=db.table("poster_statistics_imports").select("id").eq("organization_id",actor.organization_id).eq("section",section).eq("file_hash",parsed["file_hash"]).limit(1).execute().data
    if existing: raise HTTPException(409,"Этот файл уже импортирован в данный раздел")
    try:
        result=db.table("poster_statistics_imports").insert({**parsed,"section":section,"organization_id":actor.organization_id,"created_by":actor.user_id}).execute().data
    except Exception as exc: raise HTTPException(400,"Не удалось сохранить отчёт. Возможно, файл уже загружен.") from exc
    return {"id":result[0]["id"],"imported":parsed["row_count"]}


def _poster_stat_filtered(section,organization_id,search="",date_from=None,date_to=None):
    if section not in POSTER_STAT_HEADERS: raise HTTPException(400,"Неверный раздел")
    reports=supabase.table("poster_statistics_imports").select("*").eq("organization_id",organization_id).eq("section",section).order("created_at",desc=True).limit(1).execute().data
    if not reports: return {"headers":[],"rows":[],"row_count":0}
    report=reports[0]
    rows=report["rows"]
    if search: rows=[r for r in rows if search.casefold() in " ".join(str(v or "") for v in r).casefold()]
    if section in ("sales","payments","receipts","finance_transactions") and (date_from or date_to):
        index=3 if section=="receipts" else 0
        rows=[r for r in rows if (not date_from or str(r[index] or "")[:10]>=date_from) and (not date_to or str(r[index] or "")[:10]<=date_to)]
    return {key:value for key,value in report.items() if key not in ("rows","organization_id","created_by","file_hash")} | {"rows":rows,"row_count":len(rows)}

@app.get("/api/statistics/import/{section}")
def poster_statistics_read(section:str,offset:int=0,search:str="",date_from:str|None=None,date_to:str|None=None,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if offset<0: raise HTTPException(400,"Неверная страница")
    result=_poster_stat_filtered(section,actor.organization_id,search,date_from,date_to)
    result["rows"]=result["rows"][offset:offset+100]
    return result

@app.get("/api/statistics/export/{section}")
def poster_statistics_export(section:str,search:str="",date_from:str|None=None,date_to:str|None=None,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    result=_poster_stat_filtered(section,actor.organization_id,search,date_from,date_to)
    return _excel_response("Poster",result["headers"],result["rows"],"poster-"+section+".xlsx")

class FinanceCategoryUpdate(BaseModel):
    show_on_pos:bool|None=None
    include_in_pnl:bool|None=None
    name:str|None=Field(default=None,min_length=1,max_length=100)
    kind:str|None=None
    active:bool|None=None

@app.get("/api/finance/categories/manage")
def finance_categories_manage(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    return db.table("finance_categories").select("*").eq("organization_id",actor.organization_id).order("name").execute().data

@app.patch("/api/finance/categories/{category_id}")
def finance_category_update(category_id:str,body:FinanceCategoryUpdate,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin")
    values=body.model_dump(exclude_none=True)
    if "name" in values:
        values["name"]=values["name"].strip()
        if not values["name"]: raise HTTPException(400,"Укажите название")
    if "kind" in values and values["kind"] not in ("income","expense"): raise HTTPException(400,"Неверный тип")
    result=db.table("finance_categories").update(values).eq("id",category_id).eq("organization_id",actor.organization_id).execute().data
    if not result: raise HTTPException(404,"Категория не найдена")
    return result[0]

async def _parse_poster_menu(section,file):
    import re
    if section not in ("products","ingredients","dishes","semi_finished","ingredient_categories","workshops"): raise HTTPException(400,"Неверный раздел меню")
    headers,rows=await _read_excel_upload(file)
    required={"products":["название","цена","тип"],"ingredients":["название","ед. измерения","% потерь при очистке"],"dishes":["название","состав","брутто","цена"],"semi_finished":["название","состав","брутто","выход"],"ingredient_categories":["категория","кол-во ингредиентов"],"workshops":["название","печатать бегунки"]}[section]
    if not all(h in headers for h in required): raise HTTPException(400,"Файл другого раздела. Нужны столбцы: "+", ".join(required))
    def cell(row,*keys):
        for key in keys:
            if key in headers:return _cell(row,headers.index(key))
        return None
    def amount(value):
        value=str(value or "0").replace("\u00a0","").replace(" ","").replace(",",".")
        found=re.match(r"^-?\d+(?:\.\d+)?",value)
        return float(found.group()) if found else 0
    def unit(value):
        text=str(value or "").lower()
        for key,val in [("шт","pcs"),("кг","kg"),("мл","ml"),("кг","kg"),("г","g"),("л","l")]:
            if key in text:return val
        return "pcs"
    result={}
    parents={str(cell(row,"posterid product_id (не менять!)")):row for row in rows if not cell(row,"posterid modificator_id (не менять!)") and cell(row,"название")}
    rows=sorted(rows,key=lambda row:bool(cell(row,"posterid modificator_id (не менять!)"))) if section=="products" else rows
    for number,row in enumerate(rows,2):
        name=str(cell(row,"категория" if section=="ingredient_categories" else "название") or "").strip()
        if not name:continue
        if section in ("ingredient_categories","workshops"):
            result[name]={"name":name,"print_tickets":str(cell(row,"печатать бегунки") or "").strip().lower()=="да"}
            continue
        kind={"products":"product","ingredients":"ingredient","dishes":"dish","semi_finished":"semi_finished"}[section]
        mod=str(cell(row,"posterid modificator_id (не менять!)") or "").strip()
        parent=None
        variant_name=name
        if mod:
            parent=parents.get(str(cell(row,"posterid product_id (не менять!)")))
            if parent is None:raise HTTPException(400,"Не найден основной товар для модификации "+name)
            name=str(cell(parent,"название")).strip()+" — "+name
        key=str(cell(row,"posterid product_id (не менять!)") or name)+":"+mod
        entry=result.setdefault(key,{"name":name,"product_type":kind,"category":str(cell(row,"категория") or "").strip(),"price":round(amount(cell(row,"цена"))),"cost":round(amount(cell(row,"себестоимость без ндс","себестоимость"))),"unit":unit(cell(row,"ед. измерения")),"ingredients":[],"source":{}})
        if parent is not None:
            entry["parent_name"]=str(cell(parent,"название")).strip()
            entry["variant_name"]=variant_name
            entry["category"]=str(cell(parent,"категория") or "").strip()
        if entry["price"]<0 or entry["cost"]<0:raise HTTPException(400,f"Строка {number}: отрицательная цена")
        entry["source"]={headers[i]:str(v) if v is not None else None for i,v in enumerate(row) if i<len(headers) and headers[i]}
        ingredient=str(cell(row,"состав") or "").strip()
        if ingredient:
            gross=cell(row,"брутто")
            quantity=amount(gross)
            if quantity<=0:raise HTTPException(400,f"Строка {number}: неверное количество ингредиента")
            existing=next((i for i in entry["ingredients"] if i["name"]==ingredient and i["unit"]==unit(gross)),None)
            if existing:existing["quantity"]+=quantity
            else:entry["ingredients"].append({"name":ingredient,"quantity":quantity,"unit":unit(gross)})
    if not result:raise HTTPException(400,"Нет данных для импорта")
    if len(result)>5000:raise HTTPException(413,"Максимум 5000 позиций")
    return list(result.values())

@app.post("/api/menu/import/{section}/preview")
async def menu_import_preview(section:str,file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    rows=await _parse_poster_menu(section,file)
    return {"headers":["Название","Тип","Категория","Цена","Себестоимость","Строк состава"],"rows":[[r["name"],r.get("product_type",section),r.get("category",""),r.get("price",0),r.get("cost",0),len(r.get("ingredients",[]))] for r in rows[:20]],"row_count":len(rows),"file_name":file.filename}

@app.post("/api/menu/import/{section}")
async def menu_import_commit(section:str,file:UploadFile=File(...),actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    rows=await _parse_poster_menu(section,file)
    try:count=supabase.rpc("import_poster_menu",{"p_org":actor.organization_id,"p_section":section,"p_rows":rows}).execute().data
    except Exception as exc:raise HTTPException(400,"Импорт отменён. Проверьте наличие ингредиентов, уникальность названий и единицы измерения.") from exc
    return {"imported":count}

@app.get("/api/menu/workshops")
def menu_workshops(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    return db.table("workshops").select("id,name,print_tickets").eq("organization_id",actor.organization_id).order("name").execute().data

class WorkshopIn(BaseModel):
    organization_id:str
    name:str=Field(min_length=1,max_length=120)
    print_tickets:bool=False

@app.post("/api/menu/workshops",status_code=201)
def create_menu_workshop(body:WorkshopIn,actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    name=body.name.strip()
    if not name: raise HTTPException(400,"Введите название цеха")
    try:
        return db.table("workshops").insert({"organization_id":actor.organization_id,"name":name,"print_tickets":body.print_tickets}).execute().data[0]
    except Exception as exc: raise HTTPException(400,"Не удалось создать цех. Возможно, такое название уже используется.") from exc

class PlatformClearBusinessData(BaseModel):
    confirmation:str=""
    dry_run:bool=True

@app.post("/api/platform/organizations/{organization_id}/clear-data")
def platform_clear_business_data(organization_id:str,body:PlatformClearBusinessData,user_id:str=Depends(require_user)):
    require_platform_admin(user_id)
    try:
        return supabase.rpc("platform_clear_business_data",{"p_org":organization_id,"p_actor":user_id,"p_confirmation":body.confirmation,"p_dry_run":body.dry_run}).execute().data
    except Exception as exc:
        raise HTTPException(400,"Очистка не выполнена. Проверьте название фирмы. При ошибке все изменения отменяются.") from exc

# Atomic financial operations: paired transfers, supplier settlement and audited corrections.
class FinanceTransferIn(BaseModel):
    organization_id:str
    source_account_id:str
    destination_account_id:str
    amount:int=Field(gt=0)
    request_id:str
    note:str|None=Field(default=None,max_length=500)

class FinanceCancelIn(BaseModel):
    organization_id:str
    reason:str=Field(min_length=1,max_length=500)

class SupplyPaymentIn(BaseModel):
    organization_id:str
    document_id:str
    account_id:str
    amount:int=Field(gt=0)
    note:str|None=Field(default=None,max_length=500)

def _finance_rpc(name:str,params:dict):
    try: return supabase.rpc(name,params).execute().data
    except Exception as exc: raise HTTPException(400,str(exc)) from exc

@app.post("/api/finance/transfers")
def finance_transfer(body:FinanceTransferIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    return _finance_rpc("finance_transfer_atomic",{"p_org":actor.organization_id,"p_from":body.source_account_id,"p_to":body.destination_account_id,"p_amount":body.amount,"p_note":body.note,"p_request":body.request_id,"p_actor":actor.user_id})

@app.post("/api/finance/movements/{movement_id}/cancel")
def finance_cancel(movement_id:str,body:FinanceCancelIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    return _finance_rpc("finance_cancel_atomic",{"p_org":actor.organization_id,"p_movement":movement_id,"p_reason":body.reason,"p_actor":actor.user_id})

@app.patch("/api/finance/movements/{movement_id}")
def finance_edit(movement_id:str,body:CashMovementIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    return _finance_rpc("finance_edit_atomic",{"p_org":actor.organization_id,"p_movement":movement_id,"p_kind":body.movement_type,"p_amount":body.amount,"p_account":body.account_id,"p_category":body.category,"p_note":body.note,"p_actor":actor.user_id})

@app.get("/api/finance/payables")
def finance_payables(actor:Actor=Depends(require_actor)):
    db=scoped_client(supabase,actor)
    require_roles(actor,"owner","admin","manager")
    docs=db.table("stock_docs").select("id,created_at,note,suppliers(name),stock_doc_items(quantity,unit_cost)").eq("organization_id",actor.organization_id).eq("doc_type","receipt").eq("status","posted").order("created_at",desc=True).limit(1000).execute().data
    paid={}
    for m in _all_rows('cash_movements', actor.organization_id, 'stock_document_id,amount,status', actor=actor):
        if m.get("stock_document_id") and m.get("status")=="posted": paid[m["stock_document_id"]]=paid.get(m["stock_document_id"],0)+int(m["amount"])
    result=[]
    for d in docs:
        total=sum(float(i["quantity"])*int(i["unit_cost"]) for i in d.pop("stock_doc_items",[]))
        result.append({**d,"total":total,"paid":paid.get(d["id"],0),"remaining":max(0,total-paid.get(d["id"],0))})
    return result

@app.post("/api/finance/supply-payments")
def finance_pay_supply(body:SupplyPaymentIn,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id: raise HTTPException(403,"Организация не совпадает")
    return _finance_rpc("finance_pay_supply_atomic",{"p_org":actor.organization_id,"p_document":body.document_id,"p_account":body.account_id,"p_amount":body.amount,"p_note":body.note,"p_actor":actor.user_id})


from .commercial import router as commercial_router
app.include_router(commercial_router)
from .staff_access import router as staff_router
app.include_router(staff_router)

from .provider_integrations import router as provider_router
app.include_router(provider_router)
