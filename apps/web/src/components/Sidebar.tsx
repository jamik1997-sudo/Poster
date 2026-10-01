"use client";
import Link from "next/link";
import {usePathname} from "next/navigation";
const groups=[
 {icon:"▦",label:"Статистика",items:[["Обзор","/dashboard"],["Продажи","/sales"],["Отчёты","/reports"]]},
 {icon:"▧",label:"Кафе",items:[["Залы и столы","/cafe"],["Заказы","/cafe/orders"],["Экран кухни KDS","/cafe/kds"],["Меню","/cafe/menu"],["Модификаторы","/cafe/modifiers"],["Техкарты","/cafe/recipes"]]},
 {icon:"◇",label:"Меню",items:[["Товары и блюда","/catalog"],["Техкарты","/recipes"],["Производство","/production"]]},
 {icon:"▤",label:"Склад",items:[["Остатки","/inventory"],["Поставки","/inventory?tab=supply"],["Перемещения","/inventory?tab=moving"],["Списания","/inventory?tab=waste"],["Инвентаризации","/inventory?tab=inventory"],["Импорт Poster","/import"]]},
 {icon:"♙",label:"Маркетинг",items:[["Клиенты","/customers"],["Услуги и записи","/services"]]},
 {icon:"♟",label:"Доступ",items:[["Сотрудники","/employees"],["Настройки","/settings"]]},
];
export function Sidebar(){const path=usePathname();return <aside className="sidebar"><Link href="/dashboard" className="brand"><span className="brandMark">P</span><div><b>Poster Next</b><small>Управление заведением</small></div></Link><nav className="sideNav"><Link className="navItem navPrimary" href="/pos"><span>▣</span>Открыть кассу</Link>{groups.map(g=>{const opened=g.items.some(([,href])=>path===href.split("?")[0])||(path.startsWith("/cafe")&&g.label==="Кафе");return <details className="navGroup" key={g.label} open={opened}><summary><span>{g.icon}</span><b>{g.label}</b><i>⌄</i></summary><div>{g.items.map(([label,href])=><Link className={path===href.split("?")[0]?"subNav active":"subNav"} href={href} key={label}>{label}</Link>)}</div></details>})}</nav><div className="profile"><div className="avatar">A</div><div><b>Владелец</b><small>Главная точка</small></div><span>⋮</span></div></aside>}
