"use client";
import {useEffect,useState} from "react";
import {supabase} from "@/lib/supabase";

const api=process.env.NEXT_PUBLIC_API_URL||"http://localhost:8000";
type Org={id:string;name:string;business_type:string;plan_code:string;subscription_status:string;trial_ends_at?:string;subscription_started_at?:string;subscription_ends_at?:string;suspended_at?:string;locations:number;users:number;created_at:string};

export default function Platform(){
 const[users,setUsers]=useState<{user_id:string;email:string;role:string;active:boolean}[]>([]);
 const[userLoading,setUserLoading]=useState(false);
 const[passwordUser,setPasswordUser]=useState("");
 const[newPassword,setNewPassword]=useState("");
 const[savingPassword,setSavingPassword]=useState(false);
 const[search,setSearch]=useState("");
 const[status,setStatus]=useState("");
 const[selected,setSelected]=useState<Org|null>(null);
 const[rows,setRows]=useState<Org[]>([]);
 const[error,setError]=useState("");
 const[message,setMessage]=useState("");
 const[loading,setLoading]=useState(true);
 const[clearing,setClearing]=useState("");
 const[importing,setImporting]=useState("");
 const[exporting,setExporting]=useState("");

 async function openFirm(org:Org){
  setSelected(org);setUsers([]);setPasswordUser("");setNewPassword("");setUserLoading(true);setError("");
  try{const t=await token();const r=await fetch(api+"/api/platform/organizations/"+org.id+"/users",{headers:{Authorization:"Bearer "+t}});if(!r.ok)throw new Error("Не удалось загрузить пользователей");setUsers(await r.json())}catch(e){setError(e instanceof Error?e.message:"Ошибка загрузки")}finally{setUserLoading(false)}
 }
 async function savePassword(){
  if(!selected||!passwordUser)return;
  if(newPassword.length<10){setError("Минимум 10 символов");return}
  setSavingPassword(true);setError("");
  try{const t=await token();const r=await fetch(api+"/api/platform/organizations/"+selected.id+"/users/"+passwordUser+"/password",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+t},body:JSON.stringify({password:newPassword})});const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.detail||"Не удалось изменить пароль");setMessage("Пароль пользователя изменён");setPasswordUser("");setNewPassword("")}catch(e){setError(e instanceof Error?e.message:"Ошибка")}finally{setSavingPassword(false)}
 }
 async function clearAllData(org:Org){
  setError("");setMessage("");
  try{
   const t=await token();const headers={"Content-Type":"application/json",Authorization:"Bearer "+t};
   const preview=await fetch(api+"/api/platform/organizations/"+org.id+"/clear-data",{method:"POST",headers,body:JSON.stringify({dry_run:true})});
   const info=await preview.json();if(!preview.ok)throw new Error(info.detail||"Не удалось проверить данные");
   const total=Object.values(info.counts||{}).reduce<number>((a,n)=>a+Number(n),0);
   const confirmation=prompt("Очистка всех рабочих данных фирмы «"+org.name+"». Будут удалены товары и варианты, рецептуры, остатки, продажи, заказы, финансы, клиенты, импортированные отчёты и история документов. Записей в основных таблицах: "+total+". Фирма, пользователи, роли, подписка, точки, склады и настройки сохранятся.\n\nДля подтверждения введите точное название фирмы:");
   if(confirmation===null)return;
   if(confirmation!==org.name){setError("Название не совпадает. Данные не изменены.");return}
   if(!confirm("Безвозвратно очистить все рабочие данные «"+org.name+"»? Убедитесь, что резервная копия сохранена."))return;
   setClearing(org.id);
   const r=await fetch(api+"/api/platform/organizations/"+org.id+"/clear-data",{method:"POST",headers,body:JSON.stringify({dry_run:false,confirmation})});
   const result=await r.json();if(!r.ok)throw new Error(result.detail||"Ошибка очистки");
   setMessage("Все рабочие данные фирмы «"+org.name+"» очищены. Пользователи и подписка сохранены.");setSelected(null);await load();
  }catch(e){setError(e instanceof Error?e.message:"Не удалось очистить данные")}finally{setClearing("")}
 }
 async function token(){const{data}=await supabase.auth.getSession();return data.session?.access_token}
 async function load(){
  setLoading(true);setError("");
  try{
  const t=await token();
  if(!t){location.href="/login";return}
  const r=await fetch(api+"/api/platform/organizations",{headers:{Authorization:"Bearer "+t}});
  if(!r.ok){setError(r.status===403?"Нет доступа администратора платформы":"Ошибка загрузки");setLoading(false);return}
  setRows(await r.json());
  }catch{setError("Не удалось связаться с сервером. Повторите загрузку.")}
  finally{setLoading(false)}
 }
 async function change(id:string,key:"name"|"business_type"|"plan_code"|"subscription_status",value:string){
  const t=await token();
  const r=await fetch(api+"/api/platform/organizations/"+id,{method:"PATCH",headers:{"Content-Type":"application/json",Authorization:"Bearer "+t},body:JSON.stringify({[key]:value})});
  if(!r.ok){setError("Не удалось сохранить");return false}
  await load();return true;
 }
 async function grantTrial(org:Org){
  setError("");setMessage("");
  const t=await token();const r=await fetch(api+"/api/platform/organizations/"+org.id+"/trial",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+t},body:JSON.stringify({days:14})});
  const data=await r.json().catch(()=>({}));if(!r.ok){setError(data.detail||"Не удалось выдать пробный период");return}
  setMessage("Компании «"+org.name+"» выдано 14 дней пробной подписки.");await load();
 }
 async function renew(org:Org,plan:"month_1"|"month_6"|"year_1"|"lifetime"){
  setError("");setMessage("");
  const saved=await change(org.id,"plan_code",plan);if(!saved)return;
  const label={month_1:"1 месяц",month_6:"6 месяцев",year_1:"1 год",lifetime:"без ограничения"}[plan];
  setMessage("Подписка компании «"+org.name+"» продлена: "+label+".");
 }
 async function exportStock(org:Org){
  setError("");setMessage("");setExporting(org.id);
  try{
   const t=await token();
   const r=await fetch(api+"/api/platform/organizations/"+org.id+"/stock/export",{headers:{Authorization:"Bearer "+t}});
   if(!r.ok){const data=await r.json().catch(()=>({}));throw new Error(data.detail||"Не удалось экспортировать остатки")}
   const blob=await r.blob();const url=URL.createObjectURL(blob);const link=document.createElement("a");
   link.href=url;link.download="Остатки-"+org.name.replace(/[^a-zA-Zа-яА-Я0-9_-]+/g,"_")+".xlsx";document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
   setMessage("Excel с остатками компании «"+org.name+"» скачан.");
  }catch(e){setError(e instanceof Error?e.message:"Не удалось экспортировать остатки")}
  finally{setExporting("")}
 }
 async function importStock(org:Org,file?:File){
  if(!file)return;
  setError("");setMessage("");
  if(!confirm("Импорт заменит текущие остатки значениями из Excel для компании «"+org.name+"». Продолжить?"))return;
  setImporting(org.id);
  try{
   const t=await token();const body=new FormData();body.append("file",file);
   const r=await fetch(api+"/api/platform/organizations/"+org.id+"/stock/import",{method:"POST",headers:{Authorization:"Bearer "+t},body});
   const data=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(data.detail||"Не удалось импортировать остатки");
   setMessage("Импорт завершён. Обновлено строк: "+(data.imported||0)+".");
  }catch(e){setError(e instanceof Error?e.message:"Не удалось импортировать остатки")}
  finally{setImporting("")}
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
  <header><div><h1>Управление фирмами</h1><p>Клиенты, подписки и обслуживание Poster POS</p></div><button className="primary" onClick={()=>location.href="/dashboard"}>В мой бизнес</button></header>
  {error&&<div className="loginError">{error}</div>}
  {message&&<div className="toast">✓ {message}</div>}
  <div className="panel" style={{display:"flex",gap:16,flexWrap:"wrap",alignItems:"center",marginBottom:16}}>
   <label>Поиск фирмы<input aria-label="Поиск фирмы" placeholder="Название компании" value={search} onChange={e=>setSearch(e.target.value)}/></label>
   <label>Статус<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">Все статусы</option><option value="trial">Пробный период</option><option value="active">Активна</option><option value="past_due">Просрочена</option><option value="suspended">Приостановлена</option><option value="cancelled">Отменена</option></select></label>
   <button onClick={()=>load()} disabled={loading}>Обновить</button>
   <span>Всего фирм: {rows.length} · Активных: {rows.filter(x=>x.subscription_status==="active").length} · Пробных: {rows.filter(x=>x.subscription_status==="trial").length}</span>
  </div>
  {selected&&<section className="panel" style={{marginBottom:16}} aria-label="Карточка фирмы">
   <header><div><h2>{selected.name}</h2><p>Создана: {new Date(selected.created_at).toLocaleDateString("ru-RU")}</p></div><button onClick={()=>setSelected(null)}>Закрыть</button></header>
   <p>Точек: {selected.locations} · Пользователей: {selected.users} · Статус: {selected.subscription_status}</p>
   <p>Идентификатор: {selected.id}</p><div style={{border:"1px solid #fecaca",padding:16,marginBottom:20,borderRadius:8}}><b>Опасная зона</b><p>Очистка удаляет рабочие данные только этой фирмы. Пользователи, подписка и настройки сохраняются.</p><button disabled={!!clearing} style={{color:"#b91c1c"}} onClick={()=>clearAllData(selected)}>{clearing===selected.id?"Очистка…":"Очистить все данные фирмы"}</button></div>
   <h3>Пользователи фирмы</h3>
   {userLoading?<p>Загрузка пользователей…</p>:users.map(u=><div key={u.user_id} style={{display:"flex",gap:16,alignItems:"center",flexWrap:"wrap",padding:"12px 0",borderBottom:"1px solid #eee"}}><b>{u.email}</b><span>{u.role} · {u.active?"Активен":"Отключён"}</span><button onClick={()=>{setPasswordUser(u.user_id);setNewPassword("");setError("")}}>Изменить пароль</button></div>)}
   {passwordUser&&<form onSubmit={e=>{e.preventDefault();savePassword()}} style={{padding:"20px 0"}}>
    <label>Новый пароль для {users.find(u=>u.user_id===passwordUser)?.email}<input type="password" autoComplete="new-password" minLength={10} maxLength={128} required value={newPassword} onChange={e=>setNewPassword(e.target.value)}/></label>
    <small>Минимум 10 символов. Старый пароль станет недействительным для входа.</small>
    <button type="submit" disabled={savingPassword}>{savingPassword?"Сохранение…":"Сохранить новый пароль"}</button>
    <button type="button" onClick={()=>{setPasswordUser("");setNewPassword("")}}>Отмена</button>
   </form>}
   <button onClick={async()=>{const name=prompt("Название фирмы",selected.name);if(name===null||!name.trim()||name.trim()===selected.name)return;if(await change(selected.id,"name",name.trim())){setSelected({...selected,name:name.trim()});setMessage("Название фирмы сохранено")}}}>Изменить название</button>
   <button onClick={()=>grantTrial(selected)}>Выдать пробные 14 дней</button>
   <button onClick={()=>exportStock(selected)}>Скачать остатки Excel</button>
  </section>}
  <div className="panel" style={{overflowX:"auto"}}>{loading?<p>Загрузка...</p>:<table><thead><tr><th>Компания</th><th>Тип</th><th>Тариф</th><th>Статус</th><th>Срок подписки</th><th>Продлить</th><th>Точки</th><th>Пользователи</th><th>Создана</th><th>Excel</th><th>Остатки</th></tr></thead><tbody>
   {rows.filter(x=>x.name.toLowerCase().includes(search.trim().toLowerCase())&&(!status||x.subscription_status===status)).map(x=><tr key={x.id}>
    <td><button type="button" onClick={()=>openFirm(x)} style={{fontWeight:700}}>{x.name}</button><small className="cellHint">Открыть карточку</small></td>
    <td><select value={x.business_type} onChange={e=>change(x.id,"business_type",e.target.value)}><option value="retail">Магазин</option><option value="cafe">Кафе/ресторан</option><option value="services">Услуги</option><option value="hybrid">Гибрид</option></select></td>
    <td><select value={x.plan_code} onChange={e=>change(x.id,"plan_code",e.target.value)}><option value="month_1">1 месяц</option><option value="month_6">6 месяцев</option><option value="year_1">1 год</option><option value="lifetime">Безлимит</option></select></td>
    <td><select value={x.subscription_status} onChange={e=>change(x.id,"subscription_status",e.target.value)}><option value="trial">Trial</option><option value="active">Активен</option><option value="past_due">Просрочен</option><option value="suspended">Приостановлен</option><option value="cancelled">Отменён</option></select></td><td><b>{x.subscription_status==="trial"&&x.trial_ends_at?new Date(x.trial_ends_at).toLocaleDateString("ru-RU"):x.plan_code==="lifetime"?"Без ограничения":x.subscription_ends_at?new Date(x.subscription_ends_at).toLocaleDateString("ru-RU"):"Не задан"}</b>{x.subscription_started_at&&<small className="cellHint">с {new Date(x.subscription_started_at).toLocaleDateString("ru-RU")}</small>}</td><td><div className="subscriptionActions"><button type="button" className="trialAction" onClick={()=>grantTrial(x)}>Пробные 14 дней</button><button type="button" onClick={()=>renew(x,"month_1")}>+1 мес.</button><button type="button" onClick={()=>renew(x,"month_6")}>+6 мес.</button><button type="button" onClick={()=>renew(x,"year_1")}>+1 год</button><button type="button" onClick={()=>renew(x,"lifetime")}>∞</button></div></td>
    <td>{x.locations}</td><td>{x.users}</td><td>{new Date(x.created_at).toLocaleDateString("ru-RU")}</td>
    <td style={{whiteSpace:"nowrap"}}>
     <button type="button" disabled={exporting===x.id} onClick={()=>exportStock(x)}>{exporting===x.id?"Экспорт...":"Экспорт Excel"}</button>
     <input id={"stock-import-"+x.id} type="file" accept=".xlsx,.xlsm" hidden onChange={e=>{const file=e.target.files?.[0];e.target.value="";importStock(x,file)}}/>
     <button type="button" disabled={importing===x.id} onClick={()=>document.getElementById("stock-import-"+x.id)?.click()}>{importing===x.id?"Импорт...":"Импорт Excel"}</button>
    </td>
    <td><button type="button" disabled={clearing===x.id} onClick={()=>clearStock(x)} style={{color:"#b91c1c",borderColor:"#fecaca"}}>{clearing===x.id?"Очистка...":"Очистить"}</button></td>
   </tr>)}
  {!rows.some(x=>x.name.toLowerCase().includes(search.trim().toLowerCase())&&(!status||x.subscription_status===status))&&<tr><td colSpan={11}>Фирмы не найдены. Измените поиск или фильтр.</td></tr>}</tbody></table>}</div>
 </main>
}
