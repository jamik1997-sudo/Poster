"use client";
import {useEffect,useState} from "react";
import {Sidebar} from "@/components/Sidebar";
import {api,getContext} from "@/lib/api";
type Row={name:string;category:string;product_type:string;quantity:number;cost:number;price:number;unit:string;barcode:string};
type Preview={file_name:string;rows:Row[];summary:{total:number;products:number;ingredients:number;categories:number}};
type Setup={warehouses:{id:string;name:string}[]};
export default function ImportPoster(){
 const [source,setSource]=useState("");
 const [org,setOrg]=useState(""),[setup,setSetup]=useState<Setup|null>(null),[warehouse,setWarehouse]=useState(""),[preview,setPreview]=useState<Preview|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 useEffect(()=>{setSource(new URLSearchParams(window.location.search).get("source")||"");getContext().then(async c=>{setOrg(c.organization_id);const s=await api<Setup>("/api/setup",c.organization_id);setSetup(s);setWarehouse(s.warehouses[0]?.id||"")}).catch(()=>location.href="/login")},[]);
 const imports:Record<string,{title:string;endpoint:string;columns:string}>={
 products:{title:"Товары",endpoint:"catalog",columns:"Название, Тип, Категория, Ед. измерения, Штрихкод, Цена, Себестоимость"},
 customers:{title:"Клиенты",endpoint:"customers",columns:"Имя, Телефон, День рождения, Бонусы"},
 recipes:{title:"Технологические карты",endpoint:"recipes",columns:"ID техкарты, ID ингредиента, Количество"},
 suppliers:{title:"Поставщики",endpoint:"suppliers",columns:"ID, Название, Телефон, Комментарий"},
 transactions:{title:"Финансовые транзакции",endpoint:"finance",columns:"Тип, Сумма, Категория, Комментарий"},
 finance_categories:{title:"Категории финансов",endpoint:"finance/categories",columns:"ID, Название, Тип, Активна"}
 };
 const current=imports[source];
 async function importSection(file?:File){
  if(!file||!current||!org)return;
  setBusy(true);setMessage("");
  try{const body=new FormData();body.append("file",file);const result=await api<{imported:number}>("/api/"+current.endpoint+"/import",org,{method:"POST",body});setMessage("Импорт в раздел «"+current.title+"» завершён. Строк: "+result.imported)}
  catch(e){setMessage(e instanceof Error?e.message:"Ошибка импорта")}
  finally{setBusy(false)}
 }
 async function choose(file?:File){if(!file||!org)return;setBusy(true);setMessage("");try{const form=new FormData();form.append("file",file);const p=await api<Preview>("/api/import/poster/preview",org,{method:"POST",body:form});setPreview(p)}catch(e){setMessage(e instanceof Error?e.message:"Ошибка файла")}finally{setBusy(false)}}
 async function commit(){if(!preview||!warehouse)return;setBusy(true);try{const r=await api<{created:number;updated:number;total:number}>("/api/import/poster/commit",org,{method:"POST",body:JSON.stringify({organization_id:org,warehouse_id:warehouse,file_name:preview.file_name,rows:preview.rows})});setMessage(`Импорт завершён: создано ${r.created}, обновлено ${r.updated}`);setPreview(null)}catch(e){setMessage(e instanceof Error?e.message:"Ошибка импорта")}finally{setBusy(false)}}
 if(source)return <main className="shell"><Sidebar/><section className="content"><header><div><h1>Импорт: {current?.title||source}</h1><p>Данные загружаются только в выбранный раздел</p></div><button onClick={()=>history.back()}>Назад</button></header><article className="panel">{current?<><h2>{current.title}</h2><p>Столбцы Excel: {current.columns}</p><p>Используйте экспорт этого раздела как образец. Перед загрузкой проверьте данные: импорт создаёт или обновляет записи.</p><input type="file" accept=".xlsx,.xlsm" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file&&confirm("Загрузить файл в раздел «"+current.title+"»?"))importSection(file)}}/>{busy&&<p>Импорт выполняется…</p>}</>:<p>Для этого отчёта отдельный импорт ещё не реализован. Общий импорт товаров здесь отключён, чтобы не загружать данные в неверный раздел.</p>}{message&&<p role="status">{message}</p>}</article></section></main>;
 return <main className="shell"><Sidebar/><section className="content"><header><div><h1>Импорт из Poster</h1><p>CSV/XLSX: товары, ингредиенты, категории, цены, себестоимость и остатки</p></div></header>
 <article className="panel"><div className="formRow"><input type="file" accept=".csv,.xlsx,.xlsm" disabled={busy} onChange={e=>choose(e.target.files?.[0])}/><select value={warehouse} onChange={e=>setWarehouse(e.target.value)}>{setup?.warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></div><p>Сначала система покажет результат. Запись в базу начнётся только после подтверждения.</p>{message&&<div className="loginError">{message}</div>}</article>
 {preview&&<article className="panel" style={{marginTop:16}}><div className="panelTitle"><b>{preview.file_name}</b><span>{preview.summary.total} строк · {preview.summary.categories} категорий</span></div><div style={{overflow:"auto",maxHeight:460}}><table><thead><tr><th>Название</th><th>Тип</th><th>Категория</th><th>Остаток</th><th>Себестоимость</th><th>Цена</th></tr></thead><tbody>{preview.rows.slice(0,200).map((r,i)=><tr key={i}><td>{r.name}</td><td>{r.product_type}</td><td>{r.category||"—"}</td><td>{r.quantity} {r.unit}</td><td>{r.cost.toLocaleString("ru-RU")}</td><td>{r.price.toLocaleString("ru-RU")}</td></tr>)}</tbody></table></div>{preview.rows.length>200&&<p>Показаны первые 200 строк из {preview.rows.length}</p>}<button className="primary" disabled={busy||!warehouse} onClick={commit}>{busy?"Импорт...":"Подтвердить импорт"}</button></article>}
 </section></main>
}
