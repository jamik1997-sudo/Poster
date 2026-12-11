"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Sidebar } from "@/components/Sidebar";
import { api, apiBlob, getContext } from "@/lib/api";
import SalesStatistics from "@/components/SalesStatistics";
import StatisticsImport from "@/components/StatisticsImport";
type ProductRow = { name: string; quantity: number; revenue: number };
type DimensionRow = {
  name: string;
  quantity: number;
  revenue: number;
  cost: number;
};
type Report = {
  revenue: number;
  checks: number;
  refunds: number;
  avg_check: number;
  gross_profit: number;
  top_products: ProductRow[];
  payments: { method: string; amount: number }[];
  categories: DimensionRow[];
  workshops: DimensionRow[];
  employees: {
    user_id: string;
    name: string;
    checks: number;
    revenue: number;
    avg_check: number;
  }[];
  taxes: { name: string; amount: number }[];
  daily_sales: { date: string; revenue: number }[];
};
type Sale = {
  id: string;
  receipt_no: number;
  status: string;
  total: number;
  discount: number;
  created_at: string;
};
type Shift = {
  id: string;
  status: string;
  opened_at: string;
  closed_at?: string;
  opening_cash: number;
  closing_cash?: number;
  closing_expected_cash?: number;
  locations?: { name: string };
};
const money = (n: number) => (n || 0).toLocaleString("ru-RU") + " UZS",
  day = (d: Date) => d.toISOString().slice(0, 10);
