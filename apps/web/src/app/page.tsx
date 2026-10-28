import Link from "next/link";
import s from "./home.module.css";
import HomeNav from "@/components/HomeNav";

const features = [
 ["▣","Касса и продажи","Заказы, оплаты и кассовые смены в одном понятном окне."],
 ["▤","Склад и техкарты","Остатки, поставки, себестоимость и состав блюд без ручных таблиц."],
 ["↗","Статистика и финансы","Выручка, расходы и популярные товары с выгрузкой в Excel."],
 ["♙","Клиенты и лояльность","Клиентская база, скидки, акции и бонусные программы."],
 ["◇","Роли для команды","Права владельца фирмы, продавца, официанта и кассира."],
 ["⊞","Несколько заведений","Точки, склады и сотрудники компании в одном кабинете."]
];
const plans = [
 {name:"1 месяц",price:20,note:"$20 в месяц",plan:"month_1",badge:""},
 {name:"6 месяцев",price:100,note:"около $16,70 в месяц",plan:"month_6",badge:"Экономия $20"},
 {name:"1 год",price:200,note:"около $16,70 в месяц",plan:"year_1",badge:"Экономия $40"}
];

export default function Home(){
 return <main className={s.page}><div className={s.wrap}>
  <HomeNav/>
  <section className={s.hero}>
   <div className={s.heroCopy}><span className={s.eyebrow}>Система управления бизнесом</span><h1>Ваш бизнес.<br/>Всё под<br/>контролем.</h1><p>Продажи, склад, финансы и команда — в одной системе для кафе, магазинов и сферы услуг.</p><div className={s.cta}><Link className={s.button} href="/register">Попробовать 14 дней →</Link><a className={s.button+" "+s.secondary} href="/product/pos">Посмотреть возможности</a></div><div className={s.heroNote}><span>✓ Без оплаты на старте</span><span>✓ Настройка за один вечер</span></div></div>
   <div className={s.screen} aria-label="Пример интерфейса кассы"><div className={s.screenHead}><b>Poster Next / Касса</b><span>Главная точка <i>●</i></span></div><div className={s.screenBody}><div className={s.tiles}>{[["☕","Капучино"],["🥐","Круассан"],["🥗","Салат"],["🍕","Пицца"]].map(([icon,name])=><div className={s.tile} key={name}><span>{icon}</span><b>{name}</b><small>В наличии</small></div>)}</div><div className={s.receipt}><b>Заказ №12</b><p>Капучино × 2<br/>Круассан × 1</p><hr/><small>К оплате</small><strong>85 000 UZS</strong><em>Оплатить →</em></div></div></div>
  </section>

  <section className={s.proof} aria-label="Преимущества"><div><strong>14 дней</strong><span>бесплатный период</span></div><div><strong>4 роли</strong><span>для вашей команды</span></div><div><strong>Excel</strong><span>импорт и экспорт</span></div><div><strong>24/7</strong><span>доступ к данным</span></div></section>

  <section className={s.section} id="how"><div className={s.sectionHeading}><div><span className={s.eyebrow}>Быстрый старт</span><h2>От регистрации до первой продажи — три шага</h2></div><p className={s.intro}>Основные инструменты уже связаны между собой. Вам остаётся настроить систему под свой бизнес.</p></div><div className={s.steps}><article><span>01</span><h3>Создайте фирму</h3><p>Добавьте точку и пригласите сотрудников.</p></article><article><span>02</span><h3>Загрузите данные</h3><p>Добавьте товары или перенесите каталог через Excel.</p></article><article><span>03</span><h3>Начните работать</h3><p>Проводите продажи и смотрите результаты в реальном времени.</p></article></div></section>

  <section className={s.showcase} id="sales"><div className={s.showcaseCopy}><span className={s.eyebrow}>Продажи без лишних действий</span><h2>Касса, которую команда освоит быстро</h2><p>Товары, заказы, оплата и смена собраны в одном рабочем экране. Каждому сотруднику доступны только нужные функции.</p><ul><li>Быстрый поиск и удобный каталог</li><li>Разные способы оплаты</li><li>История операций и возвратов</li></ul><Link href="/register">Открыть пробный доступ →</Link></div><div className={s.visualSales}><div className={s.miniTop}><span>Сегодня, главная точка</span><b>Открытая смена</b></div><div className={s.salesChart}>{[35,52,44,70,63,88,76].map((x,i)=><i key={i} style={{height:x+"%"}}/>)}</div><div className={s.salesNumbers}><div><small>Выручка</small><strong>4 820 000</strong></div><div><small>Заказов</small><strong>128</strong></div></div></div></section>

  <section className={s.section} id="features"><div className={s.sectionHeading}><div><span className={s.eyebrow}>Всё необходимое</span><h2>Одна система для ежедневной работы</h2></div><p className={s.intro}>Меньше переключений между сервисами, больше времени на решения и развитие.</p></div><div className={s.featureGrid}>{features.map(([icon,title,text],index)=><article id={"feature-"+index} className={s.card} key={title}><span className={s.icon}>{icon}</span><h3>{title}</h3><p>{text}</p><a href={["/product/pos","/product/inventory","/product/analytics","/product/loyalty","/product/team","/product/network"][index]}>Узнать больше <span>→</span></a></article>)}</div></section>

  <section className={s.audience} id="business"><div><span className={s.lightEyebrow}>Для разных форматов</span><h2>Одна точка или целая сеть — начните с того, что есть</h2><p>Настройте систему под свои процессы и добавляйте новые точки по мере роста.</p></div><div className={s.businessGrid}>{["Кафе","Ресторан","Кофейня","Фастфуд","Магазин","Сфера услуг"].map((x,i)=><span key={x}><b>{["☕","🍽","◉","⚡","▦","◇"][i]}</b>{x}</span>)}</div></section>

  <section className={s.section} id="pricing"><div className={s.pricingHead}><div><span className={s.eyebrow}>Прозрачные цены</span><h2>Выберите удобный срок</h2></div><p>Все возможности системы и 14 дней пробного доступа включены в каждый вариант.</p></div><div className={s.pricingGrid}>{plans.map((p,i)=><article className={s.price+" "+(i===1?s.featured:"")} key={p.plan}>{p.badge&&<span className={s.badge}>{p.badge}</span>}<h3>{p.name}</h3><strong>${p.price}</strong><small>{p.note}</small><ul><li>Касса и продажи</li><li>Склад и техкарты</li><li>Статистика и финансы</li><li>Клиенты и сотрудники</li><li>Импорт и экспорт Excel</li></ul><Link className={s.button} href={"/register?plan="+p.plan}>Выбрать →</Link></article>)}</div><div className={s.trial}><div><span>14</span><div><b>дней бесплатно</b><p>Настройте фирму и проверьте систему на реальных задачах.</p></div></div><Link className={s.button} href="/register">Начать бесплатно →</Link></div></section>

  <section className={s.finalCta}><span className={s.lightEyebrow}>Готовы начать?</span><h2>Верните время себе и своей команде</h2><p>Создайте фирму, пригласите сотрудников и проведите первую продажу.</p><div className={s.cta}><Link className={s.lightButton} href="/register">Попробовать 14 дней →</Link><a href="/help">Сначала задать вопрос</a></div></section>

  <section className={s.faqSection} id="faq"><div><span className={s.eyebrow}>Поможем разобраться</span><h2>Частые вопросы</h2><p>Ответы на основные вопросы перед началом работы.</p></div><div>{[["Как начать работу?","Зарегистрируйте аккаунт, создайте фирму, добавьте товары и сотрудников. После этого можно начинать продажи."],["Что означают цены?","$20 — один месяц, $100 — шесть месяцев, $200 — один год. Это общая сумма за выбранный период."],["Есть ли пробный период?","Да. После регистрации доступна пробная подписка на 14 дней."],["Можно ли перенести данные?","Да. Поддерживается импорт и экспорт Excel для каталога, клиентов, остатков и других доступных разделов."]].map(([q,a])=><details className={s.faq} key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></section>

  <footer className={s.footer}><div className={s.footerBrand}><Link className={s.logo} href="/"><span>P</span>Poster Next</Link><p>Продажи, склад и управление командой в одной системе.</p></div><div><b>Продукт</b><a href="#features">Возможности</a><a href="/pricing">Цены</a><a href="/help">Как начать</a></div><div><b>Для бизнеса</b><a href="/business/restaurant">Кафе и рестораны</a><a href="/business/retail">Магазины</a><a href="/business/services">Сфера услуг</a></div><div><b>Аккаунт</b><Link href="/login">Войти</Link><Link href="/register">Регистрация</Link><a href="/help">Помощь</a></div><small>© {new Date().getFullYear()} Poster Next</small></footer>
 </div></main>
}
