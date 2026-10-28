"use client";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import s from "../app/home.module.css";

const menus=[
 {title:"Возможности",groups:[
  {title:"Продажи",items:[
   ["Касса и заказы","Продажи, оплаты и кассовые смены","/product/pos"],
   ["Команда и роли","Владелец, продавец, официант и кассир","/product/team"]
  ]},
  {title:"Управление",items:[
   ["Склад и техкарты","Остатки, рецепты и себестоимость","/product/inventory"],
   ["Аналитика и финансы","Выручка, расходы и отчёты","/product/analytics"],
   ["Клиенты и лояльность","Бонусы, скидки и акции","/product/loyalty"],
   ["Сеть заведений","Точки и сотрудники в одном кабинете","/product/network"]
  ]}
 ]},
 {title:"Для кого",groups:[
  {title:"Общепит",items:[
   ["Кафе и кофейни","Заказы и складской учёт","/business/cafe"],
   ["Рестораны","Команда, продажи и техкарты","/business/restaurant"],
   ["Фастфуд","Быстрые продажи и остатки","/business/fastfood"]
  ]},
  {title:"Другие форматы",items:[
   ["Магазины","Товары, остатки и касса","/business/retail"],
   ["Сфера услуг","Клиенты, сотрудники и финансы","/business/services"]
  ]}
 ]},
 {title:"Помощь",groups:[{title:"Начало работы",items:[
  ["Вопросы и ответы","Подписка и настройка системы","/help"],
  ["Перенос данных","Импорт и экспорт Excel","/help#import"],
  ["Попробовать бесплатно","14 дней для знакомства","/register"]
 ]}]}
];

export default function HomeNav(){
 const[open,setOpen]=useState<string|null>(null);
 const[mobile,setMobile]=useState(false);
 const root=useRef<HTMLElement>(null);
 useEffect(()=>{
  function outside(e:PointerEvent){if(root.current&&!root.current.contains(e.target as Node)){setOpen(null);setMobile(false)}}
  function escape(e:KeyboardEvent){if(e.key==="Escape"){setOpen(null);setMobile(false)}}
  document.addEventListener("pointerdown",outside);document.addEventListener("keydown",escape);
  return()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape)}
 },[]);
 function close(){setOpen(null);setMobile(false)}
 return <nav ref={root} className={s.mainNav} aria-label="Главное меню" onMouseLeave={()=>{if(window.matchMedia("(hover: hover) and (pointer: fine)").matches)setOpen(null)}}>
  <Link className={s.logo} href="/" onClick={close}><span>P</span>Poster Next</Link>
  <button className={s.mobileToggle} aria-label={mobile?"Закрыть меню":"Открыть меню"} aria-expanded={mobile} aria-controls="public-navigation" onClick={()=>{setMobile(!mobile);setOpen(null)}}>{mobile?"✕":"☰"}</button>
  <div id="public-navigation" className={s.navLinks+" "+(mobile?s.navExpanded:"")}>
   {menus.slice(0,2).map(menu=><div className={s.navGroup} key={menu.title} onMouseEnter={()=>{if(window.matchMedia("(hover: hover) and (pointer: fine)").matches)setOpen(menu.title)}}>
    <button aria-expanded={open===menu.title} aria-controls={"menu-"+menu.title} onClick={()=>setOpen(window.matchMedia("(hover: hover) and (pointer: fine)").matches?menu.title:open===menu.title?null:menu.title)}>{menu.title}<svg className={s.navChevron} width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m7 10 5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
    {open===menu.title&&<div id={"menu-"+menu.title} className={s.megaMenu}>{menu.groups.map(group=><div key={group.title}><small>{group.title}</small>{group.items.map(([title,desc,href])=><Link key={title} href={href} onClick={close}><b>{title}</b><span>{desc}</span></Link>)}</div>)}</div>}
   </div>)}
   <Link className={s.directNav} href="/pricing" onClick={close}>Цены</Link>
   {menus.slice(2).map(menu=><div className={s.navGroup} key={menu.title} onMouseEnter={()=>{if(window.matchMedia("(hover: hover) and (pointer: fine)").matches)setOpen(menu.title)}}>
    <button aria-expanded={open===menu.title} aria-controls="help-menu" onClick={()=>setOpen(window.matchMedia("(hover: hover) and (pointer: fine)").matches?menu.title:open===menu.title?null:menu.title)}>{menu.title}<svg className={s.navChevron} width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m7 10 5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
    {open===menu.title&&<div id="help-menu" className={s.megaMenu+" "+s.helpMenu}>{menu.groups.map(group=><div key={group.title}><small>{group.title}</small>{group.items.map(([title,desc,href])=><Link key={title} href={href} onClick={close}><b>{title}</b><span>{desc}</span></Link>)}</div>)}</div>}
   </div>)}
   <div className={s.mobileActions}><Link href="/login">Войти в кабинет</Link><Link className={s.button} href="/register">Попробовать 14 дней</Link></div>
  </div>
  <div className={s.desktopActions}><Link href="/login">Войти</Link><Link className={s.button} href="/register">Попробовать бесплатно →</Link></div>
 </nav>
}