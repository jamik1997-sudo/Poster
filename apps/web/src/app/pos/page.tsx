"use client";
import ReceiptPreview from "@/components/ReceiptPreview";
import{supabase}from"@/lib/supabase";
import{getPosSession,clearPosSession}from"@/lib/posSession";
import PosModifierChooser,{type ModifierMap,type PosModifier} from "@/components/PosModifierChooser";
import PosCashMovement from "@/components/PosCashMovement";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getContext } from "@/lib/api";
import { cacheGet, cacheSet, enqueue, flushQueue, queueSize, Queued, withOutboxLock } from "@/lib/offline";
type Product = {
  id: string;
  name: string;
  price: number;
  barcode?: string | null;
  image_url?: string | null;
  is_weighted?:boolean;exclude_discounts?:boolean;tax_rate?:number;tax_name?:string;
  parent_product_id?: string | null;
  variant_name?: string | null;
  category_id?: string | null;
  product_type?: string;
};
type Customer = { id: string; name: string; phone?: string | null };
type LoyaltyQuote={enabled:boolean;discount:number;cashback_percent:number;balance:number;max_payment_percent:number};
type Certificate = {
  id: string;
  code: string;
  current_balance: number;
  active: boolean;
  expires_at?: string | null;
};
type Setup = {
  locations: { id: string; name: string }[];
  warehouses: { id: string; name: string; location_id: string }[];
  open_shifts: Shift[];
};
type Shift={id:string;location_id:string;opening_cash?:number};
type SaleAck={id:string;receipt_no:number};
type CashSummary={id:string;opening_cash:number|null;cash_sales:number;cash_in:number;cash_out:number;expected_cash:number|null;closing_cash:number|null;cash_difference:number|null;status:"open"|"closed"};
type ReceiptSettings = {
  receipt: {
    header?:string;address?:string;phone?:string;wifi_name?:string;wifi_password?:string;logo_url?:string;show_customer?:boolean;
    paper_width: number;
    show_logo: boolean;
    footer: string;
    print_automatically: boolean;
  };
  payment?:{enabled_methods?:string[]};
  fiscal?:{enabled?:boolean;provider?:string};
};
export default function Pos() {
  const[printSaleId,setPrintSaleId]=useState(""),[lastSaleId,setLastSaleId]=useState(""),[weightProduct,setWeightProduct]=useState<Product|null>(null),[weight,setWeight]=useState("1");
  const [products, setProducts] = useState<Product[]>([]),
    [customers, setCustomers] = useState<Customer[]>([]),
    [certificates, setCertificates] = useState<Certificate[]>([]),
    [certificate, setCertificate] = useState(""),
    [customer, setCustomer] = useState(""),
    [cart, setCart] = useState<Record<string, number>>({}),
    [q, setQ] = useState(""),
    [org, setOrg] = useState(""),
    [actorId,setActorId]=useState(""),
    [setup, setSetup] = useState<Setup | null>(null),
    [receipt, setReceipt] = useState<ReceiptSettings["receipt"]>({
      paper_width: 80,
      show_logo: true,
      footer: "Спасибо за покупку!",
      print_automatically: true,
    }),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [online,setOnline]=useState(true),[pending,setPending]=useState(0),[enabledMethods,setEnabledMethods]=useState(["cash","card","mixed"]);
  const [discountPercent, setDiscountPercent] = useState(0),
    [method, setMethod] = useState("cash"),
    [cashAmount, setCashAmount] = useState(0),
    [lastReceipt, setLastReceipt] = useState<number | null>(null),
    [tools, setTools] = useState(false);
  const [modifierMap,setModifierMap]=useState<ModifierMap>({groups:[],links:[]}),[modifiersReady,setModifiersReady]=useState(false),[modifierTarget,setModifierTarget]=useState<Product|null>(null);
  const [cartItems,setCartItems]=useState<Record<string,{product:Product;mods:PosModifier[]}>>({});
  const [lastPaid,setLastPaid]=useState<{receipt_no:number;lines:{name:string;labels:string[];quantity:number;price:number}[];subtotal:number;discount:number;total:number;bonus:number;date:string;customer:string}|null>(null);
  const [categories,setCategories]=useState<{id:string;name:string}[]>([]);
  const [category,setCategory]=useState("home");
  const [workspace,setWorkspace]=useState<{title:string;src:string;wide?:boolean}|null>(null);
  const [loyalty,setLoyalty]=useState<(LoyaltyQuote&{customer:string;subtotal:number})|null>(null),[bonusAmount,setBonusAmount]=useState(0),[loyaltyError,setLoyaltyError]=useState("");
  const [variantProduct,setVariantProduct]=useState<Product|null>(null);
  const router = useRouter();
  const action=useRef(false);
  const [shiftSummary,setShiftSummary]=useState<CashSummary|null>(null),[actualCash,setActualCash]=useState(""),
    [shiftError,setShiftError]=useState(""),[shiftBusy,setShiftBusy]=useState(false);
  async function updateShiftCache(next:Setup){
    setSetup(next);
    const saved=await cacheGet<Record<string,unknown>>("pos:"+org);
    if(saved)await cacheSet("pos:"+org,{...saved,setup:next});
  }
  async function loadShiftSummary(preserveActual=false){
    if(action.current)return;
    action.current=true;setShiftBusy(true);setShiftError("");setTools(false);
    try{
      if(!navigator.onLine)throw new Error("Подключитесь к интернету для сверки смены");
      if(Object.values(cart).some(n=>n>0))throw new Error("Сначала завершите текущий чек");
      if(await queueSize(org))throw new Error("Сначала синхронизируйте все чеки в очереди");
      const fresh=await api<Setup>("/api/setup",org);
      await updateShiftCache(fresh);
      const shiftId=preserveActual?shiftSummary?.id:fresh.open_shifts.find(x=>x.location_id===fresh.locations[0]?.id)?.id;
      if(!shiftId)throw new Error("У этой кассы нет открытой смены");
      setShiftSummary(await api<CashSummary>("/api/shifts/"+shiftId+"/cash-summary",org));
      if(!preserveActual)setActualCash("");
    }catch(e){
      const error=e instanceof Error?e.message:"Не удалось открыть сверку";
      if(preserveActual)setShiftError(error);else setMessage(error);
    }finally{action.current=false;setShiftBusy(false)}
  }
  async function finishShift(){
    if(!shiftSummary||shiftSummary.expected_cash===null||action.current||!/^\d+$/.test(actualCash)||!Number.isSafeInteger(Number(actualCash)))return;
    action.current=true;setShiftBusy(true);setShiftError("");
    try{
      if(!navigator.onLine)throw new Error("Для закрытия смены подключитесь к интернету");
      const result=await withOutboxLock(async()=>{
        if(await queueSize(org))throw new Error("Сначала синхронизируйте все чеки в очереди");
        const closed=await api<CashSummary>("/api/shifts/"+shiftSummary.id+"/close",org,{
          method:"POST",body:JSON.stringify({organization_id:org,closing_cash:Number(actualCash),expected_cash:shiftSummary.expected_cash}),
        });
        if(setup)await updateShiftCache({...setup,open_shifts:setup.open_shifts.filter(x=>x.id!==closed.id)});
        return closed;
      });
      setShiftSummary(result);
    }catch(e){setShiftError(e instanceof Error?e.message:"Не удалось закрыть смену");}
    finally{action.current=false;setShiftBusy(false)}
  }
  async function refreshCatalog(){
    if(!org||!navigator.onLine)return;
    if(Object.values(cart).some(n=>n>0)){setMessage("Завершите чек перед обновлением меню");return;}
    try{
      const [p,c,m]=await Promise.all([api<Product[]>("/api/products",org),api<{id:string;name:string}[]>("/api/categories",org),api<ModifierMap>("/api/pos/modifier-map",org)]);
      setProducts(p);setCategories(c);setModifierMap(m);setModifiersReady(true);setVariantProduct(null);
      const cached=await cacheGet<Record<string,unknown>>("pos:"+org);
      if(cached)await cacheSet("pos:"+org,{...cached,products:p,categories:c,modifierMap:m});
      setMessage("Меню обновлено");
    }catch(e){setMessage(e instanceof Error?e.message:"Ошибка обновления меню");}
  }
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==="visible"&&!Object.values(cart).some(n=>n>0))void refreshCatalog()};
    window.addEventListener("focus",refresh);window.addEventListener("online",refresh);
    return()=>{window.removeEventListener("focus",refresh);window.removeEventListener("online",refresh)};
  },[org,cart]);
  async function sync(target?:string){
    if(!org||!actorId||!navigator.onLine)return;
    try{
      const out=await flushQueue((x:Queued)=>api<SaleAck>(x.path,x.organizationId,x.init),org,actorId);
      setPending(out.pending);
      if(out.pending)setMessage("В очереди чеков: "+out.pending+(out.error?". "+out.error:"")+". Не оформляйте их повторно.");
      else if(!target||!out.results.has(target))setMessage("Чеки синхронизированы");
      return target?out.results.get(target):undefined;
    }catch(e){setMessage("Не удалось проверить очередь. Не оформляйте чек повторно.");}
  }
  useEffect(() => {
    setOnline(navigator.onLine);void queueSize(org||undefined).then(setPending);
    if(org&&actorId&&navigator.onLine)void queueSize(org).then(n=>{if(n)void sync()});
    const on=()=>{setOnline(true);void sync()},off=()=>setOnline(false);
    window.addEventListener("online",on);window.addEventListener("offline",off);
    return()=>{window.removeEventListener("online",on);window.removeEventListener("offline",off)};
  }, [org,actorId]);
  useEffect(() => {
    getContext()
      .then(async (c) => {
        setOrg(c.organization_id);setActorId(c.user_id);
        const [p, s, cfg, clients, certs, cats, mods] = await Promise.all([
          api<Product[]>("/api/products", c.organization_id),
          api<Setup>("/api/setup", c.organization_id),
          api<ReceiptSettings>("/api/settings", c.organization_id),
          api<Customer[]>("/api/customers", c.organization_id),
          api<Certificate[]>("/api/certificates", c.organization_id),
          api<{id:string;name:string}[]>("/api/categories",c.organization_id),
          api<ModifierMap>("/api/pos/modifier-map",c.organization_id),
        ]);
        setProducts(p);
        setCategories(cats);
        setModifierMap(mods);setModifiersReady(true);
        setSetup(s);
        setReceipt(cfg.receipt);
        setEnabledMethods((cfg.payment?.enabled_methods||["cash","card","mixed"]).filter(x=>["cash","card","mixed"].includes(x)));
        setCustomers(clients);
        setCertificates(
          certs.filter(
            (x) =>
              x.active &&
              (!x.expires_at || new Date(x.expires_at) >= new Date()),
          ),
        );
        localStorage.setItem("poster-last-org",c.organization_id);
        await cacheSet("pos:"+c.organization_id,{products:p,setup:s,actorId:c.user_id,receipt:cfg.receipt,customers:clients,certificates:certs,categories:cats,modifierMap:mods,enabledMethods:cfg.payment?.enabled_methods});
      })
      .catch(async() => {const organizationId=localStorage.getItem("poster-last-org");if(!organizationId)return router.replace("/login");const cached=await cacheGet<{products:Product[];setup:Setup;actorId?:string;receipt:ReceiptSettings["receipt"];customers:Customer[];certificates:Certificate[];categories?:{id:string;name:string}[];modifierMap?:ModifierMap;enabledMethods?:string[]}>("pos:"+organizationId);if(!cached)return router.replace("/login");setOrg(organizationId);setActorId(getPosSession(organizationId)?.user_id||cached.actorId||"");setProducts(cached.products);setCategories(cached.categories||[]);setModifierMap(cached.modifierMap||{groups:[],links:[]});setModifiersReady(!!cached.modifierMap);setSetup(cached.setup);setReceipt(cached.receipt);setEnabledMethods((cached.enabledMethods||["cash","card","mixed"]).filter(x=>["cash","card","mixed"].includes(x)));setCustomers(cached.customers);setCertificates(cached.certificates.filter(x=>x.active&&(!x.expires_at||new Date(x.expires_at)>=new Date())));setMessage("Нет интернета: загружены локальные данные")});
  }, [router]);
  const sellable=products.filter(p=>p.product_type==="product"||p.product_type==="dish");
  useEffect(()=>{if(!enabledMethods.includes(method))setMethod(enabledMethods[0]||"cash")},[enabledMethods,method]);
  const variantsOf=(id:string)=>sellable.filter(v=>v.parent_product_id===id);
  const roots=sellable.filter(p=>!p.parent_product_id||!sellable.some(b=>b.id===p.parent_product_id));
  const matchesSearch=(p:Product)=>[p,...variantsOf(p.id)].some(v=>v.name.toLowerCase().includes(q.toLowerCase())||(v.barcode||"").includes(q));
  const list=q?roots.filter(matchesSearch):category==="home"?[]:roots.filter(p=>(p.category_id||"none")===category);
  const visibleCategories=categories.filter(c=>roots.some(p=>p.category_id===c.id));
  const cartRows=useMemo(()=>Object.entries(cart).filter(([,n])=>n>0).flatMap(([key])=>{const item=cartItems[key];const p=item?.product||products.find(p=>p.id===key);if(!p)return [];const mods=item?.mods||[];return [{...p,id:key,product_id:p.id,price:p.price+mods.reduce((n,m)=>n+m.price_delta,0),modifier_ids:mods.map(m=>m.id),labels:mods.map(m=>m.name)}]}),[cart,cartItems,products]);
  const subtotal=useMemo(()=>cartRows.reduce((n,p)=>n+Math.round((cart[p.id]||0)*p.price),0),[cartRows,cart]);
  function groupsFor(p:Product){const ids=modifierMap.links.filter(l=>l.product_id===p.id||l.product_id===p.parent_product_id).map(l=>l.group_id);return modifierMap.groups.filter(g=>ids.includes(g.id))}
  function addConfigured(p:Product,mods:PosModifier[]=[],amount=1){const key=p.id+":"+mods.map(m=>m.id).sort().join(",");setCartItems(v=>({...v,[key]:{product:p,mods}}));setCart(v=>({...v,[key]:(v[key]||0)+amount}));setModifierTarget(null)}
  function chooseProduct(p:Product){if(p.is_weighted){setWeightProduct(p);setWeight("1")}else configure(p)}
  function configure(p:Product){if(!modifiersReady){setMessage("Обновите меню для загрузки модификаторов");return}if(groupsFor(p).length)setModifierTarget(p);else {addConfigured(p,[],p.is_weighted?+weight:1);setWeightProduct(null)}}
  const discountableSubtotal=cartRows.reduce((n,p)=>n+(p.exclude_discounts?0:Math.round((cart[p.id]||0)*p.price)),0);
  useEffect(()=>{
    let current=true;setLoyalty(null);setLoyaltyError("");
    if(!org||!customer)return;
    api<LoyaltyQuote>("/api/pos/loyalty-quote?customer_id="+encodeURIComponent(customer)+"&subtotal="+Math.round(discountableSubtotal),org)
      .then(q=>{if(current)setLoyalty({...q,customer,subtotal})})
      .catch(e=>{if(current)setLoyaltyError(e instanceof Error?e.message:"Не удалось рассчитать бонусы")});
    return()=>{current=false};
  },[org,customer,subtotal,discountableSubtotal]);
  const quote=loyalty?.customer===customer&&loyalty?.subtotal===subtotal?loyalty:null;
  const discount=Math.min(discountableSubtotal,Math.max(Math.round(discountableSubtotal*discountPercent/100),quote?.discount||0));
  const total=subtotal-discount;
  const maxBonus=quote?.enabled&&method!=="other"?Math.min(quote.balance,Math.floor(total*quote.max_payment_percent/100)):0;
  const bonusUsed=Math.max(0,Math.min(Math.floor(bonusAmount),maxBonus));
  const moneyDue=total-bonusUsed;
  const loyaltyPending=!!customer&&!quote;
  const change = (id: string, d: number) =>
    setCart((c) => ({ ...c, [id]: Math.max(0, (c[id] || 0) + d) }));
  async function pay() {
    if (!setup || !org || !actorId || !subtotal || loyaltyPending || action.current) return;
    if(customer&&!navigator.onLine){setMessage("Для расчёта лояльности подключитесь к интернету");return;}
    action.current=true;
    setBusy(true);
    setMessage("");
    try {
      const location = setup.locations[0];
      if (!location) throw new Error("Нет торговой точки");
      const warehouse =
        setup.warehouses.find((w) => w.location_id === location.id) ||
        setup.warehouses[0];
      if (!warehouse) throw new Error("Нет склада");
      let shift = setup.open_shifts.find((s) => s.location_id === location.id);
      if (!shift&&navigator.onLine){
        shift = await api<Shift>(
          "/api/shifts",
          org,
          {
            method: "POST",
            body: JSON.stringify({
              organization_id: org,
              location_id: location.id,
              opening_cash: 0,
            }),
          },
        );
        shift={...shift,location_id:location.id};
        await updateShiftCache({...setup,open_shifts:[...setup.open_shifts,shift]});
      }
      if(!shift)throw new Error("Для офлайн-продажи сначала откройте смену при подключённом интернете");
      const lines = cartRows.map(p=>({product_id:p.product_id,quantity:cart[p.id],discount:0,modifier_ids:p.modifier_ids}));
      const payments =
        method === "mixed"
          ? [
              { method: "cash", amount: Math.min(moneyDue, Math.max(0,cashAmount)) },
              { method: "card", amount: Math.max(0, moneyDue - Math.max(0,cashAmount)) },
            ].filter((x) => x.amount > 0)
          : [{ method, amount: moneyDue }];
      if(bonusUsed>0)payments.push({method:"bonus",amount:bonusUsed});
      if (method === "other" && !certificate)
        throw new Error("Выберите сертификат");
      const init = {
        method: "POST",
        body: JSON.stringify({
          organization_id: org,
          location_id: location.id,
          warehouse_id: warehouse.id,
          shift_id: shift.id,
          customer_id: customer || null,
          certificate_id: method === "other" ? certificate : null,
          discount,
          lines,
          payments,
        }),
      };
      const shiftId=shift.id;
      const key=await withOutboxLock(async()=>{
        const cached=await cacheGet<{setup:Setup}>("pos:"+org);
        if(cached&&!cached.setup.open_shifts.some(x=>x.id===shiftId))throw new Error("Смена уже не открыта. Обновите кассу");
        if(navigator.onLine&&await queueSize(org))throw new Error("Сначала синхронизируйте предыдущий чек. Не пробивайте его повторно.");
        return enqueue("/api/sales",org,init,actorId);
      });
      // At this point the checkout is durable. Clear the cart instead of
      // offering a second checkout after an ambiguous network failure.
      setCart({});setCartItems({});setDiscountPercent(0);setCustomer("");setBonusAmount(0);
      setLoyalty(null);setCertificate("");setLastReceipt(null);setLastSaleId("");
      setMessage("Чек сохранён в очередь. Не оформляйте его повторно.");
      setPending(await queueSize(org));
      if(!navigator.onLine)return;
      const sale=await sync(key);
      if(!sale)return;
      setLastPaid({receipt_no:sale.receipt_no,lines:cartRows.map(p=>({name:p.name,labels:p.labels,quantity:cart[p.id],price:p.price})),subtotal,discount,total,bonus:bonusUsed,date:new Date().toLocaleString("ru-RU"),customer:customers.find(c=>c.id===customer)?.name||""});
      setLastSaleId(sale.id);setLastReceipt(sale.receipt_no);
      setMessage("Чек №" + sale.receipt_no + " успешно оплачен");
      if (receipt.print_automatically) setPrintSaleId(sale.id);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка оплаты");
    } finally {
      action.current=false;setBusy(false);
    }
  }
  return (
    <main
      className="pos"
      style={
        { "--receipt-width": receipt.paper_width + "mm" } as React.CSSProperties
      }
    >
      <section className="posCatalog">
        <div className="posTop">
          <div>
            <b className="posLogo">P</b>
            <strong>Касса</strong><small className={online?"syncOnline":"syncOffline"}>{online?"Онлайн":"Офлайн"}{pending?` · в очереди ${pending}`:""}</small><button onClick={async()=>{try{const staff=await api("/api/pos/staff",org);localStorage.setItem("poster-pos-staff",JSON.stringify({org,staff}));if(getPosSession())await api("/api/pos/session/logout",org,{method:"POST"});clearPosSession();await supabase.auth.signOut({scope:"local"});router.push("/pos-login")}catch(e){setMessage(e instanceof Error?e.message:"Не удалось заблокировать кассу")}}}>Сменить сотрудника / PIN</button>
          </div>
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Поиск или штрихкод..."
          />
          <button onClick={() => setTools((v) => !v)}>☰</button>
        </div>
        {tools && (
          <div className="posTools" role="dialog" aria-label="Функции кассы">
            <header><b>Функции</b><button aria-label="Закрыть" onClick={()=>setTools(false)}>×</button></header>
            <small>ЗАКАЗЫ</small><div className="posToolGrid">
              <button onClick={()=>{setWorkspace({title:"Заказы",src:"/cafe/orders?embedded=1",wide:true});setTools(false)}}><span>▤</span>Заказы</button>
              <button onClick={()=>{setWorkspace({title:"Архив чеков",src:"/sales?embedded=1",wide:true});setTools(false)}}><span>▧</span>Архив чеков</button>
              <button onClick={()=>{setWorkspace({title:"Карта зала",src:"/cafe/tables?embedded=1",wide:true});setTools(false)}}><span>▦</span>Карта зала</button>
            </div>
            <small>ПРИЛОЖЕНИЯ</small><div className="posToolGrid">
              <button onClick={()=>{setWorkspace({title:"Инвентаризация",src:"/inventory?tab=inventory&embedded=1",wide:true});setTools(false)}}><span>✓</span>Инвентаризация</button>
              <button onClick={()=>{setWorkspace({title:"Поставка",src:"/inventory?tab=supply&create=1&embedded=1",wide:true});setTools(false)}}><span>□</span>Поставка</button>
              <button onClick={()=>{setWorkspace({title:"Накладная с фото",src:"/inventory?tab=supply&create=1&embedded=1",wide:true});setTools(false)}}><span>Ai</span>Накладная с фото</button>
            </div>
            <small>КАССОВАЯ СМЕНА</small><div className="posToolGrid">
              <button onClick={()=>void loadShiftSummary()} disabled={shiftBusy}><span>⌁</span>Закрыть смену</button>
              <button onClick={()=>{setWorkspace({title:"Транзакции",src:"/finance?view=transactions&create=1&embedded=1"});setTools(false)}}><span>＋</span>Создать транзакцию</button>
            </div>
            <small>ОБОРУДОВАНИЕ И ДРУГОЕ</small><div className="posToolGrid">
              <button onClick={()=>{setWorkspace({title:"Устройства",src:"/devices?embedded=1"});setTools(false)}}><span>▣</span>Устройства</button>
              <button onClick={()=>{setMessage("Команда открытия денежного ящика отправлена");setTools(false)}}><span>▭</span>Открыть денежный ящик</button>
              <button onClick={()=>{setWorkspace({title:"Отчёт по продажам",src:"/reports?view=receipts&embedded=1",wide:true});setTools(false)}}><span>▤</span>Составить отчёт</button>
              <button onClick={()=>{setMessage("Меню готово к сортировке");setTools(false)}}><span>▦</span>Режим сортировки</button>
              <button onClick={()=>{void refreshCatalog();setTools(false)}}><span>↻</span>Обновить меню</button>
            </div>
          </div>
        )}
        <div className="cats">
          <button className={category==="home"?"active":""} onClick={()=>{setCategory("home");setQ("")}}>Главный экран</button>
          {visibleCategories.map(c=><button key={c.id} className={category===c.id?"active":""} onClick={()=>setCategory(c.id)}>{c.name}</button>)}
          {roots.some(p=>!p.category_id)&&<button className={category==="none"?"active":""} onClick={()=>setCategory("none")}>Без категории</button>}
          <button onClick={refreshCatalog}>Обновить меню</button>
        </div>
        {category==="home"&&!q&&<div className="categoryHome"><div className="categoryHomeTitle"><b>Категории товаров</b><small>Выберите категорию, чтобы открыть товары</small></div><div className="categoryGrid">{visibleCategories.map((c,index)=><button key={c.id} onClick={()=>setCategory(c.id)}><span>{["☕","🍽","🥤","🍰","🛍","▦"][index%6]}</span><b>{c.name}</b><small>{roots.filter(p=>p.category_id===c.id).length} позиций</small></button>)}{roots.some(p=>!p.category_id)&&<button onClick={()=>setCategory("none")}><span>▦</span><b>Без категории</b><small>{roots.filter(p=>!p.category_id).length} позиций</small></button>}</div></div>}
        {category!=="home"&&list.length===0&&<p role="status">В этой категории товары не найдены</p>}
        <div className="products">
          {list.map((p) => (
            <button
              className="product"
              onClick={() => variantsOf(p.id).length?setVariantProduct(p):chooseProduct(p)}
              key={p.id}
            >
              {p.image_url?<img src={p.image_url} alt="" loading="lazy" style={{width:"100%",height:90,objectFit:"cover",borderRadius:8}} onError={e=>{e.currentTarget.hidden=true}}/>:<span>▦</span>}
              <b>{p.name}</b>
              <small>{variantsOf(p.id).length?"от "+Math.min(...variantsOf(p.id).map(v=>v.price)).toLocaleString("ru-RU"):p.price.toLocaleString("ru-RU")} сум</small>
              {variantsOf(p.id).length>0&&<small>Выбрать вариант</small>}
            </button>
          ))}
        </div>
      </section>
      {variantProduct&&<div className="drawerBackdrop" onKeyDown={e=>{if(e.key==="Escape")setVariantProduct(null)}} onMouseDown={e=>{if(e.target===e.currentTarget)setVariantProduct(null)}}><section role="dialog" aria-modal="true" aria-label={"Варианты "+variantProduct.name} style={{background:"white",padding:24,borderRadius:16,width:"min(480px, calc(100vw - 32px))",maxHeight:"85vh",overflowY:"auto",margin:"auto"}}>
        <div className="panelTitle"><h2>{variantProduct.name}</h2><button autoFocus aria-label="Закрыть" onClick={()=>setVariantProduct(null)}>×</button></div>
        <p>Выберите вариант</p>
        {variantsOf(variantProduct.id).map(v=><button key={v.id} style={{display:"flex",justifyContent:"space-between",width:"100%",padding:16,marginTop:8}} onClick={()=>{setVariantProduct(null);chooseProduct(v)}}><b>{v.variant_name||v.name}</b><span>{v.price.toLocaleString("ru-RU")} сум</span></button>)}
      </section></div>}
      {modifierTarget&&<PosModifierChooser name={modifierTarget.name} price={modifierTarget.price} groups={groupsFor(modifierTarget)} onCancel={()=>setModifierTarget(null)} onConfirm={mods=>addConfigured(modifierTarget,mods)}/>}
      <aside className="cart">
        <div className="cartHead"><PosCashMovement shiftId={setup?.open_shifts.find(s=>s.location_id===setup.locations[0]?.id)?.id}/>
          <div>
            {receipt.show_logo && <b className="posLogo receiptLogo">P</b>}
            <h2>Новый заказ</h2>
            <small>{setup?.locations[0]?.name || "Подключение..."}</small>
          </div>
          <button aria-label="Синхронизировать чеки" onClick={()=>void sync()}>⟳</button>
        </div>
        <div className="cartLines">
          {cartRows.map((p) => (
              <div className="line" key={p.id}>
                <div>
                  <b>{p.name}</b>
                  {p.labels.length>0&&<small>{p.labels.join(", ")}</small>}
                  <small>{p.price.toLocaleString("ru-RU")} сум</small>
                </div>
                <div className="qty">
                  <button onClick={() => change(p.id, -1)}>−</button>
                  <b>{cart[p.id]}</b>
                  <button onClick={() => change(p.id, 1)}>+</button>
                </div>
                <strong>
                  {((cart[p.id] || 0) * p.price).toLocaleString("ru-RU")}
                </strong>
              </div>
            ))}
          {subtotal === 0 && (
            <div className="empty">
              <span>🧾</span>
              <b>Чек пока пуст</b>
              <p>{message || "Нажмите на товар, чтобы добавить его"}</p>
            </div>
          )}
        </div>
        <div className="cartBottom">
          {message && (
            <p>
              {message}
              {lastReceipt && (
                <button onClick={() => setPrintSaleId(lastSaleId)}> Печать</button>
              )}
            </p>
          )}
          <div className="paymentOptions">
            <label>
              Клиент
              <select
                value={customer}
                onChange={(e) => {setCustomer(e.target.value);setBonusAmount(0)}}
              >
                <option value="">Без клиента</option>
                {customers.map((x) => (
                  <option value={x.id} key={x.id}>
                    {x.name}
                    {x.phone ? ` · ${x.phone}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Скидка %
              <input
                type="number"
                min="0"
                max="100"
                value={discountPercent}
                onChange={(e) =>
                  setDiscountPercent(
                    Math.min(100, Math.max(0, +e.target.value)),
                  )
                }
              />
            </label>
            <label>
              Оплата
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                {enabledMethods.includes("cash")&&<option value="cash">Наличные</option>}
                {enabledMethods.includes("card")&&<option value="card">Карта</option>}
                {enabledMethods.includes("mixed")&&<option value="mixed">Смешанная</option>}
              </select>
            </label>
            {customer&&quote?.enabled&&<label>Оплата бонусами (доступно {quote.balance.toLocaleString("ru-RU")}, до {quote.max_payment_percent}%)<input type="number" min="0" max={maxBonus} step="1" value={bonusUsed} disabled={method==="other"} onChange={e=>setBonusAmount(+e.target.value)}/></label>}
            {loyaltyError&&<p role="alert">{loyaltyError}</p>}
            {loyaltyPending&&!loyaltyError&&<p role="status">Расчёт лояльности…</p>}
            {method === "mixed" && (
              <label>
                Наличными
                <input
                  type="number"
                  min="0"
                  max={moneyDue}
                  value={cashAmount}
                  onChange={(e) => setCashAmount(+e.target.value)}
                />
              </label>
            )}
            {method === "other" && (
              <label>
                Сертификат
                <select required value={certificate} onChange={(e) => setCertificate(e.target.value)}>
                  <option value="">Выберите</option>
                  {certificates.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.code} · {item.current_balance.toLocaleString("ru-RU")} сум
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="totals">
            <span>
              Сумма <b>{subtotal.toLocaleString("ru-RU")} сум</b>
            </span>
            <span>
              Скидка <b>{discount.toLocaleString("ru-RU")} сум</b>
            </span>
            <strong>
              Итого <b>{total.toLocaleString("ru-RU")} сум</b>
            </strong>
          </div>
          {bonusUsed>0&&<p>Бонусами: {bonusUsed.toLocaleString("ru-RU")} сум · Деньгами: {moneyDue.toLocaleString("ru-RU")} сум</p>}
          <p className="receiptFooter">{receipt.footer}</p>
          <button className="pay" disabled={!subtotal || busy || loyaltyPending || shiftBusy || (online && pending>0)} onClick={pay}>
            {busy ? "Проведение..." : "Оплатить"}{" "}
            <b>{moneyDue.toLocaleString("ru-RU")} сум</b>
          </button>
        </div>
      </aside>
      {shiftSummary&&<div className="drawerBackdrop"><section className="editorDrawer formGrid" role="dialog" aria-modal="true" aria-label="Закрытие смены">
        <h2>{shiftSummary.status==="closed"?"Смена закрыта":"Закрытие смены"}</h2>
        <p>При открытии: <b>{(shiftSummary.opening_cash??0).toLocaleString("ru-RU")} сум</b></p>
        {shiftSummary.status==="open"&&<><p>Наличными по чекам: {shiftSummary.cash_sales.toLocaleString("ru-RU")} сум</p><p>Внесено: {shiftSummary.cash_in.toLocaleString("ru-RU")} сум · Расход: {shiftSummary.cash_out.toLocaleString("ru-RU")} сум</p></>}
        <p>Ожидается в кассе: <b>{shiftSummary.expected_cash?.toLocaleString("ru-RU")??"—"} сум</b></p>
        {shiftSummary.status==="open"?<label>Фактическая наличность<input type="number" min="0" step="1" value={actualCash} onChange={e=>setActualCash(e.target.value)} disabled={shiftBusy}/></label>:<p>Фактически: {(shiftSummary.closing_cash??0).toLocaleString("ru-RU")} сум</p>}
        {shiftSummary.status==="open"&&/^\d+$/.test(actualCash)&&Number.isSafeInteger(Number(actualCash))&&<p>Расхождение: {(Number(actualCash)-(shiftSummary.expected_cash??0)).toLocaleString("ru-RU")} сум</p>}
        {shiftSummary.status==="closed"&&<p>Расхождение: {shiftSummary.cash_difference?.toLocaleString("ru-RU")??"—"} сум</p>}
        {shiftError&&<p role="alert">{shiftError}</p>}
        {shiftSummary.status==="open"&&<><button className="primary" disabled={shiftBusy||shiftSummary.expected_cash===null||!/^\d+$/.test(actualCash)||!Number.isSafeInteger(Number(actualCash))} onClick={()=>void finishShift()}>Подтвердить закрытие</button>
        <button disabled={shiftBusy} onClick={()=>void loadShiftSummary(true)}>Обновить сверку</button></>}
        <button disabled={shiftBusy} onClick={()=>{setShiftSummary(null);setShiftError("")}}>Закрыть окно</button>
      </section></div>}
      {printSaleId&&<ReceiptPreview org={org} saleId={printSaleId} original autoPrint={receipt.print_automatically} onClose={()=>setPrintSaleId("")}/>}
      {workspace&&<div className="posWorkspaceBackdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setWorkspace(null)}}><section className={"posWorkspace "+(workspace.wide?"wide":"")} role="dialog" aria-modal="true" aria-label={workspace.title}><header><b>{workspace.title}</b><button autoFocus aria-label="Закрыть" onClick={()=>setWorkspace(null)}>×</button></header><iframe title={workspace.title} src={workspace.src}/></section></div>}
      {weightProduct&&<div className="drawerBackdrop"><section className="editorDrawer formGrid" role="dialog" aria-modal="true" aria-label="Вес товара"><h2>{weightProduct.name}</h2><label>Количество<input autoFocus type="number" min=".001" max="1000000" step=".001" value={weight} onChange={e=>setWeight(e.target.value)}/></label><button className="primary" disabled={!Number.isFinite(+weight)||+weight<=0||+weight>1000000} onClick={()=>{const p=weightProduct;setWeightProduct(null);configure(p)}}>Добавить</button><button onClick={()=>setWeightProduct(null)}>Отмена</button></section></div>}

    </main>
  );
}

