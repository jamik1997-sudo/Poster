import hashlib
import secrets
from datetime import datetime,timedelta,timezone
from fastapi import APIRouter,Depends,HTTPException,Header
from pydantic import BaseModel,Field
from .auth import Actor,require_actor,require_roles,require_user
from .db import supabase

router=APIRouter(prefix="/api")
def digest(value):return hashlib.sha256(value.encode()).hexdigest()

class PinSet(BaseModel):
    organization_id:str
    pin:str=Field(pattern=r"^[0-9]{6,8}$")

@router.put("/employees/{membership_id}/pin")
def set_pin(membership_id:str,body:PinSet,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin")
    if actor.organization_id!=body.organization_id:raise HTTPException(403)
    try:supabase.schema("private").rpc("set_employee_pin",{"p_org":actor.organization_id,"p_member":membership_id,"p_pin":body.pin,"p_actor":actor.user_id}).execute()
    except Exception as exc:raise HTTPException(400,"PIN не сохранён. Проверьте сотрудника и права доступа") from exc
    return {"ok":True}

@router.get("/pos/staff")
def pos_staff(actor:Actor=Depends(require_actor)):
    rows=supabase.schema("private").rpc("pos_staff",{"p_org":actor.organization_id}).execute().data or []
    if actor.location_ids is not None:
        rows=[r for r in rows if not r.get("locations") or set(r["locations"])&set(actor.location_ids)]
    return rows

class PinUnlock(BaseModel):
    organization_id:str
    membership_id:str
    pin:str=Field(pattern=r"^[0-9]{6,8}$")

@router.post("/pos/unlock")
def pin_unlock(body:PinUnlock):
    token="pos_"+secrets.token_urlsafe(40)
    try:result=supabase.schema("private").rpc("unlock_pos",{"p_org":body.organization_id,"p_member":body.membership_id,"p_pin":body.pin,"p_token_hash":digest(token)}).execute().data
    except Exception as exc:raise HTTPException(401,"Не удалось войти по PIN") from exc
    if not result or result.get("error"):
        if result and result.get("error")=="locked":raise HTTPException(429,"Слишком много попыток. Подождите 15 минут")
        raise HTTPException(401,"Неверный PIN или сотрудник недоступен")
    return {**result,"token":token}

@router.post("/pos/session/logout")
def pin_logout(actor:Actor=Depends(require_actor),authorization:str|None=Header(default=None)):
    if actor.pin_session:supabase.schema("private").rpc("revoke_pos_session",{"p_hash":digest((authorization or "").split(" ",1)[-1])}).execute()
    return {"ok":True}

class InvitationCreate(BaseModel):
    organization_id:str
    email:str=Field(min_length=5,max_length=254)
    role:str="cashier"
    location_ids:list[str]=Field(default_factory=list,max_length=100)
    job_role_id:str|None=None

@router.post("/employees/invitations")
def invitation_create(body:InvitationCreate,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin")
    if body.organization_id!=actor.organization_id:raise HTTPException(403)
    if body.role not in ("admin","manager","cashier","seller","waiter","storekeeper") or "@" not in body.email:raise HTTPException(400,"Проверьте email и роль")
    locations=list(set(body.location_ids))
    if locations:
        valid=supabase.table("locations").select("id").eq("organization_id",actor.organization_id).eq("active",True).in_("id",locations).execute().data
        if len(valid)!=len(locations):raise HTTPException(400,"Филиал недоступен")
    if body.job_role_id:
        valid=supabase.table("job_roles").select("id").eq("organization_id",actor.organization_id).eq("id",body.job_role_id).eq("role_code",body.role).eq("active",True).execute().data
        if not valid:raise HTTPException(400,"Должность недоступна")
    token=secrets.token_urlsafe(40);expires=(datetime.now(timezone.utc)+timedelta(days=7)).isoformat()
    row=supabase.table("employee_invites").insert({"organization_id":actor.organization_id,"email":body.email.strip().lower(),"role":body.role,"location_ids":locations,"job_role_id":body.job_role_id,"token_hash":digest(token),"expires_at":expires,"invited_by":actor.user_id}).execute().data[0]
    return {"id":row["id"],"token":token,"expires_at":expires}

@router.get("/employees/invitations")
def invitations(actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin")
    return supabase.table("employee_invites").select("id,email,role,job_role_id,location_ids,expires_at,accepted_at,created_at").eq("organization_id",actor.organization_id).order("created_at",desc=True).limit(100).execute().data

@router.delete("/employees/invitations/{invitation_id}")
def invitation_revoke(invitation_id:str,actor:Actor=Depends(require_actor)):
    require_roles(actor,"owner","admin")
    rows=supabase.table("employee_invites").update({"expires_at":datetime.now(timezone.utc).isoformat()}).eq("organization_id",actor.organization_id).eq("id",invitation_id).is_("accepted_at","null").execute().data
    if not rows:raise HTTPException(404,"Приглашение не найдено или уже принято")
    return {"ok":True}

class InvitationAccept(BaseModel):
    organization_id:str
    token:str=Field(min_length=30,max_length=100)

@router.post("/invitations/accept")
def invitation_accept(body:InvitationAccept,user_id:str=Depends(require_user)):
    user=supabase.auth.admin.get_user_by_id(user_id).user
    if not user or not user.email:raise HTTPException(401)
    try:mid=supabase.schema("private").rpc("accept_employee_invitation",{"p_org":body.organization_id,"p_hash":digest(body.token),"p_user":user_id,"p_email":user.email}).execute().data
    except Exception as exc:raise HTTPException(400,"Приглашение недоступно: проверьте email аккаунта, срок ссылки и лимит сотрудников") from exc
    return {"membership_id":mid,"organization_id":body.organization_id}
