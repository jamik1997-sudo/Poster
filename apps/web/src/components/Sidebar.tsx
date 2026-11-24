"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const groups = [
  {
    icon: "▥",
    label: "Статистика",
    items: [
      ["Продажи", "/reports"],
      ["Клиенты", "/customers"],
      ["Сотрудники", "/reports?view=employees"],
      ["Цехи", "/reports?view=workshops"],
      ["Категории", "/reports?view=categories"],
      ["Товары", "/reports?view=products"],
      ["ABC-анализ", "/reports?view=abc"],
      ["Чеки", "/reports?view=receipts"],
      ["Отзывы", "/reports?view=feedback"],
      ["Оплаты", "/reports?view=payments"],
      ["Налоги", "/reports?view=taxes"],
    ],
  },
  {
    icon: "₽",
    label: "Финансы",
    items: [
      ["Транзакции", "/finance?view=transactions"],
      ["Cash flow", "/finance?view=cashflow"],
      ["Кассовые смены", "/reports?view=shifts"],
      ["Зарплата", "/payroll"],
      ["Счета", "/finance?view=accounts"],
      ["Категории", "/finance?view=categories"],
      ["P&L", "/finance?view=pnl"],
    ],
  },
  {
    icon: "◇",
    label: "Меню",
    items: [
      ["Товары", "/catalog"],
      ["Тех. карты", "/recipes"],
      ["Полуфабрикаты", "/catalog?type=semi_finished"],
      ["Ингредиенты", "/catalog?type=ingredient"],
      ["Контроль фудкоста", "/recipes?view=foodcost"],
      ["Категории товаров и тех. карт", "/catalog?view=categories"],
      ["Категории ингредиентов", "/catalog?view=ingredient-categories"],
      ["Цехи", "/workshops"],
      ["Производство", "/production"],
    ],
  },
  {
    icon: "▤",
    label: "Склад",
    items: [
      ["Остатки", "/inventory"],
      ["Поставки", "/inventory?tab=supply"],
      ["Переработки", "/production?view=reprocessing"],
      ["Перемещения", "/inventory?tab=moving"],
      ["Списания", "/inventory?tab=waste"],
      ["Отчёт по движению", "/inventory?tab=history"],
      ["Инвентаризации", "/inventory?tab=inventory"],
      ["Поставщики", "/inventory?tab=suppliers"],
      ["Склады", "/settings?view=warehouses"],
      ["Фасовки", "/production?view=packing"],
      ["Импорт Poster", "/import"],
    ],
  },
  {
    icon: "♙",
    label: "Маркетинг",
    items: [
      ["Клиенты", "/customers"],
      ["Сертификаты", "/certificates"],
      ["Группы клиентов", "/customers?view=groups"],
      ["Программы лояльности", "/customers?view=loyalty"],
      ["Исключения", "/customers?view=exceptions"],
      ["Акции", "/customers?view=promotions"],
      ["Услуги и записи", "/services"],
    ],
  },
  {
    icon: "♟",
    label: "Доступ",
    items: [
      ["Сотрудники", "/employees"],
      ["Сессии пользователей", "/employees?view=sessions"],
      ["Должности", "/employees?view=roles"],
      ["Кассы", "/settings?view=registers"],
      ["Устройства", "/devices"],
      ["Заведения", "/settings?view=locations"],
      ["Интеграции", "/settings?view=integrations"],
    ],
  },
  {
    icon: "▦",
    label: "Приложения",
    items: [
      ["Все приложения", "/settings?view=applications"],
      ["SendPulse", "/settings?view=sendpulse"],
      ["Печать тех. карт", "/recipes?view=print"],
      ["AI Assistant", "/settings?view=assistant"],
    ],
  },
  {
    icon: "⚙",
    label: "Настройки",
    items: [
      ["Общие", "/settings"],
      ["Оплата подписки", "/settings?view=subscription"],
      ["Заказы", "/settings?view=orders"],
      ["Доставка", "/settings?view=delivery"],
      ["Столы", "/cafe/tables"],
      ["Безопасность", "/settings?view=security"],
      ["Чек", "/settings?view=receipt"],
      ["Способы оплаты", "/settings?view=payments"],
    ],
  },
];
function NavIcon({ label }: { label: string }) {
  const paths: Record<string, string> = {
    Статистика: "M4 20V14M9 20V10M14 20V6M19 20V3",
    Финансы: "M12 2V22M17 6H10a4 4 0 0 0 0 8h4a4 4 0 0 1 0 8H6",
    Меню: "M6 3H15L19 7V21H6ZM9 9H15M9 13H15M9 17H13",
    Склад: "M3 8L12 3L21 8L12 13ZM3 12L12 17L21 12M3 16L12 21L21 16",
    Маркетинг: "M12 3V12H21M9 4A9 9 0 1 0 20 15M16 3A9 9 0 0 1 21 8",
    Доступ: "M6 10H18V21H6ZM8 10V7a4 4 0 0 1 8 0V10M12 14V17",
    Приложения: "M3 3H9V9H3ZM15 3H21V9H15ZM3 15H9V21H3ZM15 15H21V21H15Z",
    Настройки:
      "M12 3V6M12 18V21M3 12H6M18 12H21M5.6 5.6L7.8 7.8M16.2 16.2L18.4 18.4M5.6 18.4L7.8 16.2M16.2 7.8L18.4 5.6M17 12a5 5 0 1 1-10 0a5 5 0 1 1 10 0",
  };
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[label] || paths["Меню"]} />
    </svg>
  );
}

