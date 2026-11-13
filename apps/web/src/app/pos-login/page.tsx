"use client";
import{FormEvent,useEffect,useState}from"react";
import Link from"next/link";
import{useRouter}from"next/navigation";
import{api,getContext}from"@/lib/api";
import{setPosSession,clearPosSession,getPosSession,type PosSession}from"@/lib/posSession";
import{supabase}from"@/lib/supabase";
type Staff={id:string;name:string;role:string};
const base=process.env.NEXT_PUBLIC_API_URL||"http://localhost:8000";
export default function PosLogin(){const[org,setOrg]=useState(""),[staff,setStaff]=useState<Staff[]>([]),[member,setMember]=useState(""),[pin,setPin]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);const router=useRouter();
 useEffect(()=>{let active=true;try{const cached=JSON.parse(localStorage.getItem("poster-pos-staff")||"null");if(cached){setOrg(cached.org);setStaff(cached.staff)}}catch{}getContext().then(async c=>{const list=await api<Staff[]>("/api/pos/staff",c.organization_id);if(active){setOrg(c.organization_id);setStaff(list);localStorage.setItem("poster-pos-staff",JSON.stringify({org:c.organization_id,staff:list}))}}).catch(()=>{});return()=>{active=false}},[]);
 async function login(e:FormEvent){e.preventDefault();if(busy||!org||!member)return;setBusy(true);setError("");try{const r=await fetch(base+"/api/pos/unlock",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({organization_id:org,membership_id:member,pin})});const result=await r.json();if(!r.ok)throw new Error(result.detail||"Не удалось войти");if(getPosSession())await api("/api/pos/session/logout",org,{method:"POST"}).catch(()=>{});clearPosSession();await supabase.auth.signOut({scope:"local"});setPosSession(result as PosSession);setPin("");router.replace("/pos")}catch(e){setError(e instanceof Error?e.message:"Нет связи с сервером");setPin("")}finally{setBusy(false)}}
 return <main className="loginPage"><form className="loginCard" onSubmit={login}><h1>Вход в кассу по PIN</h1>{staff.length?<><label>Сотрудник<select required value={member} onChange={e=>setMember(e.target.value)}><option value="">Выберите сотрудника</option>{staff.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>PIN<input autoFocus required type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{6,8}" minLength={6} maxLength={8} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,""))}/></label><button className="primary" disabled={busy||!member}>{busy?"Вход…":"Войти"}</button></>:<p>Сначала войдите по email владельца или администратора и назначьте сотрудникам PIN в разделе «Сотрудники».</p>}{error&&<p role="alert">{error}</p>}<Link href="/login">Войти по email и паролю</Link></form></main>
}
