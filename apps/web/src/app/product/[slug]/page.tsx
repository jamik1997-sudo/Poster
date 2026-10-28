import Link from "next/link";
import {notFound} from "next/navigation";
import HomeNav from "@/components/HomeNav";
import s from "../../home.module.css";

const pages={
 pos:{label:"Касса и продажи",title:"Продажи без очередей и лишних действий",lead:"Принимайте заказы, проводите оплату и контролируйте кассовые смены в одном понятном интерфейсе.",icon:"▣",points:["Быстрый каталог товаров","Несколько способов оплаты","История чеков и возвратов"],result:"Команда быстрее обслуживает клиентов, а владелец видит каждую операцию."},
 inventory:{label:"Склад и техкарты",title:"Точные остатки и понятная себестоимость",lead:"Свяжите продажи со складом и техкартами, чтобы продукты списывались автоматически.",icon:"▤",points:["Поставки и инвентаризации","Технологические карты","Импорт и экспорт Excel"],result:"Вы заранее замечаете нехватку и понимаете реальную себестоимость."},
 analytics:{label:"Аналитика и финансы",title:"Все важные цифры на одном экране",lead:"Следите за выручкой, расходами, средним чеком и популярностью товаров.",icon:"↗",points:["Отчёты по продажам","Доходы и расходы","Экспорт отчётов в Excel"],result:"Решения принимаются по фактам, а не по ощущениям."},
 loyalty:{label:"Клиенты и лояльность",title:"Возвращайте клиентов чаще",lead:"Собирайте клиентскую базу и запускайте понятные программы лояльности.",icon:"♙",points:["Карточки клиентов","Скидки и бонусы","Группы и акции"],result:"История покупок помогает делать предложения точнее."},
 team:{label:"Команда и роли",title:"Каждому сотруднику — свои инструменты",lead:"Разделите доступ для владельца фирмы, продавца, официанта и кассира.",icon:"◇",points:["Права по ролям","Контроль действий","Быстрое добавление сотрудников"],result:"Сотрудники видят только нужные разделы, а данные бизнеса защищены."},
 network:{label:"Сеть заведений",title:"Управляйте всеми точками из одного кабинета",lead:"Сравнивайте результаты, управляйте сотрудниками и контролируйте склады компании.",icon:"⊞",points:["Общая картина по фирме","Отдельные точки и склады","Единое управление командой"],result:"Бизнес растёт без потери контроля над ежедневными процессами."}
} as const;
export function generateStaticParams(){return Object.keys(pages).map(slug=>({slug}))}
export default async function ProductPage({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;const p=pages[slug as keyof typeof pages];if(!p)notFound();
 return <main className={s.page}><div className={s.wrap}><HomeNav/>
  <section className={s.subHero}><div><Link className={s.backLink} href="/">Главная / Возможности</Link><span className={s.eyebrow}>{p.label}</span><h1>{p.title}</h1><p>{p.lead}</p><div className={s.cta}><Link className={s.button} href="/register">Попробовать 14 дней →</Link><Link className={s.textLink} href="/pricing">Посмотреть цены</Link></div></div><div className={s.productVisual}><span>{p.icon}</span><b>{p.label}</b><div><i/><i/><i/><i/></div><small>Данные обновляются автоматически</small></div></section>
  <section className={s.subContent}><div><span className={s.eyebrow}>Что внутри</span><h2>Основные возможности</h2></div><div className={s.benefitList}>{p.points.map((x,i)=><article key={x}><span>0{i+1}</span><h3>{x}</h3><p>Инструмент уже связан с другими разделами системы и готов к ежедневной работе.</p></article>)}</div></section>
  <section className={s.resultBlock}><span>Результат для бизнеса</span><h2>{p.result}</h2><Link className={s.lightButton} href="/register">Начать бесплатно →</Link></section>
  <footer className={s.simpleFooter}><Link className={s.logo} href="/"><span>P</span>Poster Next</Link><div><Link href="/pricing">Цены</Link><Link href="/help">Помощь</Link><Link href="/login">Войти</Link></div></footer>
 </div></main>
}