const titles: Record<string, string> = {
  sales: "Продажи",
  employees: "Сотрудники",
  receipts: "Чеки",
  workshops: "Цехи",
  categories: "Категории",
  products: "Товары",
  abc: "ABC-анализ",
  feedback: "Отзывы",
  payments: "Оплаты",
  taxes: "Налоги",
  transactions: "Транзакции",
  cashflow: "Cash flow",
  shifts: "Кассовые смены",
  salary: "Зарплата",
  accounts: "Счета",
  finance_categories: "Категории",
  pnl: "P&L",
};
const paymentNames: Record<string, string> = {
  cash: "Наличные",
  card: "Карта",
  mixed: "Смешанная",
  other: "Другое",
};
function ReportsPage() {
  const params = useSearchParams(),
    view = (params.get("view") || "sales").replace("-", "_");
  const [showImport, setShowImport] = useState(false);
  const [org, setOrg] = useState(""),
    [from, setFrom] = useState(day(new Date(Date.now() - 30 * 86400000))),
    [to, setTo] = useState(day(new Date())),
    [data, setData] = useState<Report | null>(null),
    [sales, setSales] = useState<Sale[]>([]),
    [shifts, setShifts] = useState<Shift[]>([]),
    [loading, setLoading] = useState(true);
  async function load(o = org) {
    if (!o) return;
    setLoading(true);
    const start = from + "T00:00:00Z",
      end = to + "T23:59:59Z";
    const [r, s, h] = await Promise.all([
      api<Report>(`/api/reports/summary?date_from=${start}&date_to=${end}`, o),
      api<Sale[]>("/api/sales?limit=500", o),
      api<Shift[]>(`/api/reports/shifts?date_from=${start}&date_to=${end}`, o),
    ]);
    setData(r);
    setSales(s.filter((x) => x.created_at >= start && x.created_at <= end));
    setShifts(h);
    setLoading(false);
  }
  useEffect(() => {
    getContext().then((c) => setOrg(c.organization_id));
  }, []);
  useEffect(() => {
    if (org) load(org);
  }, [org, from, to]);
  const products = useMemo(() => data?.top_products || [], [data]),
    totalQty = products.reduce((n, x) => n + x.quantity, 0);
  const abc = useMemo(() => {
    let running = 0;
    return products.map((x) => {
      running += x.revenue;
      const share = data?.revenue ? (running / data.revenue) * 100 : 0;
      return {
        ...x,
        group: share <= 80 ? "A" : share <= 95 ? "B" : "C",
        share: data?.revenue ? (x.revenue / data.revenue) * 100 : 0,
      };
    });
  }, [products, data]);
  async function exportExcel() {
    const start = from + "T00:00:00Z",
      end = to + "T23:59:59Z";
    try {
      const { blob, filename } = await apiBlob(
        `/api/reports/export?view=${encodeURIComponent(view)}&date_from=${encodeURIComponent(start)}&date_to=${encodeURIComponent(end)}`,
        org,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Ошибка экспорта");
    }
  }
  const productTable = (
    <article className="posterPanel tablePanel">
      <table>
        <thead>
          <tr>
            <th>Товар</th>
            <th>Продано</th>
            <th>Доля</th>
            <th>Выручка</th>
          </tr>
        </thead>
        <tbody>
          {products.map((x) => (
            <tr key={x.name}>
              <td>
                <b>{x.name}</b>
              </td>
              <td>{x.quantity}</td>
              <td>
                {data?.revenue
                  ? ((x.revenue / data.revenue) * 100).toFixed(1)
                  : 0}
                %
              </td>
              <td>{money(x.revenue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
  if (view === "sales") return <SalesStatistics />;
  return (
    <main className="shell">
      <Sidebar />
      <section className="content posterContent">
        <header className="posterHeader">
          <div>
            <h1>{titles[view] || "Статистика"}</h1>
            <p>{loading ? "Загрузка…" : `Данные за ${from} — ${to}`}</p>
          </div>
          <div className="headerActions">
            <button className="ghostButton" onClick={exportExcel}>
              Экспорт Excel
            </button>
          </div>
        </header>
        <div className="toolbar">
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <span>—</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <button className="filterButton" onClick={() => load()}>
            Обновить
          </button>
          <span className="toolbarSpacer" />
          <button className="primary" onClick={() => setShowImport(true)}>
            Импорт Excel
          </button>
        </div>
        {[
          "sales",
          "payments",
          "receipts",
          "products",
          "categories",
          "workshops",
          "employees",
        ].includes(view) &&
          org &&
          showImport && (
            <div id="poster-statistics-import">
              <StatisticsImport
                key={view}
                section={view}
                org={org}
                onClose={() => setShowImport(false)}
              />
            </div>
          )}
        {["sales", "pnl", "cashflow"].includes(view) && (
          <>
            <section className="stats">
              <article>
                <span>Выручка</span>
                <b>{money(data?.revenue || 0)}</b>
              </article>
              <article>
                <span>Валовая прибыль</span>
                <b>{money(data?.gross_profit || 0)}</b>
              </article>
              <article>
                <span>Чеки</span>
                <b>{data?.checks || 0}</b>
              </article>
              <article>
                <span>Средний чек</span>
                <b>{money(data?.avg_check || 0)}</b>
              </article>
            </section>
            <div className="reportGrid">
              {productTable}
              <article className="panel">
                <div className="panelTitle">
                  <b>Оплаты</b>
                  <span>{data?.refunds || 0} возвратов</span>
                </div>
                {data?.payments.map((x) => (
                  <div className="metricLine" key={x.method}>
                    <span>{paymentNames[x.method] || x.method}</span>
                    <b>{money(x.amount)}</b>
                  </div>
                ))}
              </article>
            </div>
          </>
        )}
        {view === "products" && (
          <>
            <section className="stats">
              <article>
                <span>Позиций</span>
                <b>{products.length}</b>
              </article>
              <article>
                <span>Продано единиц</span>
                <b>{totalQty}</b>
              </article>
              <article>
                <span>Выручка</span>
                <b>{money(data?.revenue || 0)}</b>
              </article>
            </section>
            {productTable}
          </>
        )}
        {view === "abc" && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Группа</th>
                  <th>Товар</th>
                  <th>Продано</th>
                  <th>Доля выручки</th>
                  <th>Выручка</th>
                </tr>
              </thead>
              <tbody>
                {abc.map((x) => (
                  <tr key={x.name}>
                    <td>
                      <b className={`abc abc${x.group}`}>{x.group}</b>
                    </td>
                    <td>{x.name}</td>
                    <td>{x.quantity}</td>
                    <td>{x.share.toFixed(1)}%</td>
                    <td>{money(x.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        )}
        {view === "payments" && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Способ оплаты</th>
                  <th>Сумма</th>
                  <th>Доля</th>
                </tr>
              </thead>
              <tbody>
                {data?.payments.map((x) => (
                  <tr key={x.method}>
                    <td>
                      <b>{paymentNames[x.method] || x.method}</b>
                    </td>
                    <td>{money(x.amount)}</td>
                    <td>
                      {data.revenue
                        ? ((x.amount / data.revenue) * 100).toFixed(1)
                        : 0}
                      %
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        )}
        {view === "categories" && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Категория</th>
                  <th>Продано</th>
                  <th>Себестоимость</th>
                  <th>Выручка</th>
                  <th>Прибыль</th>
                  <th>Food cost</th>
                </tr>
              </thead>
              <tbody>
                {data?.categories.map((x) => {
                  const profit = x.revenue - x.cost;
                  return (
                    <tr key={x.name}>
                      <td>
                        <b>{x.name}</b>
                      </td>
                      <td>{x.quantity}</td>
                      <td>{money(x.cost)}</td>
                      <td>{money(x.revenue)}</td>
                      <td>{money(profit)}</td>
                      <td>
                        {x.revenue
                          ? ((x.cost / x.revenue) * 100).toFixed(1)
                          : 0}
                        %
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </article>
        )}
        {view === "workshops" && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Цех</th>
                  <th>Продано</th>
                  <th>Себестоимость</th>
                  <th>Выручка</th>
                  <th>Прибыль</th>
                </tr>
              </thead>
              <tbody>
                {data?.workshops.map((x) => (
                  <tr key={x.name}>
                    <td>
                      <b>{x.name}</b>
                    </td>
                    <td>{x.quantity}</td>
                    <td>{money(x.cost)}</td>
                    <td>{money(x.revenue)}</td>
                    <td>{money(x.revenue - x.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        )}
        {view === "employees" && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Сотрудник</th>
                  <th>Чеки</th>
                  <th>Выручка</th>
                  <th>Средний чек</th>
                  <th>Доля</th>
                </tr>
              </thead>
              <tbody>
                {data?.employees.map((x) => (
                  <tr key={x.user_id || x.name}>
                    <td>
                      <b>{x.name}</b>
                    </td>
                    <td>{x.checks}</td>
                    <td>{money(x.revenue)}</td>
                    <td>{money(x.avg_check)}</td>
                    <td>
                      {data.revenue
                        ? ((x.revenue / data.revenue) * 100).toFixed(1)
                        : 0}
                      %
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        )}
        {view === "taxes" && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Налог</th>
                  <th>Сумма</th>
                  <th>Доля выручки</th>
                </tr>
              </thead>
              <tbody>
                {data?.taxes.map((x) => (
                  <tr key={x.name}>
                    <td>
                      <b>{x.name}</b>
                    </td>
                    <td>{money(x.amount)}</td>
                    <td>
                      {data.revenue
                        ? ((x.amount / data.revenue) * 100).toFixed(2)
                        : 0}
                      %
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        )}
        {view === "receipts" && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Чек</th>
                  <th>Дата</th>
                  <th>Статус</th>
                  <th>Скидка</th>
                  <th>Сумма</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((x) => (
                  <tr key={x.id}>
                    <td>№ {x.receipt_no}</td>
                    <td>{new Date(x.created_at).toLocaleString("ru-RU")}</td>
                    <td>
                      {x.status === "paid"
                        ? "Оплачен"
                        : x.status === "refunded"
                          ? "Возврат"
                          : x.status}
                    </td>
                    <td>{money(x.discount)}</td>
                    <td>
                      <b>{money(x.total)}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        )}
        {view === "transactions" && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Чек</th>
                  <th>Дата</th>
                  <th>Статус</th>
                  <th>Скидка</th>
                  <th>Сумма</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((x) => (
                  <tr key={x.id}>
                    <td>№ {x.receipt_no}</td>
                    <td>{new Date(x.created_at).toLocaleString("ru-RU")}</td>
                    <td>{x.status}</td>
                    <td>{money(x.discount)}</td>
                    <td>
                      <b>{money(x.total)}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        )}
        {view === "shifts" && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Открытие</th>
                  <th>Закрытие</th>
                  <th>Заведение</th>
                  <th>Статус</th>
                  <th>В кассе при открытии</th>
                  <th>Ожидалось</th>
                  <th>Фактически</th>
                  <th>Расхождение</th>
                </tr>
              </thead>
              <tbody>
                {shifts.map((x) => (
                  <tr key={x.id}>
                    <td>{new Date(x.opened_at).toLocaleString("ru-RU")}</td>
                    <td>
                      {x.closed_at
                        ? new Date(x.closed_at).toLocaleString("ru-RU")
                        : "—"}
                    </td>
                    <td>{x.locations?.name || "—"}</td>
                    <td>{x.status === "open" ? "Открыта" : "Закрыта"}</td>
                    <td>{money(x.opening_cash)}</td>
                    <td>{x.closing_expected_cash == null ? "—" : money(x.closing_expected_cash)}</td>
                    <td>{x.closing_cash == null ? "—" : money(x.closing_cash)}</td>
                    <td>{x.closing_cash == null || x.closing_expected_cash == null ? "—" : money(x.closing_cash-x.closing_expected_cash)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        )}
        {["feedback", "salary", "accounts", "finance_categories"].includes(
          view,
        ) && (
          <article className="emptyState">
            <b>{titles[view]}</b>
            <p>За выбранный период записей нет.</p>
          </article>
        )}
      </section>
    </main>
  );
}
export default function Page() {
  return (
    <Suspense>
      <ReportsPage />
    </Suspense>
  );
}
