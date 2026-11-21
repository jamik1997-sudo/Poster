"use client";
import Link from "next/link";
import {useEffect,useMemo,useState} from "react";
import {useRouter} from "next/navigation";
import {Sidebar} from "@/components/Sidebar";
import {api,getContext} from "@/lib/api";

type Summary={revenue:number;checks:number;refunds:number;avg_check:number;gross_profit:number};
type Stock={warehouse:{id:string;name:string};items:{quantity:number;products:{id:string;name:string}}[]};
type SetupStep={id:string;icon:string;title:string;text:string;href:string;action:string};

const steps:SetupStep[]=[
 {id:"staff",icon:"👥",title:"Добавьте сотрудников",text:"Присвойте должности и настройте права доступа к кассе и админ-панели.",href:"/employees",action:"Создать команду"},
 {id:"menu",icon:"☰",title:"Заполните меню",text:"Объедините товары и техкарты в категории, которые увидят кассиры и гости.",href:"/catalog/new",action:"Наполнить меню"},
 {id:"pos",icon:"▣",title:"Установите кассу",text:"Откройте веб-кассу на компьютере, планшете или смартфоне сотрудника.",href:"/pos",action:"Открыть кассу"},
 {id:"devices",icon:"▦",title:"Подключите устройства",text:"Настройте принтеры, сканеры штрихкодов, весы и денежный ящик.",href:"/devices",action:"Настроить оборудование"},
 {id:"stock",icon:"▤",title:"Актуализируйте остатки",text:"Добавьте поставку или проведите инвентаризацию для точного складского учёта.",href:"/inventory?tab=supply&create=1",action:"Создать поставку"},
 {id:"qr",icon:"▧",title:"Подготовьте меню для гостей",text:"Проверьте категории, цены и изображения перед запуском онлайн-меню.",href:"/catalog",action:"Проверить меню"}
];
const guides=[
 ["Начало работы","Короткий маршрут от регистрации компании до первой продажи.","/help"],
 ["Админ-панель","Настройте меню, сотрудников, склад, финансы и отчётность.","/settings"],
 ["Касса Poster Next","Принимайте заказы, применяйте скидки и печатайте чеки.","/pos"],
 ["Кафе и ресторан","Создайте залы и столы, отправляйте заказы на кухню.","/cafe"],
 ["Оборудование","Подключите рабочие места, принтеры и кассовые устройства.","/devices"],
 ["Импорт из Poster","Перенесите товары, ингредиенты, техкарты и статистику.","/import"]
] as const;

export default function Dashboard(){
 const[data,setData]=useState<Summary>({revenue:0,checks:0,refunds:0,avg_check:0,gross_profit:0}),[low,setLow]=useState(0),[completed,setCompleted]=useState<string[]>([]);
 const router=useRouter();
 useEffect(()=>{const saved=JSON.parse(localStorage.getItem("poster-onboarding-completed")||"[]");if(Array.isArray(saved))setCompleted(saved)},[]);
 useEffect(()=>{getContext().then(async c=>{const[d,s]=await Promise.all([api<Summary>("/api/dashboard/summary",c.organization_id),api<Stock[]>("/api/stock",c.organization_id)]);setData(d);setLow(s.flatMap(x=>x.items).filter(x=>Number(x.quantity)<=0).length)}).catch(()=>router.replace("/login"))},[router]);
 const progress=useMemo(()=>Math.round(completed.length/steps.length*100),[completed]);
 function toggle(id:string){setCompleted(current=>{const next=current.includes(id)?current.filter(x=>x!==id):[...current,id];localStorage.setItem("poster-onboarding-completed",JSON.stringify(next));return next})}
 const cards=[["Выручка сегодня",data.revenue.toLocaleString("ru-RU")+" сум"],["Чеков",String(data.checks)],["Средний чек",Number(data.avg_check).toLocaleString("ru-RU")+" сум"],["Валовая прибыль",Number(data.gross_profit).toLocaleString("ru-RU")+" сум"]];
 return <main className="shell"><Sidebar/><section className="content onboardingPage">
  <header><div><h1>Начало работы</h1><p>{new Date().toLocaleDateString("ru-RU",{day:"numeric",month:"long",year:"numeric"})}</p></div><button className="primary" onClick={()=>router.push("/pos")}>Открыть веб-версию кассы</button></header>
  <section className="onboardingHero"><div><span className="eyebrow">НАСТРОЙКА POSTER NEXT</span><h2>Настройте систему под свои потребности</h2><p>Передайте системе рутинные процессы и сосредоточьтесь на обслуживании гостей. Отмечайте завершённые шаги по мере настройки аккаунта.</p></div><div className="onboardingProgress"><strong>{progress}%</strong><span>{completed.length} из {steps.length} шагов</span><div><i style={{width:progress+"%"}}/></div></div></section>
  <section className="onboardingSteps">{steps.map((step,index)=>{const done=completed.includes(step.id);return <article className={done?"done":""} key={step.id}><button className="stepCheck" type="button" aria-label={done?"Пометить как незавершённое":"Пометить как завершённое"} onClick={()=>toggle(step.id)}>{done?"✓":index+1}</button><span className="stepIcon">{step.icon}</span><div><h3>{step.title}</h3><p>{step.text}</p><Link href={step.href}>{step.action}</Link></div><button className="stepStatus" type="button" onClick={()=>toggle(step.id)}>{done?"Пометить как незавершённое":"Отметить завершённым"}</button></article>})}</section>
  <section className="onboardingBanner"><div><span>QR</span><div><h2>Онлайн-меню, оплата и отзывы</h2><p>Подготовьте каталог с фотографиями и актуальными ценами — он станет основой цифрового меню.</p></div></div><Link href="/catalog">Настроить меню</Link></section>
  <section className="onboardingGuides"><h2>Пошаговые инструкции и основные разделы</h2><div>{guides.map(([title,text,href])=><article key={title}><span>→</span><Link href={href}>{title}</Link><p>{text}</p></article>)}</div></section>
  <section className="posInstall"><div><span className="posInstallLogo">P</span><div><h2>Poster Next POS</h2><p>Касса работает прямо в браузере на компьютере, планшете и смартфоне.</p></div></div><div className="posPlatforms"><span>Windows</span><span>macOS</span><span>Android</span><span>iOS</span><Link href="/pos">Открыть в браузере</Link></div></section>
  <section className="supportCard"><div><h2>Помощь и поддержка</h2><p>Инструкции по настройке, ответы на частые вопросы и диагностика оборудования.</p></div><div><Link href="/help">Открыть справку</Link><Link href="/settings?view=integrations">Проверить интеграции</Link></div></section>
  <h2 className="workspaceSectionTitle">Показатели сегодня</h2><div className="stats">{cards.map(c=><article className="stat" key={c[0]}><span>{c[0]}</span><strong>{c[1]}</strong></article>)}</div><div className="grid2"><article className="panel"><div className="panelTitle"><b>Сегодня</b><span>Реальные продажи</span></div><div className="alerts"><p><i>✓</i><span><b>{data.checks} оплаченных чеков</b><small>Выручка {data.revenue.toLocaleString("ru-RU")} сум</small></span></p><p><i>↩</i><span><b>{data.refunds} возвратов</b><small>За текущий день</small></span></p></div></article><article className="panel"><div className="panelTitle"><b>Склад</b><span>Контроль остатков</span></div><div className="alerts"><p><i>!</i><span><b>{low} позиций с нулевым/отрицательным остатком</b><small onClick={()=>router.push("/inventory")}>Открыть склад</small></span></p></div></article></div>
 </section></main>
}
