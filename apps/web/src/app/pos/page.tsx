"use client";
import {useEffect,useMemo,useState} from "react";
import {useRouter} from "next/navigation";
import {api,getContext} from "@/lib/api";
type Product={id:string;name:string;price:number;barcode?:string|null};
type Setup={locations:{id:string;name:string}[];warehouses:{id:string;name:string;location_id:string|null}[];open_shifts:{id:string;location_id:string}[]};
export default function Pos(){
 const [products,setProducts]=useState<Product[]>([]),[cart,setCart]=useState<Record<string,number>>({}),[q,setQ]=useState(""),[org,setOrg]=useState(""),[setup,setSetup]=useState<Setup|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const router=useRouter();
 useEffect(()=>{(async()=>{try{const c=await getContext();setOrg(c.organization_id);const [p,s]=await Promise.all([api<Product[]>("/api/products",c.organization_id),api<Setup>("/api/setup",c.organization_id)]);setProducts(p);setSetup(s)}catch(e){if(String(e).includes("AUTH"))router.replace("/login");else setMessage("Не удалось подключиться к кассе")}})()},[router]);
 const list=products.filter(p=>p.name.toLowerCase().includes(q.toLowerCase())||(p.barcode||"").includes(q));
 const total=useMemo(()=>products.reduce((s,p)=>s+(cart[p.id]||0)*p.price,0),[products,cart]);
 const change=(id:string,d:number)=>setCart(c=>({...c,[id]:Math.max(0,(c[id]||0)+d)}));
 async function pay(){
  if(!setup?.locations[0]||!setup.warehouses[0]||!total)return setMessage("Сначала настройте точку и склад");
  setBusy(true);setMessage("");
  try{
   const location=setup.locations[0],warehouse=setup.warehouses.find(w=>w.location_id===location.id)||setup.warehouses[0];
   let shift=setup.open_shifts.find(s=>s.location_id===location.id);
   if(!shift){shift=await api<{id:string;location_id:string}>("/api/shifts",org,{method:"POST",body:JSON.stringify({organization_id:org,location_id:location.id,opening_cash:0})})}
   const lines=products.filter(p=>cart[p.id]).map(p=>({product_id:p.id,quantity:cart[p.id],discount:0}));
   const sale=await api<{receipt_no:number}>("/api/sales",org,{method:"POST",body:JSON.stringify({organization_id:org,location_id:location.id,warehouse_id:warehouse.id,shift_id:shift.id,discount:0,lines,payments:[{method:"cash",amount:total}]})});
   setCart({});setMessage("Чек №"+sale.receipt_no+" успешно оплачен");
  }catch(e){setMessage(e instanceof Error?e.message:"Ошибка оплаты")}finally{setBusy(false)}
 }
 return <main className="pos"><section className="posCatalog"><div className="posTop"><div><b className="posLogo">P</b><strong>Касса</strong></div><input autoFocus value={q} onChange={e=>setQ(e.target.value)} placeholder="Поиск или штрихкод..."/><button onClick={()=>router.push("/dashboard")}>☰</button></div><div className="cats"><button className="active">Все товары</button><button disabled>{products.length} позиций</button></div>{message&&<div style={{padding:"0 20px 12px",fontWeight:700}}>{message}</div>}<div className="products">{list.map(p=><button className="product" onClick={()=>change(p.id,1)} key={p.id}><span>▦</span><b>{p.name}</b><small>{p.price.toLocaleString("ru-RU")} сум</small></button>)}</div></section><aside className="cart"><div className="cartHead"><div><h2>Новый заказ</h2><small>{setup?.open_shifts.length?"Смена открыта":"Смена откроется при оплате"}</small></div><button>•••</button></div><div className="cartLines">{products.filter(p=>cart[p.id]).map(p=><div className="line" key={p.id}><div><b>{p.name}</b><small>{p.price.toLocaleString("ru-RU")} сум</small></div><div className="qty"><button onClick={()=>change(p.id,-1)}>−</button><b>{cart[p.id]}</b><button onClick={()=>change(p.id,1)}>+</button></div><strong>{((cart[p.id]||0)*p.price).toLocaleString("ru-RU")}</strong></div>)}{total===0&&<div className="empty"><span>🧾</span><b>Чек пока пуст</b><p>Нажмите на товар, чтобы добавить его</p></div>}</div><div className="cartBottom"><button className="customer">＋ Добавить клиента</button><div className="totals"><span>Сумма <b>{total.toLocaleString("ru-RU")} сум</b></span><span>Скидка <b>0 сум</b></span><strong>Итого <b>{total.toLocaleString("ru-RU")} сум</b></strong></div><button className="pay" disabled={!total||busy} onClick={pay}>{busy?"Оплата...":"Оплатить"} <b>{total.toLocaleString("ru-RU")} сум</b></button></div></aside></main>
}