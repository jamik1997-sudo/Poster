from datetime import datetime,timezone
from fastapi import APIRouter,Depends,HTTPException
from pydantic import BaseModel,Field
from .auth import Actor,require_actor,require_roles
from .db import supabase
from .location_scope import scoped_client

router=APIRouter(prefix="/api")

class CustomerBulk(BaseModel):
    organization_id:str
    ids:list[str]=Field(min_length=1,max_length=500)
    action:str
    group_id:str|None=None

@router.post("/customers/bulk")
def customers_bulk(body:CustomerBulk,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id:raise HTTPException(403)
    if len(set(body.ids))!=len(body.ids) or body.action not in ("archive","restore","group_add","group_remove"):raise HTTPException(400,"Проверьте действие и список клиентов")
    try:return {"updated":supabase.rpc("customers_bulk_atomic",{"p_org":actor.organization_id,"p_ids":body.ids,"p_action":body.action,"p_group":body.group_id,"p_actor":actor.user_id}).execute().data}
    except Exception as exc:raise HTTPException(400,"Изменения не сохранены. Проверьте клиентов и группу") from exc

@router.get("/customers/{customer_id}/profile")
def customer_profile(customer_id:str,offset:int=0,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","cashier","seller")
    db=scoped_client(supabase,actor)
    rows=db.table("customers").select("*").eq("id",customer_id).eq("organization_id",actor.organization_id).limit(1).execute().data
    if not rows:raise HTTPException(404,"Клиент не найден")
    history=[];page_offset=0
    while True:
        page=db.table("sales").select("id,receipt_no,created_at,status,total,discount,bonus_spent,bonus_earned").eq("organization_id",actor.organization_id).eq("customer_id",customer_id).order("created_at",desc=True).range(page_offset,page_offset+999).execute().data
        history.extend(page)
        if len(page)<1000:break
        page_offset+=1000
    paid=[s for s in history if s["status"]=="paid"]
    adjustments=db.table("customer_bonus_adjustments").select("id,amount,balance_after,reason,created_at").eq("organization_id",actor.organization_id).eq("customer_id",customer_id).order("created_at",desc=True).limit(50).execute().data
    return {"customer":rows[0],"history":history[max(0,offset):max(0,offset)+50],"history_total":len(history),"purchases":len(paid),"spent":sum(s["total"]-s["bonus_spent"] for s in paid),"refunded":sum(s["total"] for s in history if s["status"]=="refunded"),"branch_limited":actor.location_ids is not None,"bonus_adjustments":adjustments}

class BonusAdjustment(BaseModel):
    organization_id:str
    amount:int=Field(ge=-1000000000,le=1000000000)
    reason:str=Field(min_length=2,max_length=500)

@router.post("/customers/{customer_id}/bonus")
def customer_bonus_adjust(customer_id:str,body:BonusAdjustment,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id:raise HTTPException(403)
    if body.amount==0:raise HTTPException(400,"Сумма корректировки не может быть нулевой")
    try:
        return supabase.rpc("adjust_customer_bonus",{"p_org":actor.organization_id,"p_customer":customer_id,"p_amount":body.amount,"p_reason":body.reason.strip(),"p_actor":actor.user_id}).execute().data
    except Exception as exc:
        message=str(exc)
        if "NEGATIVE_BALANCE" in message:raise HTTPException(400,"Недостаточно бонусов для списания") from exc
        if "CUSTOMER_NOT_FOUND" in message:raise HTTPException(404,"Клиент не найден") from exc
        raise HTTPException(400,"Не удалось скорректировать бонусы") from exc

class CustomerProfile(BaseModel):
    organization_id:str
    name:str=Field(min_length=1,max_length=160)
    phone:str|None=Field(default=None,max_length=60)
    birthday:str|None=None
    email:str|None=Field(default=None,max_length=254)
    notes:str|None=Field(default=None,max_length=3000)
    marketing_consent:bool=False
    company_name:str|None=Field(default=None,max_length=200)
    tax_id:str|None=Field(default=None,max_length=40)
    address:str|None=Field(default=None,max_length=300)

@router.put("/customers/{customer_id}/profile")
def customer_profile_save(customer_id:str,body:CustomerProfile,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager","cashier","seller")
    if body.organization_id!=actor.organization_id:raise HTTPException(403)
    values=body.model_dump();values.pop("organization_id");values["name"]=body.name.strip()
    if not values["name"]:raise HTTPException(400,"Введите имя")
    if body.email and ("@" not in body.email or "\n" in body.email):raise HTTPException(400,"Проверьте email")
    if body.birthday:
        try:datetime.strptime(body.birthday,"%Y-%m-%d")
        except ValueError as exc:raise HTTPException(400,"Проверьте дату рождения") from exc
    rows=supabase.table("customers").update(values).eq("id",customer_id).eq("organization_id",actor.organization_id).execute().data
    if not rows:raise HTTPException(404,"Клиент не найден")
    return rows[0]

def build_receipt(sale):
    taxes={}
    for item in sale.get("sale_items",[]):
        rate=float(item.get("tax_rate") or 0)
        if rate:
            key=(item.get("tax_name") or "НДС",rate)
            group=taxes.setdefault(key,{"name":key[0],"rate":rate,"amount":0,"base":0})
            group["amount"]+=int(item.get("tax_amount") or 0)
            group["base"]+=int(item["line_total"])-int(item.get("bill_discount") or 0)
    return {"sale":sale,"taxes":list(taxes.values()),"metadata":sale.get("receipt_metadata") or {},"historical_metadata":bool(sale.get("receipt_metadata"))}

def load_receipt(actor,sale_id):
    db=scoped_client(supabase,actor)
    rows=db.table("sales").select("*,sale_items(*),payments(*)").eq("organization_id",actor.organization_id).eq("id",sale_id).limit(1).execute().data
    if not rows:raise HTTPException(404,"Чек не найден")
    sale=rows[0]
    if not sale.get("receipt_metadata"):
        sale["receipt_metadata"]=supabase.rpc("receipt_snapshot",{"p_org":actor.organization_id,"p_location":sale["location_id"],"p_customer":sale.get("customer_id")}).execute().data
        result=build_receipt(sale);result["historical_metadata"]=False;return result
    return build_receipt(sale)

@router.get("/sales/{sale_id}/receipt")
def receipt(sale_id:str,actor:Actor=Depends(require_actor)):return load_receipt(actor,sale_id)

@router.post("/sales/{sale_id}/reprint")
def receipt_reprint(sale_id:str,actor:Actor=Depends(require_actor)):
    result=load_receipt(actor,sale_id)
    supabase.table("audit_logs").insert({"organization_id":actor.organization_id,"user_id":actor.user_id,"action":"receipt.reprinted","entity_type":"sale","entity_id":sale_id}).execute()
    return result

class WorkshopUpdate(BaseModel):
    organization_id:str
    name:str=Field(min_length=1,max_length=120)
    print_tickets:bool=False

@router.patch("/menu/workshops/{workshop_id}")
def workshop_update(workshop_id:str,body:WorkshopUpdate,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin","manager")
    if body.organization_id!=actor.organization_id:raise HTTPException(403)
    if not body.name.strip():raise HTTPException(400,"Введите название цеха")
    rows=supabase.table("workshops").update({"name":body.name.strip(),"print_tickets":body.print_tickets}).eq("organization_id",actor.organization_id).eq("id",workshop_id).execute().data
    if not rows:raise HTTPException(404,"Цех не найден")
    return rows[0]
