from dataclasses import dataclass
from fastapi import Header, HTTPException
from .db import supabase

@dataclass
class Actor:
    user_id: str
    organization_id: str
    role: str

def require_actor(organization_id: str, authorization: str | None = Header(default=None)) -> Actor:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Требуется авторизация")
    token=authorization.split(" ",1)[1].strip()
    try:
        user=supabase.auth.get_user(token).user
    except Exception as e:
        raise HTTPException(401, "Недействительная сессия") from e
    if not user:
        raise HTTPException(401, "Недействительная сессия")
    rows=supabase.table("memberships").select("role,active").eq("organization_id",organization_id).eq("user_id",user.id).eq("active",True).limit(1).execute().data
    if not rows:
        raise HTTPException(403, "Нет доступа к организации")
    return Actor(str(user.id),organization_id,rows[0]["role"])

def require_roles(actor: Actor, *roles: str):
    if actor.role not in roles:
        raise HTTPException(403, "Недостаточно прав")
