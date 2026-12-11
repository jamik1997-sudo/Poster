from dataclasses import dataclass
from fastapi import Header, HTTPException, Request
from .db import supabase

@dataclass
class Actor:
    user_id: str
    organization_id: str
    role: str
    location_ids: tuple[str,...] | None = None
    warehouse_ids: tuple[str,...] | None = None
    permissions: dict | None = None
    membership_id: str | None = None
    pin_session: bool = False

def require_user(authorization: str | None = Header(default=None)) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401,"Требуется авторизация")
    try:
        user=supabase.auth.get_user(authorization.split(" ",1)[1].strip()).user
    except Exception as exc:
        raise HTTPException(401,"Недействительная сессия") from exc
    if not user: raise HTTPException(401,"Недействительная сессия")
    return str(user.id)

def route_capabilities(path: str, method: str) -> tuple[str, ...]:
    """Custom jobs narrow the base role; they never grant a new base privilege."""
    read=method in ("GET","HEAD","OPTIONS")
    if path in ("/api/me","/api/organization"): return ()
    if path=="/api/setup": return ("sales","inventory","reports","customers","finance","settings")
    if read and path=="/api/settings": return ("sales","inventory","settings")
    if path.startswith(("/api/pos/","/api/sales","/api/shifts","/api/cafe/","/api/kitchen")): return ("sales",)
    if path.startswith("/api/customers"): return ("customers","sales") if read else ("customers",)
    if path.startswith("/api/marketing"): return ("customers",)
    if path.startswith(("/api/products","/api/categories","/api/modifiers")):
        return ("sales","inventory") if read and not path.endswith("/export") else ("inventory",)
    if path.startswith(("/api/stock","/api/inventory","/api/recipes","/api/production","/api/workshops","/api/suppliers","/api/warehouses")): return ("inventory",)
    if path.startswith("/api/finance"): return ("finance",)
    if path.startswith(("/api/reports","/api/statistics","/api/dashboard","/api/payroll")): return ("reports",)
    if path.startswith(("/api/certificates","/api/services","/api/appointments")): return ("customers",)
    return ("settings",)

def enforce_job_permissions(path: str, method: str, role: str, job: dict | None):
    if role=="owner" or job is None: return
    if not job.get("active") or job.get("role_code")!=role: raise HTTPException(403,"Должность отключена или не соответствует базовой роли")
    capabilities=route_capabilities(path.rstrip("/"),method)
    if capabilities and not any(job.get("permissions",{}).get(c) is True for c in capabilities):
        raise HTTPException(403,"Должность не разрешает это действие")

def pin_route_allowed(path,method):
    read=method in ("GET","HEAD")
    if path in ("/api/me","/api/setup","/api/pos/staff","/api/pos/session/logout"):return True
    if path.startswith("/api/pos/loyalty-quote"):return read
    if read and path in ("/api/products","/api/categories","/api/pos/modifier-map","/api/settings","/api/customers","/api/certificates","/api/finance/categories"):return True
    if path=="/api/customers" and method=="POST":return True
    if path=="/api/finance/movements" and method=="POST":return True
    if path.startswith(("/api/sales","/api/shifts","/api/kds")):return True
    if path.startswith("/api/stock/inventory") and method in ("GET","POST"):return not path.endswith(("/review","/cancel"))
    if path.startswith("/api/cafe/orders"):return True
    if read and path in ("/api/cafe/halls","/api/stock/journal/inventory"):return True
    return False

def require_actor(organization_id: str, request: Request, authorization: str | None = Header(default=None)) -> Actor:
    pin_identity=None
    token=(authorization or "").split(" ",1)[-1]
    if token.startswith("pos_"):
        import hashlib
        if len(token)>200: raise HTTPException(401,"Недействительная PIN-сессия")
        pin_identity=supabase.schema("private").rpc("pos_session_identity",{"p_hash":hashlib.sha256(token.encode()).hexdigest()}).execute().data
        if not pin_identity or pin_identity["organization_id"]!=organization_id: raise HTTPException(401,"PIN-сессия завершена")
        if not pin_route_allowed(request.url.path,request.method): raise HTTPException(403,"Для управления войдите по email и паролю")
        user_id=pin_identity["user_id"]
    else: user_id=require_user(authorization)
    rows=supabase.table("memberships").select("id,role,active,job_role_id").eq("organization_id",organization_id).eq("user_id",user_id).eq("active",True).limit(1).execute().data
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
    permissions=None
    if rows[0].get("job_role_id"):
        jobs=supabase.table("job_roles").select("active,role_code,permissions").eq("id",rows[0]["job_role_id"]).eq("organization_id",organization_id).limit(1).execute().data
        if not jobs: raise HTTPException(403,"Должность не найдена")
        enforce_job_permissions(request.url.path,request.method,rows[0]["role"],jobs[0])
        permissions=jobs[0].get("permissions") or {}
    locations=None;warehouses=None
    if rows[0]["role"]!="owner" and rows[0].get("id"):
        assigned=supabase.table("membership_locations").select("location_id").eq("membership_id",rows[0]["id"]).execute().data
        if assigned:
            locations=tuple(x["location_id"] for x in assigned)
            warehouses=tuple(x["id"] for x in supabase.table("warehouses").select("id").eq("organization_id",organization_id).in_("location_id",list(locations)).execute().data)
    actor=Actor(user_id,organization_id,rows[0]["role"],locations,warehouses,permissions,rows[0].get("id"),pin_identity is not None)
    from .location_scope import check_branch_request
    check_branch_request(supabase,actor,request)
    return actor

def require_roles(actor: Actor,*roles: str):
    if actor.role not in roles: raise HTTPException(403,"Недостаточно прав")

