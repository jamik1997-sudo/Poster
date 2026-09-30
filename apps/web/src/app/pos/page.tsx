"use client";
import {useEffect,useMemo,useState} from "react";
import {useRouter} from "next/navigation";
import {api,getContext} from "@/lib/api";
type Product={id:string;name:string;price:number;barcode?:string|null;category_id?:string|null};
export default function Pos(){
 const [products,setProducts]=useState<Product[]>([]),[cart,setCart]=useState<Record<string,number>>({}),[q,setQ]=useState(""),[org,setOrg]=useState(""),[error,setError]=useState("");
 const router=useRouter();
 useEffect(()=>{getContext().then(c=>{setOrg(c.organization_id);return api<Product[]>("/api/products",c.organization_id)}).then(setProducts).catch(e=>{if(String(e).includes("AUTH"))router.replace("/login");else setError("Не удалось загрузить каталог")})},[router]);
 const list=products.filter(p=>p.name.toLowerCase().includes(q.toLowerCase())||(p.barcode||"").includes(q));
 const total=useMemo(()=>products.reduce((s,p)=>s+(cart[p.id]||0)*p.price,0),[products,cart]);
 const change=(id:string,d:number)=>setCart(c=>({...c,[id]:Math.max(0,(c[id]||0)+d)}));
 return <main className="pos"><section className="posCatalog"><div className="posTop"><div><b className="posLogo">P</b><strong>Касса</strong></div><input autoFocus value={q} onChange={e=>setQ(e.target.value)} placeholder="Поиск или штрихкод..."/><button onClick={()=>router.push("/dashboard")}>☰</button></div>
 <div className="cats"><button className="active">Все товары</button><button disabled>{products.length} позиций</button></div>
 {error?<div className="empty"><b>{error}</b></div>:<div className="products">{list.map(p=><button className="product" onClick={()=>change(p.id,1)} key={p.id}><span>▦</span><b>{p.name}</b><small>{p.price.toLocaleString("ru-RU")} сум</small></button>)}</div>}</section>
 <aside className="cart"><div className="cartHead"><div><h2>Новый заказ</h2><small>{org?"Онлайн":"Подключение..."}</small></div><button>•••</button></div><div className="cartLines">{products.filter(p=>cart[p.id]).map(p=><div className="line" key={p.id}><div><b>{p.name}</b><small>{p.price.toLocaleString("ru-RU")} сум</small></div><div className="qty"><button onClick={()=>change(p.id,-1)}>−</button><b>{cart[p.id]}</b><button onClick={()=>change(p.id,1)}>+</button></div><strong>{((cart[p.id]||0)*p.price).toLocaleString("ru-RU")}</strong></div>)}{total===0&&<div className="empty"><span>🧾</span><b>Чек пока пуст</b><p>Нажмите на товар, чтобы добавить его</p></div>}</div><div className="cartBottom"><button className="customer">＋ Добавить клиента</button><div className="totals"><span>Сумма <b>{total.toLocaleString("ru-RU")} сум</b></span><span>Скидка <b>0 сум</b></span><strong>Итого <b>{total.toLocaleString("ru-RU")} сум</b></strong></div><button className="pay" disabled={!total}>Оплатить <b>{total.toLocaleString("ru-RU")} сум</b></button></div></aside></main>
}