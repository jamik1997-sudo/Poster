import Link from "next/link";
import {notFound} from "next/navigation";
import HomeNav from "@/components/HomeNav";
import s from "../../home.module.css";
const pages={
 cafe:{name:"Кафе и кофейни",title:"Быстрое обслуживание и точный учёт",lead:"Управляйте заказами, рецептурами и остатками без лишней сложности.",icon:"☕",needs:["Быстрая касса","Техкарты напитков","Контроль остатков"]},
 restaurant:{name:"Рестораны",title:"Зал, команда и кухня под контролем",lead:"Организуйте работу официантов, кассиров и управляющих в одной системе.",icon:"🍽",needs:["Роли сотрудников","Заказы и оплаты","Финансы и аналитика"]},
 fastfood:{name:"Фастфуд",title:"Больше заказов за меньшее время",lead:"Сократите количество действий на кассе и контролируйте списания продуктов.",icon:"⚡",needs:["Быстрый каталог","Контроль смен","Автосписание ингредиентов"]},
 retail:{name:"Магазины",title:"Товары, продажи и остатки в одном месте",lead:"Следите за движением товаров и результатами торговой точки.",icon:"▦",needs:["Каталог товаров","Поставки и остатки","Импорт и экспорт Excel"]},
 services:{name:"Сфера услуг",title:"Понятное управление услугами и командой",lead:"Контролируйте продажи, клиентов, сотрудников и расходы компании.",icon:"◇",needs:["Клиентская база","Роли команды","Финансовые отчёты"]}
} as const;
export function generateStaticParams(){return Object.keys(pages).map(slug=>({slug}))}
export default async function BusinessPage({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;const p=pages[slug as keyof typeof pages];if(!p)notFound();
 return <main className={s.page}><div className={s.wrap}><HomeNav/>
  <section className={s.businessHero}><div><Link className={s.backLink} href="/">Главная / Для кого</Link><span className={s.eyebrow}>Решение для бизнеса</span><h1>{p.title}</h1><p>{p.lead}</p><Link className={s.button} href="/register">Попробовать бесплатно →</Link></div><div className={s.formatCard}><span>{p.icon}</span><b>{p.name}</b><small>Настройте систему под свой формат</small></div></section>
  <section className={s.subContent}><div><span className={s.eyebrow}>Главные задачи</span><h2>Всё необходимое для {p.name.toLowerCase()}</h2></div><div className={s.benefitList}>{p.needs.map((x,i)=><article key={x}><span>0{i+1}</span><h3>{x}</h3><p>Простой рабочий процесс, связанный с продажами, складом и аналитикой.</p></article>)}</div></section>
  <section className={s.resultBlock}><span>14 дней бесплатно</span><h2>Проверьте Poster Next на работе своего бизнеса</h2><Link className={s.lightButton} href="/register">Создать фирму →</Link></section>
  <footer className={s.simpleFooter}><Link className={s.logo} href="/"><span>P</span>Poster Next</Link><div><Link href="/pricing">Цены</Link><Link href="/help">Помощь</Link><Link href="/login">Войти</Link></div></footer>
 </div></main>
}