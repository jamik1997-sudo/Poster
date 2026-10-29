"use client";
import {useEffect,useState} from "react";
import {api} from "@/lib/api";
type Report={headers:string[];rows:(string|number|null)[][];row_count:number;file_name?:string;created_at?:string;duplicate?:boolean};
export default function StatisticsImport({section,org}:{section:string;org:string}){
 const[file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<Report|null>(null),[report,setReport]=useState<Report|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[offset,setOffset]=useState(0);
 async function load(page=0){try{setReport(await api<Report>("/api/statistics/import/"+section+"?offset="+page,org));setOffset(page)}catch(e){setMessage(e instanceof Error?e.message:"Ошибка загрузки")}}
 useEffect(()=>{setPreview(null);setFile(null);setReport(null);setMessage("");if(org)load(0)},[section,org]);
 async function choose(f?:File){
  if(!f)return;setFile(f);setPreview(null);setMessage("");setBusy(true);
  try{const body=new FormData();body.append("file",f);setPreview(await api<Report>("/api/statistics/import/"+section+"/preview",org,{method:"POST",body}))}
  catch(e){setMessage(e instanceof Error?e.message:"Ошибка файла")}finally{setBusy(false)}
 }
 async function commit(){
  if(!file)return;setBusy(true);setMessage("");
  try{const body=new FormData();body.append("file",file);const r=await api<{imported:number}>("/api/statistics/import/"+section,org,{method:"POST",body});setMessage("Импортировано строк: "+r.imported);setPreview(null);setFile(null);await load(0)}
  catch(e){setMessage(e instanceof Error?e.message:"Ошибка импорта")}finally{setBusy(false)}
 }
 const shown=preview||report;
 return <article className="panel" style={{marginBottom:24}}>
 <h2>Статистика из Poster</h2><p>Загрузите Excel именно этого раздела. Исторические отчёты отображаются отдельно от текущих операций. Продажи и складские списания не создаются.</p>
 <label>Импорт Excel <input type="file" accept=".xlsx" disabled={busy} onChange={e=>{choose(e.target.files?.[0]);e.target.value=""}}/></label>
 {busy&&<p>Обработка файла…</p>}{message&&<p role="status">{message}</p>}
 {shown&&shown.row_count>0&&<><p>{shown.file_name} · {shown.row_count.toLocaleString("ru-RU")} строк {preview?"· Предпросмотр первых 20 строк":"· Последняя загруженная версия отчёта"}</p>
 <div style={{overflowX:"auto",maxHeight:450}}><table><thead><tr>{shown.headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{shown.rows.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}>{v==null?"—":String(v)}</td>)}</tr>)}</tbody></table></div>
 {preview?<><p>{preview.duplicate?"Этот файл уже импортирован. Повторная загрузка заблокирована.":"Проверьте данные перед сохранением. Новый файл станет последней версией отчёта; предыдущая сохранится в истории."}</p><button className="primary" disabled={busy||preview.duplicate} onClick={commit}>Подтвердить импорт</button><button disabled={busy} onClick={()=>{setPreview(null);setFile(null)}}>Отмена</button></>:<div><button disabled={offset===0||busy} onClick={()=>load(Math.max(0,offset-100))}>Назад</button><span> Строки {offset+1}–{Math.min(offset+100,shown.row_count)} </span><button disabled={offset+100>=shown.row_count||busy} onClick={()=>load(offset+100)}>Далее</button></div>}
 </>}
 </article>
}
