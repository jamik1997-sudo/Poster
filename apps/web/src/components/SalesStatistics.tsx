"use client";
import {useEffect,useMemo,useState} from "react";
import {Sidebar} from "@/components/Sidebar";
import StatisticsImport from "@/components/StatisticsImport";
import {api,apiBlob,getContext} from "@/lib/api";
type Row=(string|number|null)[];
const fmt=(n:number)=>n.toLocaleString("ru-RU",{maximumFractionDigits:2});
const num=(v:unknown)=>Number(String(v??0).replace(/[^\d.,-]/g,"").replace(",","."))||0;
const date=(d:Date)=>d.toISOString().slice(0,10);
export default function SalesStatistics(){
 const[org,setOrg]=useState(""),[rows,setRows]=useState<Row[]>([]),[from,setFrom]=useState(date(new Date(Date.now()-30*86400000))),[to,setTo]=useState(date(new Date())),[group,setGroup]=useState("day"),[metric,setMetric]=useState(1),[loading,setLoading]=useState(true),[error,setError]=useState(""),[showImport,setShowImport]=useState(false);
 async function load(o:string){
  setLoading(true);setError("");
  try{let all:Row[]=[];let offset=0;while(true){const r=await api<{rows:Row[];row_count:number}>("/api/statistics/import/sales?offset="+offset,o);all=all.concat(r.rows);offset+=100;if(offset>=r.row_count)break}setRows(all)}
  catch(e){setError(e instanceof Error?e.message:"Ошибка загрузки")}finally{setLoading(false)}
 }
 useEffect(()=>{getContext().then(c=>{setOrg(c.organization_id);load(c.organization_id)}).catch(()=>{setLoading(false);setError("Не удалось определить фирму")})},[]);
 const daily=useMemo(()=>rows.map(r=>({day:String(r[0]).slice(0,10),values:[num(r[1]),num(r[2]),num(r[3]),num(r[4])]})).filter(r=>r.day>=from&&r.day<=to).sort((a,b)=>a.day.localeCompare(b.day)),[rows,from,to]);
 const total=daily.reduce((a,r)=>a.map((v,i)=>v+r.values[i]),[0,0,0,0]);total.push(total[2]?total[0]/total[2]:0);
 const labels=["Выручка","Прибыль","Чеки","Посетители","Средний чек"];
 const grouped=useMemo(()=>{const m=new Map<string,number[]>();daily.forEach(r=>{let key=r.day;if(group==="month")key=key.slice(0,7);if(group==="week"){const d=new Date(key+"T12:00:00Z");d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));key=date(d)}const v=m.get(key)||[0,0,0,0];m.set(key,v.map((x,i)=>x+r.values[i]))});return Array.from(m,([day,v])=>({day,values:[...v,v[2]?v[0]/v[2]:0]}))},[daily,group]);
 const selected=metric-1;const max=Math.max(1,...grouped.map(r=>r.values[selected]));const points=grouped.map((r,i)=>((i/(Math.max(1,grouped.length-1)))*960+20)+","+(210-r.values[selected]/max*180)).join(" ");
 const week=Array.from({length:7},(_,i)=>({name:["Пн","Вт","Ср","Чт","Пт","Сб","Вс"][i],amount:daily.filter(r=>(new Date(r.day+"T12:00:00Z").getUTCDay()+6)%7===i).reduce((n,r)=>n+r.values[0],0)}));
 async function exportExcel(){try{const r=await apiBlob("/api/statistics/export/sales?date_from="+from+"&date_to="+to,org);const url=URL.createObjectURL(r.blob);const a=document.createElement("a");a.href=url;a.download=r.filename;a.click();URL.revokeObjectURL(url)}catch(e){setError(e instanceof Error?e.message:"Ошибка экспорта")}}
 function period(days:number){setTo(date(new Date()));setFrom(date(new Date(Date.now()-(days-1)*86400000)))}
 return <main className="shell"><Sidebar/><section className="content posterContent">
 <header className="posterHeader"><div><h1>Статистика продаж</h1><p>Исторические данные Poster · выбранная фирма</p></div><div className="headerActions"><button onClick={()=>setShowImport(!showImport)}>Импорт Excel</button><button onClick={exportExcel}>Экспорт Excel</button><button onClick={()=>window.print()}>Печать</button></div></header>
 <div className="toolbar" style={{flexWrap:"wrap"}}><input aria-label="Начало периода" type="date" value={from} onChange={e=>setFrom(e.target.value)}/><span>—</span><input aria-label="Конец периода" type="date" min={from} value={to} onChange={e=>setTo(e.target.value)}/><button onClick={()=>period(1)}>Сегодня</button><button onClick={()=>period(7)}>7 дней</button><button onClick={()=>period(30)}>30 дней</button><button disabled={loading} onClick={()=>load(org)}>Обновить</button></div>
 {error&&<p role="alert" className="loginError">{error}</p>}
 {showImport&&org&&<StatisticsImport section="sales" org={org} onClose={()=>setShowImport(false)} onImported={()=>load(org)}/>}
 {loading?<p>Загрузка статистики…</p>:<>
 <h3>За выбранный период</h3>
 <section className="stats" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(160px,1fr))"}}>{labels.map((label,i)=><article key={label} style={{cursor:"pointer",borderBottom:metric===i+1?"3px solid #4a9a6a":undefined}} onClick={()=>setMetric(i+1)}><span>{label}</span><b style={{fontSize:24}}>{fmt(total[i])}{[0,1,4].includes(i)?" СУМ":""}</b></article>)}</section>
 <article className="panel"><div style={{display:"flex",justifyContent:"space-between",gap:15,flexWrap:"wrap"}}><h3>{labels[selected]}</h3><div>{[["day","День"],["week","Неделя"],["month","Месяц"]].map(([key,label])=><button key={key} aria-pressed={group===key} onClick={()=>setGroup(key)} style={{background:group===key?"#e5f2e9":undefined}}>{label}</button>)}</div></div>
 {grouped.length?<><svg viewBox="0 0 1000 240" role="img" aria-label={"График: "+labels[selected]} style={{width:"100%",height:"auto",minHeight:180}}><line x1="20" y1="210" x2="980" y2="210" stroke="#e2e8e3"/><line x1="20" y1="120" x2="980" y2="120" stroke="#eef1ed"/><polyline points={points} fill="none" stroke="#4c9d6a" strokeWidth="3" vectorEffect="non-scaling-stroke"/></svg><div style={{display:"flex",justifyContent:"space-between",color:"#718077"}}><small>{grouped[0].day}</small><small>{grouped[grouped.length-1].day}</small></div></>:<p>За этот период нет импортированных данных. Загрузите файл «Продажи» из Poster.</p>}
 </article>
 <article className="panel" style={{marginTop:20}}><h3>Выручка по дням недели</h3><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(100px,1fr))",gap:14}}>{week.map(w=><div key={w.name}><b>{w.name}</b><div style={{height:8,background:"#eff4ed",borderRadius:5,margin:"12px 0"}}><div style={{height:8,width:(w.amount/Math.max(1,...week.map(x=>x.amount))*100)+"%",background:"#7bb68c",borderRadius:5}}/></div><small>{fmt(w.amount)}</small></div>)}</div></article>
 <article className="panel" style={{marginTop:20,overflowX:"auto"}}><h3>Продажи по {group==="day"?"дням":group==="week"?"неделям":"месяцам"}</h3><table><thead><tr><th>Период</th>{labels.map(l=><th key={l}>{l}</th>)}</tr></thead><tbody>{grouped.slice().reverse().map(r=><tr key={r.day}><td>{r.day}</td>{r.values.map((v,i)=><td key={i}>{fmt(v)}</td>)}</tr>)}</tbody><tfoot><tr><th>Итого</th>{total.map((v,i)=><th key={i}>{fmt(v)}</th>)}</tr></tfoot></table></article>
 <p style={{color:"#718077",fontSize:13}}>Средний чек рассчитан как выручка / количество чеков. Данные по часам отсутствуют в выгрузке продаж.</p>
 </>}
 </section></main>
}