export function Sidebar() {
  const path = usePathname(),
    router = useRouter();
  const [search, setSearch] = useState(""),
    [mobile, setMobile] = useState(false);
  const [query, setQuery] = useState(""),
    [email, setEmail] = useState(""),
    [platformAdmin, setPlatformAdmin] = useState(false);
  useEffect(() => {
    const sync = () => setQuery(window.location.search);
    sync();
    window.addEventListener("popstate", sync);
    const timer = window.setInterval(sync, 300);
    return () => {
      window.removeEventListener("popstate", sync);
      window.clearInterval(timer);
    };
  }, [path]);
  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      const session = data.session;
      if (!session) return;
      setEmail(session.user.email || "");
      try {
        const response = await fetch(apiBase + "/api/platform/me", {
          headers: { Authorization: "Bearer " + session.access_token },
        });
        if (response.ok)
          setPlatformAdmin(!!(await response.json()).is_platform_admin);
      } catch {
        setPlatformAdmin(false);
      }
    });
  }, []);
  async function logout() {
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }
  function matches(href: string) {
    const [target, search = ""] = href.split("?");
    if (path !== target) return false;
    const expected = new URLSearchParams(search),
      current = new URLSearchParams(query);
    if (!search)
      return !["view", "tab", "type"].some((key) => current.has(key));
    return Array.from(expected).every(
      ([key, value]) => current.get(key) === value,
    );
  }
  if (new URLSearchParams(query).get("embedded") === "1")
    return <span className="posEmbeddedMarker" hidden />;
  return (
    <>
      <button
        className="workspaceMenuToggle"
        aria-expanded={mobile}
        onClick={() => setMobile(!mobile)}
      >
        {mobile ? "Закрыть меню" : "☰ Разделы"}
      </button>
      {mobile && (
        <button
          className="workspaceMenuBackdrop"
          aria-label="Закрыть меню"
          onClick={() => setMobile(false)}
        />
      )}
      <aside className={"sidebar " + (mobile ? "workspaceMenuOpen" : "")}>
        <Link href="/dashboard" className="brand">
          <span className="brandMark">P</span>
          <div>
            <b>Poster Next</b>
            <small>Управление заведением</small>
          </div>
        </Link>
        <input
          className="navigationSearch"
          aria-label="Найти раздел"
          placeholder="Найти раздел…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <nav
          className="sideNav"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest("a")) setMobile(false);
          }}
        >
          {platformAdmin && (
            <Link className="navItem platformNav" href="/platform">
              <span>◆</span>Управление фирмами
            </Link>
          )}
          <Link className="navItem" href="/dashboard">
            <span>⌂</span>Начало работы
          </Link>
          {groups
            .filter(
              (g) =>
                !search ||
                g.label.toLowerCase().includes(search.toLowerCase()) ||
                g.items.some(([label]) =>
                  label.toLowerCase().includes(search.toLowerCase()),
                ),
            )
            .map((g) => {
              const opened =
                !!search || g.items.some(([, href]) => matches(href));
              return (
                <details className="navGroup" key={g.label} open={opened}>
                  <summary>
                    <span>
                      <NavIcon label={g.label} />
                    </span>
                    <b>{g.label}</b>
                    <i aria-hidden="true">
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 12 12"
                        fill="none"
                        stroke="currentColor"
                      >
                        <path d="M3 4.5 6 7.5 9 4.5" />
                      </svg>
                    </i>
                  </summary>
                  <div>
                    {g.items
                      .filter(
                        ([label]) =>
                          !search ||
                          g.label
                            .toLowerCase()
                            .includes(search.toLowerCase()) ||
                          label.toLowerCase().includes(search.toLowerCase()),
                      )
                      .map(([label, href]) => (
                        <Link
                          className={matches(href) ? "subNav active" : "subNav"}
                          href={href}
                          aria-current={matches(href) ? "page" : undefined}
                          key={g.label + label}
                        >
                          {label}
                        </Link>
                      ))}
                  </div>
                </details>
              );
            })}
          <Link className="navItem navPrimary" href="/pos">
            <span>▣</span>Открыть кассу
          </Link>
        </nav>
        <div className="profile">
          <div className="avatar">{platformAdmin ? "S" : "A"}</div>
          <div className="profileText">
            <b>{platformAdmin ? "Супер-админ" : "Владелец фирмы"}</b>
            <small>
              {platformAdmin ? email || "Управление фирмами" : "Главная точка"}
            </small>
          </div>
          <details className="profileMenu">
            <summary
              aria-label="Открыть меню пользователя"
              title="Меню пользователя"
            >
              ⋮
            </summary>
            <div className="profileDropdown">
              {platformAdmin && (
                <Link href="/platform">Управление фирмами</Link>
              )}
              <Link href="/settings">Настройки</Link>
              <Link href="/settings?view=security">Безопасность</Link>
              <Link href="/settings?view=subscription">Подписка</Link>
              <button type="button" onClick={logout}>
                Выйти
              </button>
            </div>
          </details>
        </div>
      </aside>
    </>
  );
}
