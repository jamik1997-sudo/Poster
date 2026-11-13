"use client";
import {FormEvent,useEffect,useState} from "react";
import {Sidebar} from "@/components/Sidebar";
import StatisticsImport from "@/components/StatisticsImport";
import {api,getContext} from "@/lib/api";
type Workshop={id:string;name:string;print_tickets:boolean};
export default function Workshops(){
 const[editing,setEditing]=useState("");
 const[org,setOrg]=useState(""),[rows,setRows]=useState<Workshop[]>([]),[show,setShow]=useState(false),[creating,setCreating]=useState(false),[name,setName]=useState(""),[print,setPrint]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function load(o=org){try{setRows(await api<Workshop[]>("/api/menu/workshops",o))}catch(e){setError(e instanceof Error?e.message:"Ошибка")}}
 useEffect(()=>{getContext().then(c=>{setOrg(c.organization_id);load(c.organization_id)}).catch(()=>setError("Не удалось определить фирму"))},[]);
 async function save(e:FormEvent){e.preventDefault();if(busy||!name.trim())return;setBusy(true);setError("");try{await api(editing?"/api/menu/workshops/"+editing:"/api/menu/workshops",org,{method:editing?"PATCH":"POST",body:JSON.stringify({organization_id:org,name:name.trim(),print_tickets:print})});setName("");setPrint(false);setCreating(false);setEditing("");await load()}catch(e){setError(e instanceof Error?e.message:"Не удалось создать цех")}finally{setBusy(false)}}
 return <main className="shell"><Sidebar/><section className="content"><header className="posterHeader"><div><h1>Цехи</h1><p>Создайте цех вручную или импортируйте из Poster</p></div><div className="headerActions"><button className="ghostButton" onClick={()=>setShow(true)}>Импорт из Poster</button><button className="primary" onClick={()=>{setEditing("");setName("");setPrint(false);setCreating(true)}}>Добавить цех</button></div></header>{error&&<p role="alert">{error}</p>}<article className="panel"><table><thead><tr><th>Название</th><th>Печатать бегунки</th><th></th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>{r.name}</td><td>{r.print_tickets?"Да":"Нет"}</td><td><button onClick={()=>{setEditing(r.id);setName(r.name);setPrint(r.print_tickets);setCreating(true)}}>Изменить</button></td></tr>)}{!rows.length&&<tr><td colSpan={2}>Пока нет цехов. Нажмите «Добавить цех» или используйте импорт.</td></tr>}</tbody></table></article>{show&&org&&<StatisticsImport mode="menu" section="workshops" org={org} onClose={()=>setShow(false)} onImported={()=>load()}/>}
 {creating&&<div className="drawerBackdrop"><form className="editorDrawer formGrid" onSubmit={save}><div className="panelTitle"><h2>{editing?"Редактировать цех":"Добавить цех"}</h2><button type="button" disabled={busy} onClick={()=>setCreating(false)}>×</button></div><label>Название<input autoFocus required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label><label><input type="checkbox" checked={print} onChange={e=>setPrint(e.target.checked)}/> Печатать бегунки</label><button className="primary" disabled={busy||!org}>{busy?"Сохранение…":"Сохранить"}</button>{error&&<p role="alert">{error}</p>}</form></div>}
 </section></main>
}
