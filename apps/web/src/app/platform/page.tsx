"use client";
import {useEffect,useState} from "react";
import {supabase} from "@/lib/supabase";

const api=process.env.NEXT_PUBLIC_API_URL||"http://localhost:8000";
type Org={id:string;name:string;business_type:string;plan_code:string;subscription_status:string;locations:number;users:number;created_at:string};

export default function Platform(){
 const[rows,setRows]=useState<Org[]>([]);
 const[error,setError]=useState("");
 const[message,setMessage]=useState("");
 const[loading,setLoading]=useState(true);
 const[clearing,setClearing]=useState("");

 async function token(){const{data}=await supabase.auth.getSession();return data.session?.access_token}
 async function load(){
  setLoading(true);
  const t=await token();
  if(!t){location.href="/login";return}
  const r=await fetch(api+"/api/platform/organizations",{headers:{Authorization:"Bearer "+t}});
  if(!r.ok){setError(r.status===403?"Нет доступа администратора платформы":"Ошибка загрузки");setLoading(false);return}
  setRows(await r.json());setLoading(false);
 }
 async function change(id:string,key:"business_type"|"plan_code"|"subscription_status",value:string){
  const t=await token();
  const r=await fetch(api+"/api/platform/organizations/"+id,{method:"PATCH",headers:{"Content-Type":"application/json",Authorization:"Bearer "+t},body:JSON.stringify({[key]:value})});
  if(!r.ok){setError("Не удалось сохранить");return}
  await load();
 }
 async function clearStock(org:Org){
  setError("");setMessage("");
  const confirmation=prompt(`Это обнулит все текущие остатки компании «${org.name}» на всех складах. Товары, продажи и документы сохранятся.\n\nДля подтверждения введите точное название компании:`, "");
  if(confirmation===null)return;
  if(confirmation.trim()!==org.name){setError("Название компании введено неверно. Остатки не изменены.");return}
  if(!confirm("Окончательно очистить остатки? Отменить действие будет нельзя."))return;
  setClearing(org.id);
  try{
   const t=await token();
   const r=await fetch(api+"/api/platform/organizations/"+org.id+"/clear-stock",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+t},body:JSON.stringify({confirmation})});
   const data=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(data.detail||"Не удалось очистить остатки");
   setMessage(`Остатки компании «${org.name}» очищены. Обнулено позиций: ${data.cleared||0}.`);
  }catch(e){setError(e instanceof Error?e.message:"Не удалось очистить остатки")}
  finally{setClearing("")}
 }
 useEffect(()=>{load()},[]);

 return <main className="content" style={{marginLeft:0,width:"100%"}}>
  <header><div><h1>Platform Admin</h1><p>Клиенты, подписки и обслуживание Poster POS</p></div><button className="primary" onClick={()=>location.href="/dashboard"}>В мой бизнес</button></header>
  {error&&<div className="loginError">{error}</div>}
  {message&&<div className="toast">✓ {message}</div>}
  <div className="panel">{loading?<p>Загрузка...</p>:<table><thead><tr><th>Компания</th><th>Тип</th><th>Тариф</th><th>Статус</th><th>Точки</th><th>Пользователи</th><th>Создана</th><th>Остатки</th></tr></thead><tbody>
   {rows.map(x=><tr key={x.id}>
    <td><b>{x.name}</b></td>
    <td><select value={x.business_type} onChange={e=>change(x.id,"business_type",e.target.value)}><option value="retail">Магазин</option><option value="cafe">Кафе/ресторан</option><option value="services">Услуги</option><option value="hybrid">Гибрид</option></select></td>
    <td><select value={x.plan_code} onChange={e=>change(x.id,"plan_code",e.target.value)}><option value="month_1">1 месяц</option><option value="month_6">6 месяцев</option><option value="year_1">1 год</option><option value="lifetime">Безлимит</option></select></td>
    <td><select value={x.subscription_status} onChange={e=>change(x.id,"subscription_status",e.target.value)}><option value="trial">Trial</option><option value="active">Активен</option><option value="past_due">Просрочен</option><option value="suspended">Приостановлен</option><option value="cancelled">Отменён</option></select></td>
    <td>{x.locations}</td><td>{x.users}</td><td>{new Date(x.created_at).toLocaleDateString("ru-RU")}</td>
    <td><button type="button" disabled={clearing===x.id} onClick={()=>clearStock(x)} style={{color:"#b91c1c",borderColor:"#fecaca"}}>{clearing===x.id?"Очистка...":"Очистить"}</button></td>
   </tr>)}
  </tbody></table>}</div>
 </main>
}
