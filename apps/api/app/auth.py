from dataclasses import dataclass
from fastapi import Header, HTTPException
from .db import supabase

@dataclass
class Actor:
    user_id: str
    organization_id: str
    role: str

def require_user(authorization: str | None = Header(default=None)) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401,"Требуется авторизация")
    try:
        user=supabase.auth.get_user(authorization.split(" ",1)[1].strip()).user
    except Exception as exc:
        raise HTTPException(401,"Недействительная сессия") from exc
    if not user: raise HTTPException(401,"Недействительная сессия")
    return str(user.id)

def require_actor(organization_id: str, authorization: str | None = Header(default=None)) -> Actor:
    user_id=require_user(authorization)
    rows=supabase.table("memberships").select("role,active").eq("organization_id",organization_id).eq("user_id",user_id).eq("active",True).limit(1).execute().data
    if not rows: raise HTTPException(403,"Нет доступа к организации")
    org=supabase.table("organizations").select("subscription_status,trial_ends_at,subscription_ends_at").eq("id",organization_id).limit(1).execute().data
    if not org: raise HTTPException(404,"Организация не найдена")
    from datetime import datetime,timezone
    state=org[0]
    if state["subscription_status"] in ("suspended","cancelled","past_due"):
        raise HTTPException(402,"Подписка приостановлена")
    deadline=state.get("trial_ends_at") if state["subscription_status"]=="trial" else state.get("subscription_ends_at")
    if deadline and datetime.fromisoformat(deadline.replace("Z","+00:00"))<datetime.now(timezone.utc):
        raise HTTPException(402,"Срок подписки истёк")
    return Actor(user_id,organization_id,rows[0]["role"])

def require_roles(actor: Actor,*roles: str):
    if actor.role not in roles: raise HTTPException(403,"Недостаточно прав")
